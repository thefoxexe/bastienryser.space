-- Tâches sans projet : une tâche appartient à un business, le projet devient facultatif.
-- Les tâches créées dans un projet reprennent le business du projet (déclencheur) : rien ne change pour elles.
alter table public.project_tasks add column business_id uuid references public.businesses (id) on delete cascade;
update public.project_tasks t set business_id = p.business_id from public.projects p where p.id = t.project_id;
alter table public.project_tasks alter column business_id set not null;
alter table public.project_tasks alter column project_id drop not null;
create index on public.project_tasks (business_id, status);

create or replace function public.project_tasks_business()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.project_id is not null then
    select p.business_id into new.business_id from public.projects p where p.id = new.project_id;
  end if;
  if new.business_id is null then
    raise exception 'Une tâche doit appartenir à un business.';
  end if;
  return new;
end;
$$;

create trigger project_tasks_business
  before insert or update of project_id, business_id on public.project_tasks
  for each row execute function public.project_tasks_business();
