-- Prospection : agents qui trouvent des entreprises sur Google Maps, lisent leur site, écrivent un e-mail
-- personnalisé (avec deux relances) envoyé depuis une vraie boîte mail, puis trient les réponses.
-- Les clés (Google Maps, mot de passe de la boîte) sont dans Vault, lues seulement par l'Edge Function « prospect ».

create table public.prospect_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  enabled boolean not null default false,
  -- review : chaque séquence attend ton clic ; auto : envoi sans validation (plafond quotidien inchangé).
  mode text not null default 'review' check (mode in ('review', 'auto')),
  daily_limit integer not null default 25 check (daily_limit between 1 and 60),
  -- Jours après le premier e-mail pour chaque relance.
  followup_days integer[] not null default '{4,9}',
  -- Ce que tu proposes, en tes mots : l'IA s'en sert pour chaque message.
  pitch text not null default '' check (length(pitch) <= 4000),
  signature text not null default '' check (length(signature) <= 1000),
  places_key_ref uuid,
  mail_email text,
  mail_from_name text,
  mail_username text,
  smtp_host text,
  smtp_port integer default 465,
  imap_host text,
  imap_port integer default 993,
  mail_secret_ref uuid,
  mail_status text not null default 'none' check (mail_status in ('none', 'connected', 'error')),
  mail_error text,
  imap_last_uid bigint,
  last_discovery_on date,
  updated_at timestamptz not null default now()
);

-- Recherches Google Maps (« menuisier Lausanne », « Elektriker Bern »…), parcourues tour à tour.
create table public.prospect_searches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  query text not null check (length(btrim(query)) between 2 and 200),
  language text not null default 'fr' check (language in ('fr', 'de', 'it')),
  enabled boolean not null default true,
  page_token text,
  exhausted boolean not null default false,
  found integer not null default 0,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, query)
);

create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  search_id uuid references public.prospect_searches (id) on delete set null,
  place_id text not null,
  name text not null,
  category text,
  address text,
  city text,
  website text,
  domain text,
  phone text,
  email text,
  rating numeric(2, 1),
  reviews integer,
  language text not null default 'fr' check (language in ('fr', 'de', 'it')),
  score integer check (score between 0 and 100),
  summary text,
  angle text,
  status text not null default 'new' check (status in (
    'new', 'no_email', 'not_relevant', 'to_review', 'approved', 'contacted', 'replied',
    'interested', 'not_interested', 'unsubscribed', 'bounced', 'skipped', 'customer', 'error'
  )),
  error text,
  -- Lien « ne plus me contacter » : jeton secret, sans compte ni mot de passe.
  stop_token uuid not null default gen_random_uuid() unique,
  last_contact_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, place_id)
);
-- Une entreprise n'est jamais contactée deux fois, même trouvée par deux recherches.
create unique index prospects_business_domain on public.prospects (business_id, domain) where domain is not null;
create index on public.prospects (business_id, status);

create table public.prospect_messages (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- 0 = premier e-mail, 1 et 2 = relances ; null pour une réponse reçue.
  step integer check (step between 0 and 5),
  direction text not null check (direction in ('out', 'in')),
  subject text not null default '',
  body text not null default '',
  status text not null check (status in ('draft', 'approved', 'sent', 'failed', 'cancelled', 'received')),
  scheduled_at timestamptz,
  sent_at timestamptz,
  message_id text,
  -- Réponse reçue : classement de l'IA (interested, not_now, not_interested, stop, auto_reply, other).
  label text,
  error text,
  created_at timestamptz not null default now()
);
create index on public.prospect_messages (business_id, status, scheduled_at);
create index on public.prospect_messages (prospect_id);
create index on public.prospect_messages (message_id) where message_id is not null;

-- Adresses et domaines à ne plus jamais contacter.
create table public.prospect_suppressions (
  business_id uuid not null references public.businesses (id) on delete cascade,
  value text not null check (value = lower(btrim(value))),
  reason text,
  created_at timestamptz not null default now(),
  primary key (business_id, value)
);

do $$
declare
  t text;
begin
  foreach t in array array['prospect_settings', 'prospect_searches', 'prospects', 'prospect_messages', 'prospect_suppressions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Les agents tournent toutes les 10 minutes (envois espacés, heures de bureau gérées par la fonction).
select cron.schedule('prospect', '*/10 * * * *', $$ select public.call_edge_function('prospect') $$);

-- Module visible tout de suite sur Cantia (activable sur les autres business depuis leurs réglages).
update public.businesses set modules = array_append(modules, 'prospection') where slug = 'cantia' and not ('prospection' = any (modules));
