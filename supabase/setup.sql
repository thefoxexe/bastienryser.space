-- Installation complète de bastienryser.space (généré par supabase/scripts/build-setup.mjs, ne pas modifier à la main).
-- À coller en une fois dans Supabase > SQL Editor > New query, puis Run, sur un projet neuf.
-- Contient 16 migrations, l'adresse du projet pour les tâches automatiques et l'accès admin.

-- ===========================================================================
-- 20261025000000_socle.sql
-- ===========================================================================

-- Étape 1 : socle. Seuls les comptes listés dans `admins` ont accès aux données.

create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

comment on table public.admins is
  'Comptes autorisés à utiliser le panel. Se remplit à la main depuis le tableau de bord Supabase.';

-- Vrai si la personne connectée est admin ET, si elle a activé la double
-- authentification, si sa session a bien été validée avec le code (aal2).
-- Toutes les règles RLS du panel s'appuient sur cette fonction.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1 from public.admins a where a.user_id = (select auth.uid())
    )
    and (
      coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
      or not exists (
        select 1
        from auth.mfa_factors f
        where f.user_id = (select auth.uid())
          and f.status = 'verified'
      )
    );
$$;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

alter table public.admins enable row level security;

-- Lecture seule de sa propre ligne. Aucune écriture possible depuis l'application.
create policy "admins_select_self"
  on public.admins
  for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_admin()));

revoke all on public.admins from anon;
revoke insert, update, delete, truncate on public.admins from authenticated;

-- ===========================================================================
-- 20261025000100_panel.sql
-- ===========================================================================

-- Étapes 2 à 8 : business, modules, réseaux sociaux, publication, suivi, journal.
-- Toutes les tables ont la RLS activée et ne s'ouvrent qu'à public.is_admin().

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.social_network as enum ('instagram', 'facebook', 'linkedin', 'linkedin_page', 'threads');
create type public.account_status as enum ('connected', 'expiring', 'expired', 'error');
create type public.post_status as enum ('draft', 'scheduled', 'publishing', 'published', 'partial', 'failed');
create type public.target_status as enum ('pending', 'publishing', 'published', 'failed');
create type public.media_kind as enum ('image', 'video', 'pdf');

-- ---------------------------------------------------------------------------
-- Business et modules
-- ---------------------------------------------------------------------------

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 2 and 40),
  name text not null check (length(name) between 1 and 80),
  description text,
  color text not null default '#1d1d1f' check (color ~ '^#[0-9a-fA-F]{6}$'),
  logo_path text,
  websites text[] not null default '{}',
  -- Modules activés, ex. {social}. Chaque module a ses propres tables et onglets.
  modules text[] not null default '{social}',
  position integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Module « Réseaux sociaux »
-- ---------------------------------------------------------------------------

create table public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  network public.social_network not null,
  display_name text not null,
  username text,
  avatar_url text,
  external_id text not null,
  -- Identifiants de secrets dans Supabase Vault : jamais le token en clair.
  token_ref uuid,
  token_expires_at timestamptz,
  refresh_token_ref uuid,
  refresh_expires_at timestamptz,
  status public.account_status not null default 'connected',
  last_error text,
  meta jsonb not null default '{}',
  connected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (business_id, network, external_id)
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  title text,
  status public.post_status not null default 'draft',
  scheduled_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  position integer not null,
  storage_path text not null,
  kind public.media_kind not null default 'image',
  mime_type text,
  size_bytes bigint,
  width integer,
  height integer,
  created_at timestamptz not null default now()
);

create table public.post_targets (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  social_account_id uuid references public.social_accounts (id) on delete set null,
  network public.social_network not null,
  caption text not null default '',
  status public.target_status not null default 'pending',
  external_post_id text,
  permalink text,
  error_message text,
  attempts integer not null default 0,
  -- null = brouillon, jamais pris par publish-due.
  next_attempt_at timestamptz,
  locked_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (post_id, social_account_id)
);

create table public.post_metrics (
  id uuid primary key default gen_random_uuid(),
  post_target_id uuid not null references public.post_targets (id) on delete cascade,
  fetched_at timestamptz not null default now(),
  impressions integer, -- « vues » chez Meta depuis 2025
  reach integer,
  likes integer,
  comments integer,
  shares integer,
  saves integer,
  raw jsonb not null default '{}'
);

-- Statistiques de compte, une ligne par jour (abonnés, portée…), uniquement si l'API les fournit.
create table public.account_insights (
  id uuid primary key default gen_random_uuid(),
  social_account_id uuid not null references public.social_accounts (id) on delete cascade,
  day date not null,
  followers integer,
  reach integer,
  impressions integer,
  interactions integer,
  fetched_at timestamptz not null default now(),
  unique (social_account_id, day)
);

