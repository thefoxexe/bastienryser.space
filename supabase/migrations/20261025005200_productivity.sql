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
