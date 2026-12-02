-- Pause de midi pour tous les agents : aucune activité entre 12 h et 13 h (heure de Zurich).
alter table public.agents alter column schedule set default '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30","pause":{"start":"12:00","end":"13:00"}}'::jsonb;
update public.agents set schedule = schedule || '{"pause":{"start":"12:00","end":"13:00"}}'::jsonb;
