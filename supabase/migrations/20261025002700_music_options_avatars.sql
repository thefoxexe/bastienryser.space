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
