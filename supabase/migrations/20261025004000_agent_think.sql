-- Réflexion avant de répondre, réglable par agent depuis la page Équipe (coupée par défaut : elle est facturée).
alter table public.agents add column if not exists think boolean not null default false;
