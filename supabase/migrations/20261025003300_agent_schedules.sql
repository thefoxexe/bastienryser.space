-- Emploi du temps de chaque agent (heure de Zurich) : en dehors, il ne fait rien (aucune requête, aucun crédit d'IA).
-- days : 1 = lundi … 7 = dimanche. always : travaille à toute heure (publication des posts programmés).
alter table public.agents add column if not exists schedule jsonb not null default '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30"}'::jsonb;
update public.agents set schedule = '{"days":[1,2,3,4,5,6,7],"start":"08:00","end":"17:30"}'::jsonb where id in ('chercheur', 'analyste');
update public.agents set schedule = '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30"}'::jsonb where id in ('commercial', 'courrier');
update public.agents set schedule = '{"always":true,"days":[1,2,3,4,5,6,7],"start":"00:00","end":"23:59"}'::jsonb where id = 'community';
