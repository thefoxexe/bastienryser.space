-- Prab et Enzo ne sont plus des agents (aucune IA) : simples collègues du bureau 3D, comme Florian.
delete from public.agents where id in ('conseil_web', 'conseil_business');
alter table public.agents drop constraint if exists agents_id_check;
alter table public.agents add constraint agents_id_check check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community'));
drop table if exists public.advisor_notes;
