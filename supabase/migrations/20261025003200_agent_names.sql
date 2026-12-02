-- Prénom de chaque agent, modifiable depuis la page Équipe (la commerciale s'appelle Salma).
alter table public.agents add column if not exists name text check (name is null or length(btrim(name)) between 1 and 40);
update public.agents set name = 'Salma' where id = 'commercial' and name is null;
