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
