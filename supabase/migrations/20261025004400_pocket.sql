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
