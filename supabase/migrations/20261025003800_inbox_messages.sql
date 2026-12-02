-- Boîte de Noah : tous les e-mails reçus, pas seulement les réponses des prospects (par exemple ceux de Bastien).
create table public.inbox_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  message_id text,
  from_email text not null default '',
  from_name text,
  subject text not null default '',
  body text not null default '' check (length(body) <= 20000),
  received_at timestamptz not null default now()
);
create unique index inbox_messages_message_id on public.inbox_messages (business_id, message_id) where message_id is not null;
create index on public.inbox_messages (business_id, received_at desc);

alter table public.inbox_messages enable row level security;
create policy inbox_messages_admin_all on public.inbox_messages
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.inbox_messages from anon;

-- Dernière lecture de la boîte : quand l'écran de Noah est ouvert, le panel la relit toutes les 30 secondes.
alter table public.prospect_settings add column if not exists inbox_checked_at timestamptz;