create table public.activity_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses (id) on delete set null,
  kind text not null,
  message text not null,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Jetons anti-CSRF du flux OAuth (lus uniquement par l'edge function `oauth`).
create table public.oauth_states (
  state text primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider text not null check (provider in ('meta', 'linkedin', 'linkedin_page', 'threads')),
  code_verifier text,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create index on public.social_accounts (business_id);
create index on public.posts (business_id, scheduled_at);
create index on public.posts (status);
create index on public.post_media (post_id, position);
create index on public.post_targets (post_id);
create index on public.post_targets (status, next_attempt_at);
create index on public.post_metrics (post_target_id, fetched_at desc);
create index on public.account_insights (social_account_id, day desc);
create index on public.activity_log (created_at desc);
create index on public.activity_log (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS : tout passe par public.is_admin()
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'businesses', 'posts', 'post_media', 'post_targets', 'post_metrics',
    'account_insights', 'activity_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Comptes sociaux : lecture, modification et suppression par l'admin.
-- La création se fait uniquement par l'edge function OAuth (service role).
alter table public.social_accounts enable row level security;
create policy social_accounts_admin_select on public.social_accounts
  for select to authenticated using ((select public.is_admin()));
create policy social_accounts_admin_delete on public.social_accounts
  for delete to authenticated using ((select public.is_admin()));
revoke all on public.social_accounts from anon;
revoke insert, update on public.social_accounts from authenticated;

-- États OAuth : l'admin peut seulement en créer un.
alter table public.oauth_states enable row level security;
create policy oauth_states_admin_insert on public.oauth_states
  for insert to authenticated with check ((select public.is_admin()));
revoke all on public.oauth_states from anon;
revoke select, update, delete on public.oauth_states from authenticated;

-- ---------------------------------------------------------------------------
-- Tokens chiffrés (Supabase Vault). Réservé au service role (edge functions).
-- ---------------------------------------------------------------------------

create or replace function public.vault_store_token(p_secret text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  return vault.create_secret(p_secret, p_name || ':' || gen_random_uuid()::text);
end;
$$;

create or replace function public.vault_update_token(p_id uuid, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform vault.update_secret(p_id, p_secret);
end;
$$;

create or replace function public.vault_read_token(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_id;
$$;

create or replace function public.vault_delete_tokens()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id in (old.token_ref, old.refresh_token_ref);
  return old;
end;
$$;

create trigger social_accounts_delete_tokens
  after delete on public.social_accounts
  for each row execute function public.vault_delete_tokens();

revoke execute on function public.vault_store_token(text, text) from public, anon, authenticated;
revoke execute on function public.vault_update_token(uuid, text) from public, anon, authenticated;
revoke execute on function public.vault_read_token(uuid) from public, anon, authenticated;
revoke execute on function public.vault_delete_tokens() from public, anon, authenticated;
grant execute on function public.vault_store_token(text, text) to service_role;
grant execute on function public.vault_update_token(uuid, text) to service_role;
grant execute on function public.vault_read_token(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Publication : verrou et statuts
-- ---------------------------------------------------------------------------

-- Prend les cibles à publier et les verrouille (statut `publishing`) dans la même
-- requête. SKIP LOCKED garantit qu'une cible n'est jamais prise deux fois.
create or replace function public.claim_due_targets(p_limit integer default 10)
returns setof public.post_targets
language sql
security definer
set search_path = ''
as $$
  with due as (
    select t.id
    from public.post_targets t
    where t.status = 'pending'
      and t.next_attempt_at is not null
      and t.next_attempt_at <= now()
      and t.social_account_id is not null
    order by t.next_attempt_at
    limit p_limit
    for update skip locked
  )
  update public.post_targets t
  set status = 'publishing', locked_at = now(), attempts = t.attempts + 1
  from due
  where t.id = due.id
  returning t.*;
$$;

-- Une cible restée `publishing` plus de 15 minutes a peut-être été publiée :
-- on ne la relance jamais automatiquement, on la signale.
create or replace function public.release_stale_targets()
returns integer
language sql
security definer
set search_path = ''
as $$
  with stale as (
    update public.post_targets
    set status = 'failed',
        locked_at = null,
        error_message = 'Publication interrompue sans réponse du réseau. Vérifie sur le réseau si le post est en ligne avant de relancer.'
    where status = 'publishing' and locked_at < now() - interval '15 minutes'
    returning 1
  )
  select count(*)::integer from stale;
$$;

revoke execute on function public.claim_due_targets(integer) from public, anon, authenticated;
revoke execute on function public.release_stale_targets() from public, anon, authenticated;
grant execute on function public.claim_due_targets(integer) to service_role;
grant execute on function public.release_stale_targets() to service_role;

-- Statut du post calculé à partir de ses cibles.
create or replace function public.refresh_post_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_id uuid := coalesce(new.post_id, old.post_id);
  v_total integer;
  v_published integer;
  v_failed integer;
  v_publishing integer;
  v_pending integer;
  v_started integer;
  v_status public.post_status;
begin
  select
    count(*),
    count(*) filter (where status = 'published'),
    count(*) filter (where status = 'failed'),
    count(*) filter (where status = 'publishing'),
    count(*) filter (where status = 'pending'),
    count(*) filter (where attempts > 0)
  into v_total, v_published, v_failed, v_publishing, v_pending, v_started
  from public.post_targets
  where post_id = v_post_id;

  if v_total = 0 then
    return null;
  end if;

  if v_published = v_total then
    v_status := 'published';
  elsif v_publishing > 0 or (v_pending > 0 and v_started > 0) then
    v_status := 'publishing';
  elsif v_pending > 0 then
    -- Rien n'a encore démarré : on garde brouillon ou programmé.
    return null;
  elsif v_published > 0 then
    v_status := 'partial';
  else
    v_status := 'failed';
  end if;

  update public.posts
  set status = v_status,
      published_at = case when v_status = 'published' then coalesce(published_at, now()) else published_at end,
      updated_at = now()
  where id = v_post_id and status is distinct from v_status;

  return null;
end;
$$;

create trigger post_targets_refresh_post_status
  after insert or update of status, attempts or delete on public.post_targets
  for each row execute function public.refresh_post_status();

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger posts_touch_updated_at
  before update on public.posts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Stockage des fichiers (privé, URL signées)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('media', 'media', false, 104857600,
   array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'application/pdf']),
  ('logos', 'logos', false, 5242880,
   array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'])
on conflict (id) do nothing;

create policy storage_admin_select on storage.objects
  for select to authenticated
  using (bucket_id in ('media', 'logos') and (select public.is_admin()));
create policy storage_admin_insert on storage.objects
  for insert to authenticated
  with check (bucket_id in ('media', 'logos') and (select public.is_admin()));
create policy storage_admin_update on storage.objects
  for update to authenticated
  using (bucket_id in ('media', 'logos') and (select public.is_admin()));
create policy storage_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id in ('media', 'logos') and (select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Premier business
-- ---------------------------------------------------------------------------

insert into public.businesses (slug, name, description, color, websites, modules, position)
values (
  'cantia',
  'Cantia',
  'Comptabilité et partenaires',
  '#1d1d1f',
  array['https://cantia.ch', 'https://accounting.cantia.ch', 'https://partners.cantia.ch'],
  array['social'],
  0
)
on conflict (slug) do nothing;

-- ===========================================================================
-- 20261025000200_cron.sql
-- ===========================================================================

-- Tâches programmées. Elles lisent deux secrets du Vault :
--   project_url : à créer une fois par projet → select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   cron_secret : généré automatiquement par la migration 20261025000300 (vérifié par les Edge Functions).

create or replace function public.call_edge_function(p_name text)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/' || p_name,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$$;

revoke execute on function public.call_edge_function(text) from public, anon, authenticated;

-- Chaque minute : publier ce qui est dû.
select cron.schedule('publish-due', '* * * * *', $$ select public.call_edge_function('publish-due') $$);

-- Chaque jour (UTC) : renouveler les tokens, puis récupérer les statistiques.
select cron.schedule('refresh-tokens', '17 3 * * *', $$ select public.call_edge_function('refresh-tokens') $$);
select cron.schedule('fetch-metrics', '43 4 * * *', $$ select public.call_edge_function('fetch-metrics') $$);

-- ===========================================================================
-- 20261025000300_system_status.sql
-- ===========================================================================

-- Suivi de santé : dernière exécution de chaque tâche automatique, et diagnostic pour la page « État du système ».

create table public.system_heartbeats (
  job text primary key,
  last_run_at timestamptz not null default now(),
  last_ok boolean not null default true,
  last_detail text
);

alter table public.system_heartbeats enable row level security;
create policy system_heartbeats_admin_select on public.system_heartbeats
  for select to authenticated using ((select public.is_admin()));
revoke all on public.system_heartbeats from anon;
revoke insert, update, delete, truncate on public.system_heartbeats from authenticated;

-- Écrit par les Edge Functions (service role) à la fin de chaque passage.
create or replace function public.record_heartbeat(p_job text, p_ok boolean, p_detail text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.system_heartbeats (job, last_run_at, last_ok, last_detail)
  values (p_job, now(), p_ok, p_detail)
  on conflict (job) do update
    set last_run_at = excluded.last_run_at, last_ok = excluded.last_ok, last_detail = excluded.last_detail;
$$;

revoke execute on function public.record_heartbeat(text, boolean, text) from public, anon, authenticated;
grant execute on function public.record_heartbeat(text, boolean, text) to service_role;

-- Diagnostic réservé à l'admin : tâches pg_cron, secrets du Vault présents (oui/non, jamais leur valeur),
-- dernières exécutions pg_cron et nombre d'admins.
create or replace function public.system_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'cron_jobs', coalesce((
      select jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active) order by j.jobname)
      from cron.job j
    ), '[]'::jsonb),
    'cron_last_runs', coalesce((
      select jsonb_object_agg(r.jobname, jsonb_build_object('status', r.status, 'at', r.start_time, 'message', left(r.return_message, 200)))
      from (
        select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
        from cron.job_run_details d
        join cron.job j on j.jobid = d.jobid
        order by j.jobname, d.start_time desc
      ) r
    ), '{}'::jsonb),
    'vault', jsonb_build_object(
      'project_url', exists (select 1 from vault.secrets where name = 'project_url'),
      'cron_secret', exists (select 1 from vault.secrets where name = 'cron_secret')
    ),
    'admins', (select count(*) from public.admins)
  ) into v_result;

  return v_result;
end;
$$;

revoke execute on function public.system_status() from public, anon;
grant execute on function public.system_status() to authenticated;

-- ---------------------------------------------------------------------------
-- Secret des tâches automatiques : généré ici, gardé dans le Vault, jamais affiché.
-- pg_cron l'envoie (call_edge_function) et les Edge Functions le vérifient avec check_cron_secret().
-- ---------------------------------------------------------------------------

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret')
where not exists (select 1 from vault.secrets where name = 'cron_secret');

create or replace function public.check_cron_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'cron_secret' and p_secret is not null and decrypted_secret = p_secret
  );
$$;

revoke execute on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;

-- ===========================================================================
-- 20261025000400_data_module.sql
-- ===========================================================================

-- Module « Données » : surveillance des sites, connecteurs (Stripe, Plausible) et séries de chiffres réels.

-- ---------------------------------------------------------------------------
-- Surveillance des sites web de chaque business
-- ---------------------------------------------------------------------------

create table public.site_checks (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  url text not null,
  checked_at timestamptz not null default now(),
  ok boolean not null,
  status_code integer,
  response_ms integer,
  error text
);

create index on public.site_checks (business_id, url, checked_at desc);
create index on public.site_checks (checked_at);

-- ---------------------------------------------------------------------------
-- Connecteurs de données
-- ---------------------------------------------------------------------------

create table public.connectors (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('stripe', 'plausible')),
  label text not null,
  -- Réglages non secrets (ex. site_id et adresse d'une instance Plausible).
  config jsonb not null default '{}',
  -- Clé d'API chiffrée dans Vault : jamais en clair, jamais renvoyée au navigateur.
  credential_ref uuid,
  status text not null default 'connected' check (status in ('connected', 'error')),
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (business_id, kind)
);

-- Une valeur par connecteur, métrique, jour et unité (devise pour les revenus).
create table public.metric_points (
  id bigint generated always as identity primary key,
  connector_id uuid not null references public.connectors (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  metric text not null,
  day date not null,
  unit text not null default '',
  value numeric not null,
  updated_at timestamptz not null default now(),
  unique (connector_id, metric, day, unit)
);

create index on public.metric_points (business_id, metric, day);

-- ---------------------------------------------------------------------------
-- RLS : lecture et suppression par l'admin ; écriture par les Edge Functions.
-- ---------------------------------------------------------------------------

alter table public.site_checks enable row level security;
create policy site_checks_admin_select on public.site_checks
  for select to authenticated using ((select public.is_admin()));

alter table public.connectors enable row level security;
create policy connectors_admin_select on public.connectors
  for select to authenticated using ((select public.is_admin()));
create policy connectors_admin_delete on public.connectors
  for delete to authenticated using ((select public.is_admin()));

alter table public.metric_points enable row level security;
create policy metric_points_admin_select on public.metric_points
  for select to authenticated using ((select public.is_admin()));

revoke all on public.site_checks, public.connectors, public.metric_points from anon;
revoke insert, update, truncate on public.site_checks, public.connectors, public.metric_points from authenticated;
revoke delete on public.site_checks, public.metric_points from authenticated;

create or replace function public.connectors_delete_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.credential_ref;
  return old;
end;
$$;

create trigger connectors_delete_secret
  after delete on public.connectors
  for each row execute function public.connectors_delete_secret();

revoke execute on function public.connectors_delete_secret() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Disponibilité calculée côté base (évite de rapatrier des milliers de mesures).
-- ---------------------------------------------------------------------------

create or replace function public.site_uptime(p_business_id uuid default null, p_days integer default 30)
returns table (
  business_id uuid,
  url text,
  day date,
  checks integer,
  ok_checks integer,
  avg_ms integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.business_id,
    c.url,
    (c.checked_at at time zone 'Europe/Zurich')::date as day,
    count(*)::integer,
    count(*) filter (where c.ok)::integer,
    round(avg(c.response_ms) filter (where c.ok))::integer
  from public.site_checks c
  where c.checked_at >= now() - make_interval(days => p_days)
    and (p_business_id is null or c.business_id = p_business_id)
  group by 1, 2, 3
  order by 1, 2, 3;
$$;

revoke execute on function public.site_uptime(uuid, integer) from public, anon;
grant execute on function public.site_uptime(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Module activé pour les business existants, et tâches programmées.
-- ---------------------------------------------------------------------------

update public.businesses set modules = array_append(modules, 'data') where not ('data' = any (modules));
alter table public.businesses alter column modules set default '{social,data}';

-- Toutes les 5 minutes : disponibilité des sites. Chaque heure (à :07) : synchronisation des connecteurs.
select cron.schedule('monitor-sites', '*/5 * * * *', $$ select public.call_edge_function('monitor-sites') $$);
select cron.schedule('sync-connectors', '7 * * * *', $$ select public.call_edge_function('sync-connectors') $$);

-- ===========================================================================
-- 20261025000500_google_connectors.sql
-- ===========================================================================

-- Connecteurs Google : Search Console et Google Analytics 4, connectés par OAuth (refresh token dans Vault).

alter table public.connectors drop constraint connectors_kind_check;
alter table public.connectors add constraint connectors_kind_check
  check (kind in ('stripe', 'plausible', 'search_console', 'google_analytics'));

-- `pending` : compte Google connecté, mais la propriété (site ou propriété GA4) reste à choisir.
alter table public.connectors drop constraint connectors_status_check;
alter table public.connectors add constraint connectors_status_check
  check (status in ('connected', 'pending', 'error'));

-- Classements du moment (requêtes et pages les plus vues), remplacés à chaque synchronisation.
alter table public.connectors add column snapshot jsonb not null default '{}';

alter table public.oauth_states drop constraint oauth_states_provider_check;
alter table public.oauth_states add constraint oauth_states_provider_check
  check (provider in ('meta', 'linkedin', 'linkedin_page', 'threads', 'google'));

-- Contexte du flux (ex. quel connecteur Google est demandé).
alter table public.oauth_states add column context jsonb not null default '{}';

-- ===========================================================================
-- 20261025000600_keywords.sql
-- ===========================================================================

-- Suivi des mots-clés (Search Console) : historique quotidien par requête, mots-clés suivis, classements comparés.

create table public.search_queries_daily (
  connector_id uuid not null references public.connectors (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  day date not null,
  query text not null,
  clicks integer not null default 0,
  impressions integer not null default 0,
  position numeric(6, 2) not null,
  primary key (connector_id, day, query)
);

create index on public.search_queries_daily (business_id, query, day);
create index on public.search_queries_daily (business_id, day);

-- Mots-clés que Bastien veut suivre en priorité (toujours récupérés, même hors du top).
create table public.tracked_keywords (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  query text not null check (query = lower(btrim(query)) and length(query) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (business_id, query)
);

alter table public.search_queries_daily enable row level security;
create policy search_queries_daily_admin_select on public.search_queries_daily
  for select to authenticated using ((select public.is_admin()));
revoke all on public.search_queries_daily from anon;
revoke insert, update, delete, truncate on public.search_queries_daily from authenticated;

alter table public.tracked_keywords enable row level security;
create policy tracked_keywords_admin_all on public.tracked_keywords
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.tracked_keywords from anon;

-- Classement des mots-clés d'un business : période de p_days jours finissant au dernier jour livré par Google,
-- comparée à la période précédente de même durée. Position moyenne pondérée par les impressions (comme la Search Console).
-- `trend` : position quotidienne sur les 28 derniers jours livrés (null les jours sans impression).
create or replace function public.keyword_rankings(p_business_id uuid, p_days integer default 7, p_limit integer default 500)
returns table (
  query text,
  clicks bigint,
  impressions bigint,
  ctr numeric,
  "position" numeric,
  prev_clicks bigint,
  prev_impressions bigint,
  prev_position numeric,
  tracked boolean,
  first_seen date,
  trend numeric[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  with last_day as (
    select max(day) as d from public.search_queries_daily where business_id = p_business_id
  ),
  cur as (
    select s.query,
      sum(s.clicks) as clicks,
      sum(s.impressions) as impressions,
      sum(s.position * s.impressions) / nullif(sum(s.impressions), 0) as position
    from public.search_queries_daily s, last_day
    where s.business_id = p_business_id and s.day > last_day.d - p_days and s.day <= last_day.d
    group by s.query
  ),
  prev as (
    select s.query,
      sum(s.clicks) as clicks,
      sum(s.impressions) as impressions,
      sum(s.position * s.impressions) / nullif(sum(s.impressions), 0) as position
    from public.search_queries_daily s, last_day
    where s.business_id = p_business_id and s.day > last_day.d - 2 * p_days and s.day <= last_day.d - p_days
    group by s.query
  ),
  tracked as (
    select t.query from public.tracked_keywords t where t.business_id = p_business_id
  ),
  selected as (
    select q.query from (
      select cur.query from cur order by cur.impressions desc limit p_limit
    ) q
    union
    select tracked.query from tracked
  )
  select
    sel.query,
    coalesce(cur.clicks, 0),
    coalesce(cur.impressions, 0),
    case when coalesce(cur.impressions, 0) > 0 then round(cur.clicks::numeric / cur.impressions * 100, 2) end,
    round(cur.position, 1),
    coalesce(prev.clicks, 0),
    coalesce(prev.impressions, 0),
    round(prev.position, 1),
    exists (select 1 from tracked t where t.query = sel.query),
    (select min(s.day) from public.search_queries_daily s where s.business_id = p_business_id and s.query = sel.query),
    (
      select array_agg(round(d.position, 1) order by g.day)
      from last_day,
        generate_series(last_day.d - 27, last_day.d, interval '1 day') as g(day)
        left join lateral (
          select sum(s.position * s.impressions) / nullif(sum(s.impressions), 0) as position
          from public.search_queries_daily s
          where s.business_id = p_business_id and s.query = sel.query and s.day = g.day::date
        ) d on true
    )
  from selected sel
  left join cur on cur.query = sel.query
  left join prev on prev.query = sel.query
  order by coalesce(cur.impressions, 0) desc, sel.query;
$$;

revoke execute on function public.keyword_rankings(uuid, integer, integer) from public, anon;
grant execute on function public.keyword_rankings(uuid, integer, integer) to authenticated;

-- Historique d'un mot-clé (page de détail).
create or replace function public.keyword_history(p_business_id uuid, p_query text, p_days integer default 90)
returns table (day date, clicks bigint, impressions bigint, "position" numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.day,
    sum(s.clicks),
    sum(s.impressions),
    round(sum(s.position * s.impressions) / nullif(sum(s.impressions), 0), 1)
  from public.search_queries_daily s
  where s.business_id = p_business_id
    and s.query = p_query
    and s.day > (select max(day) from public.search_queries_daily where business_id = p_business_id) - p_days
  group by s.day
  order by s.day;
$$;

revoke execute on function public.keyword_history(uuid, text, integer) from public, anon;
grant execute on function public.keyword_history(uuid, text, integer) to authenticated;

-- ===========================================================================
-- 20261025000700_hardening.sql
-- ===========================================================================

-- Durcissement relevé par les contrôles de sécurité de Supabase.

-- Fonction de déclencheur : jamais appelée directement, donc pas exposée par l'API.
revoke execute on function public.refresh_post_status() from public, anon, authenticated;

-- pg_net hors du schéma public (l'extension n'est pas déplaçable : on la recrée, ses fonctions restent dans `net`).
drop extension if exists pg_net;
create extension pg_net with schema extensions;

-- ===========================================================================
-- 20261025000800_more_networks.sql
-- ===========================================================================

-- Nouveaux réseaux : YouTube, TikTok, Bluesky, Pinterest et X (Threads devient disponible).

alter type public.social_network add value if not exists 'youtube';
alter type public.social_network add value if not exists 'tiktok';
alter type public.social_network add value if not exists 'bluesky';
alter type public.social_network add value if not exists 'pinterest';
alter type public.social_network add value if not exists 'x';

alter table public.oauth_states drop constraint oauth_states_provider_check;
alter table public.oauth_states add constraint oauth_states_provider_check
  check (provider in ('meta', 'linkedin', 'linkedin_page', 'threads', 'google', 'youtube', 'tiktok', 'pinterest', 'x'));

-- Tableau Pinterest où publier, choisi par l'admin parmi ceux lus à la connexion (meta.boards).
-- Les comptes ne sont pas modifiables directement depuis le navigateur : cette fonction ne touche que ce réglage.
create or replace function public.set_pinterest_board(p_account_id uuid, p_board_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  update public.social_accounts
  set meta = jsonb_set(meta, '{board_id}', to_jsonb(p_board_id))
  where id = p_account_id
    and network::text = 'pinterest'
    and exists (select 1 from jsonb_array_elements(coalesce(meta -> 'boards', '[]'::jsonb)) b where b ->> 'id' = p_board_id);
  if not found then
    raise exception 'Tableau inconnu' using errcode = '22023';
  end if;
end;
$$;

revoke execute on function public.set_pinterest_board(uuid, text) from public, anon;
grant execute on function public.set_pinterest_board(uuid, text) to authenticated;

-- ===========================================================================
-- 20261025000900_finances.sql
-- ===========================================================================

-- Finances : écritures saisies à la main (factures encaissées, charges), en plus des chiffres Stripe.

create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('income', 'expense')),
  -- Toujours positif : le sens vient de `kind` (revenu ou charge).
  amount numeric(12, 2) not null check (amount > 0),
  currency text not null default 'chf' check (currency ~ '^[a-z]{3}$'),
  label text not null check (length(btrim(label)) between 1 and 160),
  category text check (category is null or length(category) <= 60),
  -- Numéro de facture ou de pièce, facultatif.
  reference text check (reference is null or length(reference) <= 60),
  created_at timestamptz not null default now()
);

create index on public.ledger_entries (business_id, day);

alter table public.ledger_entries enable row level security;
create policy ledger_entries_admin_all on public.ledger_entries
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.ledger_entries from anon;

-- ===========================================================================
-- 20261025001000_ai.sql
-- ===========================================================================

-- Assistant IA : brief du jour mis en cache (un par business et par jour, plus un pour l'accueil).

create table public.ai_briefs (
  id uuid primary key default gen_random_uuid(),
  -- null : brief de l'accueil, tous business réunis.
  business_id uuid references public.businesses (id) on delete cascade,
  day date not null,
  content text not null,
  created_at timestamptz not null default now()
);

create unique index ai_briefs_scope_day on public.ai_briefs (coalesce(business_id, '00000000-0000-0000-0000-000000000000'::uuid), day);

alter table public.ai_briefs enable row level security;
create policy ai_briefs_admin_all on public.ai_briefs
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.ai_briefs from anon;

-- ===========================================================================
-- 20261025001100_ai_memory.sql
-- ===========================================================================

-- Mémoire de l'assistant : ce qu'il sait d'un business (offre, clients, objectifs…) ou de Bastien en général.

create table public.ai_memories (
  id uuid primary key default gen_random_uuid(),
  -- null : valable pour tous les business.
  business_id uuid references public.businesses (id) on delete cascade,
  content text not null check (length(btrim(content)) between 1 and 600),
  created_at timestamptz not null default now()
);

create index on public.ai_memories (business_id, created_at);

alter table public.ai_memories enable row level security;
create policy ai_memories_admin_all on public.ai_memories
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.ai_memories from anon;

-- ===========================================================================
-- 20261025001200_push.sql
-- ===========================================================================

-- Notifications push (app installée ou navigateur) : abonnements des appareils et clés VAPID.
-- La clé privée VAPID est générée par l'Edge Function `push` au premier usage et rangée dans le Vault.

create table public.push_subscriptions (
  endpoint text primary key check (endpoint ~ '^https://'),
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_error text
);

alter table public.push_subscriptions enable row level security;
create policy push_subscriptions_admin_all on public.push_subscriptions
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.push_subscriptions from anon;

-- Une seule ligne : la clé publique (partagée avec le navigateur) et la référence Vault de la clé privée.
create table public.push_config (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key_ref uuid not null,
  created_at timestamptz not null default now()
);

alter table public.push_config enable row level security;
-- Lecture réservée à l'Edge Function (service role) : aucune politique pour les utilisateurs.
revoke all on public.push_config from anon, authenticated;

-- Chaque lundi à 7 h 03 UTC (8 h ou 9 h en Suisse) : le résumé de la semaine.
select cron.schedule('weekly-push', '3 7 * * 1', $$ select public.call_edge_function('push') $$);

-- ===========================================================================
-- 20261025001300_projects.sql
-- ===========================================================================

-- Chantiers : projets internes d'un business (ex. un site client chez WebAlp), avec tâches, pièces jointes
-- et écritures de finances liées (factures, charges).

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  client text check (client is null or length(client) <= 120),
  url text check (url is null or length(url) <= 300),
  description text check (description is null or length(description) <= 4000),
  status text not null default 'active' check (status in ('active', 'paused', 'done')),
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.projects (business_id, status);

create table public.project_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  notes text check (notes is null or length(notes) <= 4000),
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  due_date date,
  position integer not null default 0,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.project_tasks (project_id, status, position);

create table public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  storage_path text not null unique,
  name text not null check (length(name) between 1 and 200),
  size bigint not null default 0,
  mime text,
  created_at timestamptz not null default now()
);
create index on public.project_files (project_id);

-- Une écriture (facture encaissée, charge) peut appartenir à un chantier.
alter table public.ledger_entries add column project_id uuid references public.projects (id) on delete set null;
create index on public.ledger_entries (project_id);

alter table public.projects enable row level security;
alter table public.project_tasks enable row level security;
alter table public.project_files enable row level security;
create policy projects_admin_all on public.projects for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy project_tasks_admin_all on public.project_tasks for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy project_files_admin_all on public.project_files for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.projects, public.project_tasks, public.project_files from anon;

-- Pièces jointes : bucket privé, accès admin uniquement (téléchargement par URL signée).
insert into storage.buckets (id, name, public, file_size_limit)
values ('project-files', 'project-files', false, 52428800)
on conflict (id) do nothing;

create policy project_files_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'project-files' and (select public.is_admin()));
create policy project_files_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files' and (select public.is_admin()));
create policy project_files_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'project-files' and (select public.is_admin()));

-- Module activé pour les business existants.
update public.businesses set modules = array_append(modules, 'projects') where not ('projects' = any (modules));

-- ===========================================================================
-- 20261025001400_time.sql
-- ===========================================================================

-- Pointage des heures par projet : chrono (une seule session en cours à la fois) ou saisie manuelle.

alter table public.projects add column hourly_rate numeric(10, 2) check (hourly_rate is null or hourly_rate >= 0);

create table public.project_time_entries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  task_id uuid references public.project_tasks (id) on delete set null,
  started_at timestamptz not null,
  -- null : chrono en cours.
  ended_at timestamptz check (ended_at is null or ended_at >= started_at),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now()
);
create index on public.project_time_entries (project_id, started_at desc);
-- Un seul chrono en cours, tous projets confondus.
create unique index project_time_entries_one_running on public.project_time_entries ((true)) where ended_at is null;

alter table public.project_time_entries enable row level security;
create policy project_time_entries_admin_all on public.project_time_entries
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.project_time_entries from anon;

-- ===========================================================================
-- 20261025001500_instagram_login.sql
-- ===========================================================================

-- Connexion Instagram directe (sans Page Facebook) : nouveau fournisseur OAuth.
alter table public.oauth_states drop constraint oauth_states_provider_check;
alter table public.oauth_states add constraint oauth_states_provider_check
  check (provider in ('meta', 'instagram', 'linkedin', 'linkedin_page', 'threads', 'google', 'youtube', 'tiktok', 'pinterest', 'x'));

-- ===========================================================================
-- 20261025001600_orphan_targets.sql
-- ===========================================================================

-- Cibles sans compte (compte supprimé lors d'une reconnexion) : elles restaient `pending` pour toujours
-- et le post affichait « En cours ». Désormais :
-- 1. un compte reconnecté reprend les cibles orphelines du même business et du même réseau ;
-- 2. une cible orpheline arrivée à échéance est prise quand même et passe en `failed` avec un message clair.

create or replace function public.claim_due_targets(p_limit integer default 10)
returns setof public.post_targets
language sql
security definer
set search_path = ''
as $$
  with due as (
    select t.id
    from public.post_targets t
    where t.status = 'pending'
      and t.next_attempt_at is not null
      and t.next_attempt_at <= now()
    order by t.next_attempt_at
    limit p_limit
    for update skip locked
  )
  update public.post_targets t
  set status = 'publishing', locked_at = now(), attempts = t.attempts + 1
  from due
  where t.id = due.id
  returning t.*;
$$;

create or replace function public.adopt_orphan_targets()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.post_targets t
  set social_account_id = new.id
  from public.posts p
  where p.id = t.post_id
    and p.business_id = new.business_id
    and t.network = new.network
    and t.social_account_id is null
    and t.status in ('pending', 'failed');
  return null;
end;
$$;

revoke execute on function public.adopt_orphan_targets() from public, anon, authenticated;

drop trigger if exists social_accounts_adopt_orphans on public.social_accounts;
create trigger social_accounts_adopt_orphans
  after insert on public.social_accounts
  for each row execute function public.adopt_orphan_targets();

-- ===========================================================================
-- 20261025001700_video.sql
-- ===========================================================================

-- Vidéos : durée, couverture choisie (image extraite ou fichier importé) et reprise du traitement Instagram.
alter table public.post_media add column if not exists duration_ms integer;
alter table public.post_media add column if not exists cover_ms integer;
alter table public.post_media add column if not exists cover_path text;

-- Conteneur Instagram déjà créé : un nouvel essai reprend son traitement au lieu de renvoyer la vidéo.
alter table public.post_targets add column if not exists container_id text;

-- ===========================================================================
-- 20261025001800_milestones.sql
-- ===========================================================================

-- Jalons : ce qui a été changé un jour donné (SEO, contenu, technique, campagne),
-- affichés comme repères sur les graphiques pour juger l'effet avant / après.
create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  day date not null,
  title text not null check (char_length(title) between 1 and 120),
  note text check (note is null or char_length(note) <= 2000),
  kind text not null default 'seo' check (kind in ('seo', 'contenu', 'technique', 'campagne', 'autre')),
  created_at timestamptz not null default now()
);

create index on public.milestones (business_id, day);

alter table public.milestones enable row level security;
create policy milestones_admin_all on public.milestones
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.milestones from anon;

-- ===========================================================================
-- 20261025001900_veille.sql
-- ===========================================================================

-- Veille : des comptes TikTok surveillés, chaque nouvelle vidéo retranscrite (Whisper), expliquée (Claude)
-- puis envoyée dans un groupe ou un canal Telegram. La détection et le téléchargement tournent dans
-- GitHub Actions (yt-dlp), le traitement dans l'Edge Function `veille`. Le jeton du bot reste dans Vault.

create table public.veille_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  telegram_ref uuid,
  bot_username text,
  chat_id text,
  chat_title text,
  thread_id integer,
  instructions text not null default '',
  disclaimer boolean not null default true,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.veille_sources (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  platform text not null default 'tiktok' check (platform in ('tiktok')),
  handle text not null check (handle ~ '^[A-Za-z0-9._]{2,40}$'),
  enabled boolean not null default true,
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (business_id, platform, handle)
);

create table public.veille_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  source_id uuid references public.veille_sources (id) on delete set null,
  external_id text,
  url text not null,
  title text,
  posted_at timestamptz,
  -- queued : lien ajouté à la main, en attente ; seen : vidéo déjà là au démarrage de la veille (non envoyée).
  status text not null default 'processing' check (status in ('queued', 'seen', 'processing', 'sent', 'failed')),
  transcript text,
  message text,
  error text,
  telegram_message_id bigint,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (business_id, external_id)
);

-- Tâche GitHub : référence Vault de sa clé d'accès et état du dernier passage (une seule ligne).
create table public.veille_runner (
  id boolean primary key default true check (id),
  secret_ref uuid,
  last_run_at timestamptz,
  last_ok boolean,
  last_detail text
);

create index on public.veille_items (business_id, created_at desc);
create index on public.veille_items (status) where status in ('queued', 'failed');

do $$
declare
  t text;
begin
  foreach t in array array['veille_settings', 'veille_sources', 'veille_items', 'veille_runner'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- ===========================================================================
-- 20261025002000_veille_filter.sql
-- ===========================================================================

-- Veille : filtre par catégorie (lue dans le bandeau de la vidéo) avant retranscription.
alter table public.veille_settings add column if not exists filter text not null default '';
alter table public.veille_items add column if not exists category text;
alter table public.veille_items drop constraint if exists veille_items_status_check;
alter table public.veille_items add constraint veille_items_status_check
  check (status in ('queued', 'seen', 'processing', 'sent', 'failed', 'skipped'));

-- ===========================================================================
-- 20261025002100_whop.sql
-- ===========================================================================

-- Whop : paiements encaissés (clé d'API d'entreprise dans Vault, lue par l'Edge Function `connectors`).

alter table public.connectors drop constraint connectors_kind_check;
alter table public.connectors add constraint connectors_kind_check
  check (kind in ('stripe', 'plausible', 'search_console', 'google_analytics', 'whop'));

-- ===========================================================================
-- 20261025002200_fx_rates.sql
-- ===========================================================================

-- Taux de change officiels (BCE, via Frankfurter) : valeur d'une unité de devise en francs suisses, jour ouvré par jour ouvré.
-- Remplis par l'Edge Function `sync-connectors` ; servent à additionner les encaissements de tous les business en CHF.

create table public.fx_rates (
  day date not null,
  currency text not null check (currency ~ '^[a-z]{3}$'),
  chf numeric not null check (chf > 0),
  primary key (currency, day)
);

alter table public.fx_rates enable row level security;
create policy fx_rates_admin_select on public.fx_rates
  for select to authenticated using ((select public.is_admin()));
revoke all on public.fx_rates from anon;
revoke insert, update, delete, truncate on public.fx_rates from authenticated;

-- ===========================================================================
-- 20261025002300_revenue_model.sql
-- ===========================================================================

-- Modèle de revenus d'un business : abonnements (encaissements synchronisés : Whop, Stripe),
-- devis (paiements relevés à la main, onglet Encaissements) ou les deux.
alter table public.businesses add column if not exists revenue_model text not null default 'quotes'
  check (revenue_model in ('subscriptions', 'quotes', 'mixed'));

-- Client payeur d'un encaissement relevé à la main (facultatif).
alter table public.ledger_entries add column if not exists client text
  check (client is null or length(btrim(client)) between 1 and 120);

-- ===========================================================================
-- 20261025002400_app_connector.sql
-- ===========================================================================

-- Connecteur « Application » : statistiques d'une application maison (ex. Cantia), lues sur sa fonction `panel-stats`
-- avec une clé secrète (Vault). Séries quotidiennes dans metric_points (métriques app_*), totaux et entreprises dans snapshot.
alter table public.connectors drop constraint connectors_kind_check;
alter table public.connectors add constraint connectors_kind_check
  check (kind in ('stripe', 'plausible', 'search_console', 'google_analytics', 'whop', 'app'));

-- ===========================================================================
-- 20261025002500_cloudflare.sql
-- ===========================================================================

-- Cloudflare Web Analytics : visites et pages vues sans cookies (jeton d'API en lecture dans Vault).
-- Remplace Plausible dans l'interface ; l'ancien type reste accepté pour ne rien casser.
alter table public.connectors drop constraint connectors_kind_check;
alter table public.connectors add constraint connectors_kind_check
  check (kind in ('stripe', 'plausible', 'search_console', 'google_analytics', 'whop', 'app', 'cloudflare'));

-- ===========================================================================
-- 20261025002600_keyword_progress.sql
-- ===========================================================================
-- Progression du classement : par semaine (fenêtres de 7 jours finissant au dernier jour livré par Google),
-- nombre de mots-clés dans chaque tranche de position (position moyenne de la semaine, pondérée par les impressions).
create or replace function public.keyword_progress(p_business_id uuid, p_weeks integer default 70)
returns table (
  week_end date,
  top3 integer,
  top10 integer,
  top20 integer,
  top50 integer,
  beyond integer,
  clicks bigint,
  impressions bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with last_day as (
    select max(day) as d from public.search_queries_daily where business_id = p_business_id
  ),
  first_day as (
    select min(day) as d from public.search_queries_daily where business_id = p_business_id
  ),
  weekly as (
    select ld.d - ((ld.d - s.day) / 7) * 7 as week_end,
      s.query,
      sum(s.clicks) as clicks,
      sum(s.impressions) as impressions,
      sum(s.position * s.impressions) / nullif(sum(s.impressions), 0) as position
    from public.search_queries_daily s, last_day ld, first_day fd
    -- Seulement des semaines complètes : la plus ancienne ne doit pas commencer avant le premier jour connu.
    where s.business_id = p_business_id and s.day > ld.d - 7 * p_weeks and s.day <= ld.d
      and ld.d - ((ld.d - s.day) / 7) * 7 - 6 >= fd.d
    group by 1, 2
  )
  select w.week_end,
    (count(*) filter (where w.position <= 3.5))::integer,
    (count(*) filter (where w.position > 3.5 and w.position <= 10.5))::integer,
    (count(*) filter (where w.position > 10.5 and w.position <= 20.5))::integer,
    (count(*) filter (where w.position > 20.5 and w.position <= 50.5))::integer,
    (count(*) filter (where w.position > 50.5))::integer,
    sum(w.clicks)::bigint,
    sum(w.impressions)::bigint
  from weekly w
  where w.position is not null
  group by w.week_end
  order by w.week_end;
$$;

revoke execute on function public.keyword_progress(uuid, integer) from public, anon;
grant execute on function public.keyword_progress(uuid, integer) to authenticated;

-- ===========================================================================
-- 20261025002700_music_options_avatars.sql
-- ===========================================================================
-- Musique sur les vidéos, réglages de publication par réseau, photos de profil durables.

-- Bibliothèque de musiques (fichiers dans le stockage « media », dossier library/music).
create table public.music_tracks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  artist text check (artist is null or length(artist) <= 200),
  storage_path text not null unique check (storage_path like 'library/music/%'),
  mime_type text not null,
  duration_ms integer check (duration_ms is null or duration_ms > 0),
  -- D'où vient le morceau (Pixabay, YouTube Audio Library, perso…), pour s'y retrouver côté droits.
  source text check (source is null or length(source) <= 300),
  created_at timestamptz not null default now()
);

alter table public.music_tracks enable row level security;
create policy music_tracks_admin_all on public.music_tracks
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.music_tracks from anon;

-- Fichiers audio acceptés dans le stockage des médias.
update storage.buckets
set allowed_mime_types = (
  select array_agg(distinct t)
  from unnest(coalesce(allowed_mime_types, '{}') || array['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm']) t
)
where id = 'media';

-- Vidéo mixée avec une musique : le fichier d'origine reste disponible pour revenir en arrière.
alter table public.post_media add column if not exists source_path text;
alter table public.post_media add column if not exists audio_mix jsonb;

-- Réglages propres à une cible (format YouTube, brouillon TikTok…).
alter table public.post_targets add column if not exists options jsonb not null default '{}'::jsonb;

-- Copies des photos de profil des comptes connectés (les liens de Meta et TikTok expirent).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

-- ===========================================================================
-- 20261025002800_prospection.sql
-- ===========================================================================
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

-- ===========================================================================
-- 20261025002900_prospection_free.sql
-- ===========================================================================
-- Prospection : compteur mensuel Google Maps (plafond pour rester dans la part gratuite), une seule relance par défaut,
-- démarrage doux (15 e-mails par jour), et réglages de Cantia pré-remplis.

alter table public.prospect_settings add column if not exists places_month text;
alter table public.prospect_settings add column if not exists places_calls integer not null default 0;
alter table public.prospect_settings alter column followup_days set default '{4}';
alter table public.prospect_settings alter column daily_limit set default 15;

insert into public.prospect_settings (business_id, pitch, signature, followup_days, daily_limit)
select id,
  'Cantia (cantia.ch) est un logiciel suisse de gestion pour les artisans et les PME du bâtiment : devis, factures QR, planning, rapports de chantier, heures, salaires, TVA et rentabilité réunis au même endroit. Il fonctionne dans le navigateur, sur ordinateur comme sur téléphone, sans rien installer. Formules dès CHF 39.– par mois, sans engagement, avec 14 jours d''essai gratuit. Les entreprises qui démarrent ont 3 mois offerts (cantia.ch/nouvelle-entreprise). Objectif du message : proposer une démonstration de 10 minutes ou l''essai gratuit, sans pression.',
  E'Bastien Ryser\nCantia · cantia.ch',
  '{4}',
  15
from public.businesses
where slug = 'cantia'
on conflict (business_id) do nothing;

-- ===========================================================================
-- 20261025003000_agents.sql
-- ===========================================================================
-- Équipe d'agents : interrupteur et journal par agent, fiche de connaissance du produit, rythme de recherche quotidien.

create table public.agents (
  id text primary key check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.agents (id) values ('chercheur'), ('analyste'), ('commercial'), ('courrier'), ('community') on conflict do nothing;

create table public.agent_logs (
  id bigint generated always as identity primary key,
  agent text not null,
  business_id uuid references public.businesses (id) on delete cascade,
  level text not null default 'info' check (level in ('info', 'warn', 'error')),
  message text not null check (length(message) <= 1000),
  created_at timestamptz not null default now()
);
create index on public.agent_logs (agent, created_at desc);
create index on public.agent_logs (created_at);

do $$
declare
  t text;
begin
  foreach t in array array['agents', 'agent_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Tout ce que l'entreprise propose (fonctionnalités, tarifs, offres) : lu par le commercial et le tri des réponses.
alter table public.prospect_settings add column if not exists knowledge text not null default '' check (length(knowledge) <= 15000);
-- Recherches Google du jour (réparties sur la journée, week-end compris).
alter table public.prospect_settings add column if not exists places_day text;
alter table public.prospect_settings add column if not exists places_day_calls integer not null default 0;

-- Lecture du site (gratuite) séparée de la rédaction (IA, seulement quand il faut de nouveaux e-mails).
alter table public.prospects add column if not exists site_text text;
alter table public.prospects drop constraint if exists prospects_status_check;
alter table public.prospects add constraint prospects_status_check check (status in (
  'new', 'qualified', 'no_email', 'not_relevant', 'to_review', 'approved', 'contacted', 'replied',
  'interested', 'not_interested', 'unsubscribed', 'bounced', 'skipped', 'customer', 'error'
));

update public.prospect_settings s
set knowledge = $kb$CANTIA — fiche de référence (source : cantia.ch, décembre 2026). Ne rien affirmer qui n'est pas ici.

QUI : Cantia est un logiciel suisse de gestion pour les entreprises qui travaillent par projets. Cible principale : artisans, entreprises générales et PME du bâtiment. Aussi : service et entretien (nettoyage, conciergerie, garages, déménagement), bureaux d'études (ingénieurs, architectes, géomètres), agences et événementiel. Conçu et hébergé en Suisse (données à Zurich). Site et interface en français, allemand et italien. Fonctionne dans le navigateur, sur ordinateur et téléphone, sans rien installer (app.cantia.ch).

LE FIL : Signer → Organiser → Collaborer → Facturer → Piloter. Tout ce qui se gérait entre un tableur, des papiers et WhatsApp tient dans un seul outil.

FONCTIONNALITÉS
- Devis : dictée vocale des lignes sur le chantier ou en voiture, transformées en positions chiffrées avec les prix du catalogue ; modèles réutilisables ; alerte si un prix diffère du catalogue ; signature du client en ligne, sans compte ; suivi des statuts.
- Facturation : facture QR suisse conforme générée automatiquement (IBAN, référence QRR/SCOR) ; devis accepté → facture en un clic ; factures d'acompte ; factures ouvertes suivies et relancées ; rapprochement des paiements par référence.
- Rapports de chantier : notes vocales et photos géolocalisées → rapport rédigé par l'IA, prêt à envoyer en PDF.
- Travaux supplémentaires : chaque extra devient un document numéroté, signé en ligne par le client, puis facturé automatiquement.
- Soumissions (bêta) : importer la soumission PDF de l'architecte (CAN ou non), mettre ses prix, renvoyer le PDF d'origine rempli.
- Métrés / post-calcul : quantités exécutées et coûts réels → bénéfice position par position.
- Planning d'équipe (membres × jours, lié aux chantiers) ; planning de chantier proposé par l'IA (phases SIA).
- RH et salaires : heures pointées par chantier sur le téléphone, frais, fiches de salaire brut → net (AVS/AC, LPP, LAA, impôt à la source), certificats de salaire.
- Rentabilité par chantier : devisé contre coût réel (matériel et main-d'œuvre depuis les heures), ticket photographié lu automatiquement, badge vert/orange/rouge.
- Trésorerie : projection à 90 jours (factures à encaisser, salaires, sous-traitants, charges récurrentes).
- Comptabilité et TVA : décompte TVA préparé à partir des factures.
- Assistant vocal IA dans toute l'application.
- Intégration Bexio (clients, articles, factures envoyées en brouillon, statuts de paiement synchronisés toutes les 15 minutes). Cantia fonctionne aussi sans Bexio.
- Import des clients et du catalogue depuis Excel ou CSV. Portail client sécurisé.

TARIFS (prix finaux, aucune TVA ajoutée, sans engagement ; facturation mensuelle, ou annuelle avec −20 %)
- Essentiel, CHF 39.–/mois : 3 membres, 5 Go ; devis, factures et rapports illimités ; factures QR et personnalisation ; comptabilité et TVA ; 40 modèles de devis ; assistant 150 usages/mois ; 1 soumission à l'essai.
- Équipe, CHF 79.–/mois : 10 membres, 15 Go ; tout Essentiel sans limite de modèles ; planning, heures et salaires ; rentabilité et trésorerie à 90 jours ; documents dans la langue du client ; planning de chantier par l'IA ; 3 soumissions/mois ; 600 usages.
- Entreprise, CHF 129.–/mois : 25 membres, 40 Go ; tout Équipe ; suivi d'ouverture et relances automatiques des devis ; soumissions illimitées ; 2 000 usages ; support prioritaire.
- Plus de 25 personnes ou besoin particulier : sur demande ; développements sur mesure possibles.

ESSAI : 14 jours sur chaque formule. Une carte est demandée à l'inscription (vérification anti-faux comptes par Stripe) ; rien n'est débité pendant l'essai ; résiliation en ligne en deux clics.

NOUVELLES ENTREPRISES : pour une entreprise créée il y a moins de 6 mois, 3 mois offerts au lieu de 14 jours, sur demande via cantia.ch/nouvelle-entreprise (code personnel envoyé par e-mail, valable 60 jours). Ne le proposer que si l'entreprise semble récente, et toujours avec cette condition.

CONTACT : info@cantia.ch · +41 78 450 14 57 · cantia.ch$kb$
from public.businesses b
where b.id = s.business_id and b.slug = 'cantia' and s.knowledge = '';

-- ===========================================================================
-- 20261025003100_signature_html.sql
-- ===========================================================================
-- Signature HTML (copiée depuis un générateur de signature) : ajoutée à la version HTML des e-mails de prospection.
alter table public.prospect_settings add column if not exists signature_html text not null default '' check (length(signature_html) <= 20000);

-- ===========================================================================
-- 20261025003200_agent_names.sql
-- ===========================================================================
-- Prénom de chaque agent, modifiable depuis la page Équipe (la commerciale s'appelle Salma).
alter table public.agents add column if not exists name text check (name is null or length(btrim(name)) between 1 and 40);
update public.agents set name = 'Salma' where id = 'commercial' and name is null;

-- ===========================================================================
-- 20261025003300_agent_schedules.sql
-- ===========================================================================
-- Emploi du temps de chaque agent (heure de Zurich) : en dehors, il ne fait rien (aucune requête, aucun crédit d'IA).
-- days : 1 = lundi … 7 = dimanche. always : travaille à toute heure (publication des posts programmés).
alter table public.agents add column if not exists schedule jsonb not null default '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30"}'::jsonb;
update public.agents set schedule = '{"days":[1,2,3,4,5,6,7],"start":"08:00","end":"17:30"}'::jsonb where id in ('chercheur', 'analyste');
update public.agents set schedule = '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30"}'::jsonb where id in ('commercial', 'courrier');
update public.agents set schedule = '{"always":true,"days":[1,2,3,4,5,6,7],"start":"00:00","end":"23:59"}'::jsonb where id = 'community';

-- ===========================================================================
-- 20261025003400_agent_lunch_break.sql
-- ===========================================================================
-- Pause de midi pour tous les agents : aucune activité entre 12 h et 13 h (heure de Zurich).
alter table public.agents alter column schedule set default '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30","pause":{"start":"12:00","end":"13:00"}}'::jsonb;
update public.agents set schedule = schedule || '{"pause":{"start":"12:00","end":"13:00"}}'::jsonb;

-- ===========================================================================
-- 20261025003500_advisors.sql
-- ===========================================================================
-- Deux conseillers : Prab (croissance : site, Google, visites, réseaux) et Enzo (business : argent, clients, prospection).
-- Ils lisent les vrais chiffres du panel et rendent un avis écrit (état des lieux et priorités), à la demande.
alter table public.agents drop constraint if exists agents_id_check;
alter table public.agents add constraint agents_id_check check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community', 'conseil_web', 'conseil_business'));
insert into public.agents (id, name, schedule) values
  ('conseil_web', 'Prab', '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30","pause":{"start":"12:00","end":"13:00"}}'::jsonb),
  ('conseil_business', 'Enzo', '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30","pause":{"start":"12:00","end":"13:00"}}'::jsonb)
on conflict (id) do nothing;

create table public.advisor_notes (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('conseil_web', 'conseil_business')),
  business_id uuid references public.businesses (id) on delete cascade,
  verdict text not null check (verdict in ('bien', 'correct', 'a_surveiller')),
  content jsonb not null,
  created_at timestamptz not null default now()
);
create index on public.advisor_notes (agent, created_at desc);

alter table public.advisor_notes enable row level security;
create policy advisor_notes_admin_all on public.advisor_notes
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.advisor_notes from anon;

-- ===========================================================================
-- 20261025003600_prospect_timer.sql
-- ===========================================================================
-- Prochain e-mail à heure fixe (compte à rebours dans le panel), lien de la démo dans les e-mails,
-- et entreprises exclues par leur nom (« nom:editech »).
alter table public.prospect_settings add column if not exists next_send_at timestamptz;
alter table public.prospect_settings add column if not exists demo_url text check (demo_url is null or demo_url ~ '^https://');
update public.prospect_settings s set demo_url = 'https://demo.cantia.ch'
  from public.businesses b where b.id = s.business_id and b.slug = 'cantia' and s.demo_url is null;

-- Plus de « démonstration de 10 minutes » : on envoie vers la démo en ligne, le prospect s'inscrit seul.
update public.prospect_settings s
set pitch = regexp_replace(pitch, 'Objectif du message :.*$', 'Objectif du message : donner envie d''aller voir la démo en ligne (demo.cantia.ch), où l''on voit tout le logiciel, puis de s''inscrire seul à l''essai gratuit. Personne ne leur présente le logiciel : pas d''appel, pas de rendez-vous, sans pression.')
from public.businesses b where b.id = s.business_id and b.slug = 'cantia' and pitch ~ 'Objectif du message :';

-- Editech SA : ne jamais la contacter.
insert into public.prospect_suppressions (business_id, value, reason)
select b.id, 'nom:editech', 'Exclue à la demande' from public.businesses b where b.slug = 'cantia'
on conflict (business_id, value) do nothing;

-- Toutes les 20 secondes : n'appelle la fonction que si un e-mail est dû (aucun appel sinon).
create or replace function public.prospect_send_due()
returns void
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/prospect',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{"action":"send_next"}'::jsonb,
    timeout_milliseconds := 55000
  )
  where exists (select 1 from public.prospect_settings where enabled and next_send_at <= now());
$$;
revoke execute on function public.prospect_send_due() from public, anon, authenticated;
select cron.schedule('prospect-send', '20 seconds', $$ select public.prospect_send_due() $$);

-- ===========================================================================
-- 20261025003700_remove_advisors.sql
-- ===========================================================================
-- Prab et Enzo ne sont plus des agents (aucune IA) : simples collègues du bureau 3D, comme Florian.
delete from public.agents where id in ('conseil_web', 'conseil_business');
alter table public.agents drop constraint if exists agents_id_check;
alter table public.agents add constraint agents_id_check check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community'));
drop table if exists public.advisor_notes;

-- ===========================================================================
-- 20261025003800_inbox_messages.sql
-- ===========================================================================
-- Boîte de Noah : tous les e-mails reçus, pas seulement les réponses des prospects (par exemple ceux de Bastien).
create table public.inbox_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  message_id text,
  from_email text not null default '',
  from_name text,
  subject text not null default '',
  body text not null default '' check (length(body) <= 20000),
  received_at timestamptz not null default now()
);
create unique index inbox_messages_message_id on public.inbox_messages (business_id, message_id) where message_id is not null;
create index on public.inbox_messages (business_id, received_at desc);

alter table public.inbox_messages enable row level security;
create policy inbox_messages_admin_all on public.inbox_messages
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.inbox_messages from anon;

-- Dernière lecture de la boîte : quand l'écran de Noah est ouvert, le panel la relit toutes les 30 secondes.
alter table public.prospect_settings add column if not exists inbox_checked_at timestamptz;

-- ===========================================================================
-- 20261025003900_emma_hours.sql
-- ===========================================================================
-- Emma (community manager) : comme les autres, en semaine de 8 h à 17 h 30 avec la pause de midi.
-- Un post programmé en dehors de ces heures part à sa reprise.
update public.agents
set schedule = '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30","pause":{"start":"12:00","end":"13:00"}}'::jsonb
where id = 'community';

-- ===========================================================================
-- 20261025004000_agent_think.sql
-- ===========================================================================
-- Réflexion avant de répondre, réglable par agent depuis la page Équipe (coupée par défaut : elle est facturée).
alter table public.agents add column if not exists think boolean not null default false;

-- ===========================================================================
-- 20261025004100_fiduciaires.sql
-- ===========================================================================
-- Prospection des fiduciaires : un agent dédié à mi-temps (Chloé), qui les cherche, lit leur site,
-- leur écrit et les relance, 2 e-mails par jour au plus, avec le lien de Cantia Accounting.
-- Chaque entreprise, recherche et message porte un segment : « metier » (artisans) ou « fiduciaire ».

alter table public.agents drop constraint if exists agents_id_check;
alter table public.agents add constraint agents_id_check check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community', 'fiduciaire'));
insert into public.agents (id, name, schedule) values
  ('fiduciaire', 'Chloé', '{"days":[1,2,3,4,5],"start":"08:00","end":"12:00","pause":null}'::jsonb)
on conflict (id) do nothing;

alter table public.prospects add column if not exists segment text not null default 'metier' check (segment in ('metier', 'fiduciaire'));
alter table public.prospect_searches add column if not exists segment text not null default 'metier' check (segment in ('metier', 'fiduciaire'));
alter table public.prospect_messages add column if not exists segment text not null default 'metier' check (segment in ('metier', 'fiduciaire'));
create index if not exists prospects_segment_status_idx on public.prospects (business_id, segment, status);
create index if not exists prospect_messages_segment_idx on public.prospect_messages (business_id, segment, direction, status);

alter table public.prospect_settings add column if not exists fiduciary_daily_limit integer not null default 2 check (fiduciary_daily_limit between 0 and 10);
alter table public.prospect_settings add column if not exists fiduciary_url text default 'https://accounting.cantia.ch' check (fiduciary_url is null or fiduciary_url ~ '^https://');
alter table public.prospect_settings add column if not exists fiduciary_knowledge text not null default '';
alter table public.prospect_settings add column if not exists fiduciary_next_send_at timestamptz;

-- Ce que Chloé sait de Cantia Accounting (fiche rédigée par Bastien, modifiable dans la page Équipe).
update public.prospect_settings s set fiduciary_knowledge = $fiche$Cantia Accounting, côté fiduciaire.

Pour la fiduciaire, c'est gratuit. Une fiduciaire ne paie rien pour utiliser Cantia Accounting. Ce sont ses clients qui paient leur abonnement Cantia. Et si elle rejoint le programme partenaire, elle gagne de l'argent sur les clients qu'elle amène.

1. La fiduciaire crée son espace. Elle s'inscrit sur accounting.cantia.ch et crée son espace, au nom de son bureau. Elle invite ensuite ses collaborateurs par e-mail, avec le rôle Administrateur ou Membre. Chacun se connecte avec sa propre adresse, et chaque client peut être attribué à un collaborateur.

2. Elle ajoute ses clients (ses « mandats »), de deux façons qu'elle peut mélanger.
A. Elle invite un client par e-mail. Cantia vérifie automatiquement si l'adresse correspond déjà à une entreprise inscrite.
- Le client est déjà sur Cantia : il reçoit une demande dans son app (Paramètres › Fiduciaire), « [Fiduciaire] souhaite accéder à vos données comptables ». Il accepte ou refuse, et choisit ce qu'elle peut voir. Une fois qu'il a accepté, la fiduciaire voit directement ses factures, paiements, clients, documents et exports, sans échange de fichiers.
- Le client n'est pas encore sur Cantia : il reçoit un e-mail « [Fiduciaire] vous invite à utiliser Cantia », avec un bouton Créer mon compte Cantia. Il crée son compte, a son essai gratuit, et il est automatiquement relié à sa fiduciaire. Rien n'est partagé avant qu'il accepte.
B. Elle crée le client à la main (un « client externe »), pour ceux qui ne veulent pas de Cantia ou qui utilisent un autre logiciel : nom, forme juridique, numéro IDE, méthode TVA, salaires oui ou non, échéance de bouclement et de déclaration d'impôt, collaborateur responsable et son tarif horaire. Elle peut alors importer le plan comptable et les écritures, tenir la TVA, boucler l'année, suivre les échéances, les notes et le temps passé.
Elle a ainsi tous ses clients au même endroit, qu'ils soient sur Cantia ou non.

3. Le programme partenaire : c'est là que la fiduciaire gagne de l'argent.
- Dans son espace, elle active Cantia Partners en un clic.
- Chaque invitation qu'elle envoie à un client qui n'est pas encore sur Cantia contient alors automatiquement son code partenaire. Elle n'a rien à faire de plus.
- Si ce client s'abonne, la fiduciaire touche 25 % de commission sur ce qu'il paie pendant ses 12 premiers mois. C'est le taux de base ; un autre taux ou une autre durée peut se négocier avec une fiduciaire importante.
- Elle peut aussi partager son lien partenaire à n'importe qui (mail, site, newsletter).
Exemple : une fiduciaire qui amène 10 clients sur le plan Équipe (79.– par mois) touche environ CHF 2'370 la première année (10 × 79 × 12 × 25 %). Elle gagne aussi du temps, puisque ses clients ne lui envoient plus leurs pièces par e-mail.

4. Au quotidien, entre la fiduciaire et son client.
- Elle demande des pièces au client, qui les envoie directement depuis Cantia.
- Elle lui fait signer des documents en ligne.
- Elle lui propose des corrections d'écritures, qui n'entrent dans sa comptabilité que s'il les accepte.
- Le client garde la main : il voit qui a accès, nom par nom, avec l'historique, et peut changer les droits ou couper l'accès à tout moment.

Limites : 40 invitations par jour et par fiduciaire ; une invitation est valable 30 jours et peut être renvoyée ; jusqu'à 2 000 clients externes par fiduciaire.

En une phrase : « Cantia Accounting est gratuit pour votre fiduciaire : vous retrouvez tous vos clients au même endroit, ceux qui sont sur Cantia vous ouvrent leur comptabilité en un clic, les autres vous les gérez à la main. Et chaque client que vous amenez sur Cantia vous rapporte 25 % de ce qu'il paie pendant un an. »

Ce qu'on cherche avec les fiduciaires : qu'elles l'essaient gratuitement, nous disent ce dont elles ont besoin, et qu'on construise l'outil étroitement avec elles ; à terme, qu'elles fassent venir leurs clients sur Cantia.$fiche$
from public.businesses b where b.id = s.business_id and b.slug = 'cantia' and s.fiduciary_knowledge = '';

-- L'envoi à l'heure fixe vaut aussi pour les fiduciaires (compte à rebours séparé).
create or replace function public.prospect_send_due()
returns void
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/prospect',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{"action":"send_next"}'::jsonb,
    timeout_milliseconds := 55000
  )
  where exists (select 1 from public.prospect_settings where enabled and (next_send_at <= now() or fiduciary_next_send_at <= now()));
$$;
revoke execute on function public.prospect_send_due() from public, anon, authenticated;

-- ===========================================================================
-- 20261025004200_fiduciary_rate.sql
-- ===========================================================================
-- Programme partenaire des fiduciaires : 20 % de commission (et non 25 %). Exemple recalculé :
-- 10 clients sur le plan Équipe à 79.– par mois → 10 × 79 × 12 × 20 % = CHF 1'896 la première année.
update public.prospect_settings
set fiduciary_knowledge = replace(replace(replace(replace(fiduciary_knowledge,
  '25 % de commission', '20 % de commission'),
  'CHF 2''370 la première année (10 × 79 × 12 × 25 %)', 'CHF 1''896 la première année (10 × 79 × 12 × 20 %)'),
  'vous rapporte 25 % de ce qu''il paie', 'vous rapporte 20 % de ce qu''il paie'),
  '25 %', '20 %')
where fiduciary_knowledge like '%25 %%';

-- ===========================================================================
-- 20261025004300_standalone_tasks.sql
-- ===========================================================================
-- Tâches sans projet : une tâche appartient à un business, le projet devient facultatif.
-- Les tâches créées dans un projet reprennent le business du projet (déclencheur) : rien ne change pour elles.
alter table public.project_tasks add column business_id uuid references public.businesses (id) on delete cascade;
update public.project_tasks t set business_id = p.business_id from public.projects p where p.id = t.project_id;
alter table public.project_tasks alter column business_id set not null;
alter table public.project_tasks alter column project_id drop not null;
create index on public.project_tasks (business_id, status);

create or replace function public.project_tasks_business()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.project_id is not null then
    select p.business_id into new.business_id from public.projects p where p.id = new.project_id;
  end if;
  if new.business_id is null then
    raise exception 'Une tâche doit appartenir à un business.';
  end if;
  return new;
end;
$$;

create trigger project_tasks_business
  before insert or update of project_id, business_id on public.project_tasks
  for each row execute function public.project_tasks_business();

-- ===========================================================================
-- 20261025004400_pocket.sql
-- ===========================================================================
-- Pocket : enregistrements récupérés (API toutes les 15 minutes + webhook), classés par l'horaire ou par l'IA,
-- mis en forme selon une recette, puis rangés dans Notion. Les clés (Pocket, Notion, Mistral, secret du webhook)
-- sont dans Vault et ne sont lues que par l'Edge Function `pocket`.

create table if not exists public.pocket_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  pocket_key_ref uuid,
  webhook_secret_ref uuid,
  notion_key_ref uuid,
  mistral_key_ref uuid,
  -- Qui écrit les fiches : Claude (clé ANTHROPIC_API_KEY déjà utilisée par les agents) ou Mistral.
  ai_provider text not null default 'anthropic' check (ai_provider in ('anthropic', 'mistral')),
  ai_model text not null default 'claude-opus-5-5',
  -- Page Notion où arrive ce qui n'a pas de dossier (à classer).
  notion_inbox_page_id text,
  notion_inbox_url text,
  -- Jeton de l'adresse du webhook (pas un secret d'accès : la signature Pocket est vérifiée en plus).
  webhook_token text not null default encode(extensions.gen_random_bytes(18), 'hex'),
  last_polled_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
insert into public.pocket_settings (id) values (true) on conflict do nothing;

-- Un cours = un dossier Notion. L'horaire dit quel cours a lieu quand.
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  notion_page_id text,
  notion_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.schedule_slots (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  -- 1 = lundi … 7 = dimanche (heure de Zurich).
  weekday smallint not null check (weekday between 1 and 7),
  starts time not null,
  ends time not null,
  location text,
  created_at timestamptz not null default now(),
  check (ends > starts)
);
create index if not exists schedule_slots_weekday on public.schedule_slots (weekday, starts);

-- Dossier Notion de chaque business (réunions, idées liées à ce business).
alter table public.businesses add column if not exists notion_page_id text;
alter table public.businesses add column if not exists notion_url text;

-- Recettes : comment mettre en forme chaque type d'enregistrement. Modifiables depuis le panel.
create table if not exists public.pocket_recipes (
  kind text primary key check (kind in ('cours', 'reunion', 'idee', 'autre')),
  label text not null,
  instructions text not null,
  updated_at timestamptz not null default now()
);
insert into public.pocket_recipes (kind, label, instructions) values
  ('cours', 'Cours', 'Fiche de révision claire et complète. Commence par l''essentiel en 3 à 5 phrases. Puis les notions dans l''ordre du cours, avec des titres courts et des puces. Définis chaque terme important. Ajoute un schéma (mermaid) seulement s''il aide vraiment à comprendre (processus, étapes, hiérarchie). Termine par 5 questions de révision. Garde les exemples donnés par le prof. N''invente rien qui ne soit pas dans l''enregistrement.'),
  ('reunion', 'Réunion', 'Compte rendu de réunion. Résumé en 3 phrases, puis les décisions prises, puis les points discutés. Chaque chose à faire devient une tâche avec un verbe d''action, et une échéance si elle a été dite. Note qui doit faire quoi quand c''est dit. N''invente rien.'),
  ('idee', 'Idée', 'Note d''idée propre : l''idée en une phrase, pourquoi elle est intéressante, les points à creuser, et les prochaines étapes concrètes sous forme de tâches.'),
  ('autre', 'Autre', 'Résumé clair et structuré de l''enregistrement, avec les points importants et les éventuelles choses à faire.')
on conflict (kind) do nothing;

create table if not exists public.pocket_recordings (
  id uuid primary key default gen_random_uuid(),
  pocket_id text unique,
  source text not null default 'pocket' check (source in ('pocket', 'test')),
  title text,
  recorded_at timestamptz,
  duration_s integer,
  language text,
  transcript text,
  pocket_summary text,
  pocket_actions jsonb not null default '[]'::jsonb,
  kind text check (kind in ('cours', 'reunion', 'idee', 'autre')),
  course_id uuid references public.courses (id) on delete set null,
  business_id uuid references public.businesses (id) on delete set null,
  -- waiting : Pocket n'a pas fini (transcription ou résumé) ; queued : à traiter ; needs_review : l'IA hésite, à classer à la main.
  status text not null default 'queued' check (status in ('waiting', 'queued', 'processing', 'needs_review', 'done', 'error', 'ignored')),
  classified_by text check (classified_by in ('horaire', 'ia', 'toi')),
  confidence real,
  reason text,
  result jsonb,
  notion_page_id text,
  notion_url text,
  tasks_created integer not null default 0,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists pocket_recordings_status on public.pocket_recordings (status, created_at);
create index if not exists pocket_recordings_recorded on public.pocket_recordings (recorded_at desc);

do $$
declare
  t text;
begin
  foreach t in array array['pocket_settings', 'courses', 'schedule_slots', 'pocket_recipes', 'pocket_recordings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Toutes les 15 minutes : nouveaux enregistrements chez Pocket, puis traitement de la file.
select cron.unschedule('pocket') where exists (select 1 from cron.job where jobname = 'pocket');
select cron.schedule('pocket', '*/15 * * * *', $$ select public.call_edge_function('pocket') $$);

-- ===========================================================================
-- 20261025004500_pocket_courses_parent.sql
-- ===========================================================================
-- Pocket : la page Notion qui contient les dossiers de cours (ex. « Semestre 5 ») ; chaque nouveau cours y reçoit
-- son dossier automatiquement. Sonnet 5.5 devient le modèle par défaut (soigné, deux fois moins cher qu'Opus).
alter table public.pocket_settings add column if not exists notion_courses_page_id text;
alter table public.pocket_settings add column if not exists notion_courses_url text;
alter table public.pocket_settings alter column ai_model set default 'claude-sonnet-5-5';
update public.pocket_settings set ai_model = 'claude-sonnet-5-5' where ai_model = 'claude-opus-5-5';

-- ===========================================================================
-- 20261025004600_pocket_notion_by_app.sql
-- ===========================================================================
-- Pocket : retenir quelles pages Notion l'app a créées elle-même (semestre, pages de cours). Seules celles-là peuvent
-- être mises à la corbeille de Notion quand tu changes de semestre ; les pages que tu avais déjà ne sont jamais touchées.
alter table public.courses add column if not exists notion_by_app boolean not null default false;
alter table public.pocket_settings add column if not exists notion_courses_by_app boolean not null default false;

-- ===========================================================================
-- 20261025004700_pocket_branches_summary.sql
-- ===========================================================================
-- Pocket : la sous-page « Branches » du semestre (où vont les pages de cours) et la page « Résumé du cours »
-- de chaque cours, réécrite après chaque séance enregistrée.
alter table public.pocket_settings add column if not exists notion_branches_page_id text;
alter table public.courses add column if not exists notion_summary_page_id text;

-- ===========================================================================
-- 20261025004800_school.sql
-- ===========================================================================
-- École : documents de cours (Cyberlearn ou déposés), préparations d'examen, connexion Cyberlearn (jeton dans Vault).
alter table public.pocket_settings add column if not exists cyberlearn_token_ref uuid;
alter table public.pocket_settings add column if not exists cyberlearn_user_id integer;
alter table public.pocket_settings add column if not exists cyberlearn_synced_at timestamptz;
alter table public.pocket_settings add column if not exists cyberlearn_error text;

-- Les cours Cyberlearn où Bastien est inscrit, pour les relier aux cours de l'horaire.
create table if not exists public.cyberlearn_courses (
  id integer primary key,
  name text not null,
  short_name text,
  course_id uuid references public.courses (id) on delete set null,
  ignored boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.course_documents (
  id uuid primary key default gen_random_uuid(),
  course_id uuid references public.courses (id) on delete cascade,
  cyberlearn_course_id integer,
  source text not null check (source in ('cyberlearn', 'depot')),
  external_id text unique,
  section text,
  filename text not null check (length(filename) between 1 and 300),
  mimetype text,
  size bigint not null default 0,
  file_url text,
  storage_path text unique,
  text text,
  pages integer,
  status text not null default 'pending' check (status in ('pending', 'ready', 'error', 'skipped')),
  error text,
  modified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists course_documents_course on public.course_documents (course_id);
create index if not exists course_documents_status on public.course_documents (status);

create table if not exists public.exam_preps (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  kind text not null check (kind in ('resume', 'formulaire', 'questions')),
  focus text,
  status text not null default 'queued' check (status in ('queued', 'processing', 'done', 'error')),
  notion_url text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists exam_preps_course on public.exam_preps (course_id);

do $$
declare t text;
begin
  foreach t in array array['cyberlearn_courses', 'course_documents', 'exam_preps'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
  end loop;
end $$;

insert into storage.buckets (id, name, public, file_size_limit)
values ('course-docs', 'course-docs', false, 104857600)
on conflict (id) do nothing;

drop policy if exists course_docs_storage_select on storage.objects;
drop policy if exists course_docs_storage_insert on storage.objects;
drop policy if exists course_docs_storage_delete on storage.objects;
create policy course_docs_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'course-docs' and (select public.is_admin()));
create policy course_docs_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'course-docs' and (select public.is_admin()));
create policy course_docs_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'course-docs' and (select public.is_admin()));

-- ===========================================================================
-- 20261025004900_exam_docs.sql
-- ===========================================================================
-- École : une préparation d'examen peut porter sur des PDF choisis (sinon : tous les supports de la branche).
alter table public.exam_preps add column if not exists doc_ids uuid[];
-- Dernier coup d'œil aux fichiers d'un cours Cyberlearn (fait au milieu de chaque cours de l'horaire).
alter table public.cyberlearn_courses add column if not exists scanned_at timestamptz;
-- Étagère commune hors branches : « normes » (SIA…), consultée pour toutes les fiches et préparations d'examen.
alter table public.course_documents add column if not exists shelf text check (shelf in ('normes'));

-- ===========================================================================
-- 20261025005000_school_breaks.sql
-- ===========================================================================
-- École : périodes sans cours (vacances, fin de semestre). Pendant ces jours, l'horaire ne déclenche rien :
-- pas de classement « cours » d'après l'horaire, pas de scan Cyberlearn au milieu des cours, pas de relevé Pocket après les cours.
-- Une fin vide veut dire « jusqu'à nouvel ordre » (ex. fin du semestre, en attendant le nouvel horaire).
create table if not exists public.school_breaks (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(label) between 1 and 80),
  starts date not null,
  ends date,
  created_at timestamptz not null default now(),
  check (ends is null or ends >= starts)
);
alter table public.school_breaks enable row level security;
drop policy if exists school_breaks_admin_all on public.school_breaks;
create policy school_breaks_admin_all on public.school_breaks for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ===========================================================================
-- 20261025005100_pocket_topics.sql
-- ===========================================================================
-- Pocket : le sujet d'un enregistrement qui n'est pas un cours (« Prospection », « Finances perso »…).
-- Ces fiches restent dans l'app (plus de page Notion), rangées par business et par sujet.
alter table public.pocket_recordings add column if not exists topic text check (topic is null or char_length(topic) <= 40);
create index if not exists pocket_recordings_topic_idx on public.pocket_recordings (topic) where topic is not null;
create index if not exists pocket_recordings_business_idx on public.pocket_recordings (business_id, created_at desc) where business_id is not null;

-- ===========================================================================
-- 20261025005200_productivity.sql
-- ===========================================================================
-- Productivité : révisions (examens, cartes), priorités de la semaine, notification du matin, notes rapides.

-- Les examens de la session : un par cours en général (date, et une précision facultative : « écrit », « oral »…).
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  day date not null,
  label text check (label is null or char_length(label) <= 80),
  created_at timestamptz not null default now()
);
create index if not exists exams_day on public.exams (day);

-- Cartes de révision (boîtes de Leitner : 0 = à revoir sans cesse … 5 = sue). `due` : le jour où elle revient.
create table if not exists public.review_cards (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  front text not null check (char_length(front) between 1 and 600),
  back text not null check (char_length(back) between 1 and 2000),
  -- terme : une définition d'une fiche ; question : question d'examen avec sa réponse (écrite par l'IA d'après les fiches).
  source text not null default 'terme' check (source in ('terme', 'question')),
  recording_id uuid references public.pocket_recordings (id) on delete set null,
  box smallint not null default 0 check (box between 0 and 5),
  due date not null default current_date,
  seen integer not null default 0,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (course_id, front)
);
create index if not exists review_cards_due on public.review_cards (due, course_id);

-- Une réponse à une carte (su / pas su) : le décompte du jour et des semaines.
create table if not exists public.review_events (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.review_cards (id) on delete cascade,
  known boolean not null,
  at timestamptz not null default now()
);
create index if not exists review_events_at on public.review_events (at desc);

-- Les priorités d'une semaine (lundi de la semaine), validées dans le bilan du dimanche.
create table if not exists public.week_priorities (
  id uuid primary key default gen_random_uuid(),
  week date not null check (extract(isodow from week) = 1),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  business_id uuid references public.businesses (id) on delete set null,
  done boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists week_priorities_week on public.week_priorities (week, position);

-- Réglages : l'heure de la notification du matin (heure de Zurich), et si elle part.
create table if not exists public.productivity_settings (
  id boolean primary key default true check (id),
  morning_enabled boolean not null default true,
  morning_hour smallint not null default 7 check (morning_hour between 5 and 11),
  weekly_enabled boolean not null default true,
  morning_sent_on date,
  weekly_sent_on date,
  updated_at timestamptz not null default now()
);
insert into public.productivity_settings (id) values (true) on conflict do nothing;

do $$
declare t text;
begin
  foreach t in array array['exams', 'review_cards', 'review_events', 'week_priorities', 'productivity_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t || '_admin_all', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Notes rapides (« Noter ») : elles passent par le même circuit que le Pocket (rangées par business et sujet).
alter table public.pocket_recordings drop constraint if exists pocket_recordings_source_check;
alter table public.pocket_recordings add constraint pocket_recordings_source_check check (source in ('pocket', 'test', 'note'));

-- Chaque heure : la fonction push regarde s'il est l'heure du matin (ou dimanche soir) à Zurich.
select cron.schedule('push-tick', '1 * * * *', $$ select public.call_edge_function('push?action=tick') $$);

-- ===========================================================================
-- Configuration du projet
-- ===========================================================================

-- Historique des migrations, pour que `supabase db push` les considère comme appliquées.
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations (version, name) values
  ('20261025000000', 'socle'),
  ('20261025000100', 'panel'),
  ('20261025000200', 'cron'),
  ('20261025000300', 'system_status'),
  ('20261025000400', 'data_module'),
  ('20261025000500', 'google_connectors'),
  ('20261025000600', 'keywords'),
  ('20261025000700', 'hardening'),
  ('20261025000800', 'more_networks'),
  ('20261025000900', 'finances'),
  ('20261025001000', 'ai'),
  ('20261025001100', 'ai_memory'),
  ('20261025001200', 'push'),
  ('20261025001300', 'projects'),
  ('20261025001400', 'time'),
  ('20261025001500', 'instagram_login'),
  ('20261025001600', 'orphan_targets'),
  ('20261025001700', 'video'),
  ('20261025001800', 'milestones'),
  ('20261025001900', 'veille'),
  ('20261025002000', 'veille_filter'),
  ('20261025002100', 'whop'),
  ('20261025002200', 'fx_rates'),
  ('20261025002300', 'revenue_model'),
  ('20261025002400', 'app_connector'),
  ('20261025002500', 'cloudflare'),
  ('20261025002600', 'keyword_progress'),
  ('20261025002700', 'music_options_avatars'),
  ('20261025002800', 'prospection'),
  ('20261025002900', 'prospection_free'),
  ('20261025003000', 'agents'),
  ('20261025003100', 'signature_html'),
  ('20261025003200', 'agent_names'),
  ('20261025003300', 'agent_schedules'),
  ('20261025003400', 'agent_lunch_break'),
  ('20261025003500', 'advisors'),
  ('20261025003600', 'prospect_timer'),
  ('20261025003700', 'remove_advisors'),
  ('20261025003800', 'inbox_messages'),
  ('20261025003900', 'emma_hours'),
  ('20261025004000', 'agent_think'),
  ('20261025004100', 'fiduciaires'),
  ('20261025004200', 'fiduciary_rate'),
  ('20261025004300', 'standalone_tasks'),
  ('20261025004400', 'pocket'),
  ('20261025004500', 'pocket_courses_parent'),
  ('20261025004600', 'pocket_notion_by_app'),
  ('20261025004700', 'pocket_branches_summary'),
  ('20261025004800', 'school'),
  ('20261025004900', 'exam_docs'),
  ('20261025005000', 'school_breaks'),
  ('20261025005100', 'pocket_topics'),
  ('20261025005200', 'productivity')
on conflict do nothing;

-- Adresse du projet, lue par pg_cron pour appeler les Edge Functions (pas un secret).
select vault.create_secret('https://cocfslavrraexyavnzmg.supabase.co', 'project_url')
where not exists (select 1 from vault.secrets where name = 'project_url');

-- Accès admin pour bastienryser20004@gmail.com : tout de suite si l'utilisateur existe déjà,
-- sinon dès sa création (Authentication > Users > Add user).
create or replace function public.grant_owner_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if lower(new.email) = 'bastienryser20004@gmail.com' then
    insert into public.admins (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public.grant_owner_admin() from public, anon, authenticated;

drop trigger if exists grant_owner_admin on auth.users;
create trigger grant_owner_admin
  after insert on auth.users
  for each row execute function public.grant_owner_admin();

insert into public.admins (user_id)
select id from auth.users where lower(email) = 'bastienryser20004@gmail.com'
on conflict do nothing;
