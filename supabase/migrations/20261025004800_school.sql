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
