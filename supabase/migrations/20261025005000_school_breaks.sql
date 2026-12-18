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
