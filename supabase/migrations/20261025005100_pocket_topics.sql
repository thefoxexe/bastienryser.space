-- Pocket : le sujet d'un enregistrement qui n'est pas un cours (« Prospection », « Finances perso »…).
-- Ces fiches restent dans l'app (plus de page Notion), rangées par business et par sujet.
alter table public.pocket_recordings add column if not exists topic text check (topic is null or char_length(topic) <= 40);
create index if not exists pocket_recordings_topic_idx on public.pocket_recordings (topic) where topic is not null;
create index if not exists pocket_recordings_business_idx on public.pocket_recordings (business_id, created_at desc) where business_id is not null;
