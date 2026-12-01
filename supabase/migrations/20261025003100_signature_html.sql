-- Signature HTML (copiée depuis un générateur de signature) : ajoutée à la version HTML des e-mails de prospection.
alter table public.prospect_settings add column if not exists signature_html text not null default '' check (length(signature_html) <= 20000);
