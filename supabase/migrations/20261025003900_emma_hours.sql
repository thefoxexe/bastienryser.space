-- Emma (community manager) : comme les autres, en semaine de 8 h à 17 h 30 avec la pause de midi.
-- Un post programmé en dehors de ces heures part à sa reprise.
update public.agents
set schedule = '{"days":[1,2,3,4,5],"start":"08:00","end":"17:30","pause":{"start":"12:00","end":"13:00"}}'::jsonb
where id = 'community';
