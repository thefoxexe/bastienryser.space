-- Prospection : compteur mensuel Google Maps (plafond pour rester dans la part gratuite), une seule relance par défaut,
-- démarrage doux (15 e-mails par jour), et réglages de Cantia pré-remplis.

alter table public.prospect_settings add column if not exists places_month text;
alter table public.prospect_settings add column if not exists places_calls integer not null default 0;
alter table public.prospect_settings alter column followup_days set default '{4}';
alter table public.prospect_settings alter column daily_limit set default 15;

insert into public.prospect_settings (business_id, pitch, signature, followup_days, daily_limit)
select id,
  'Cantia (cantia.ch) est un logiciel suisse de gestion pour les artisans et les PME du bâtiment : devis, factures QR, planning, rapports de chantier, heures, salaires, TVA et rentabilité réunis au même endroit. Il fonctionne dans le navigateur, sur ordinateur comme sur téléphone, sans rien installer. Formules dès CHF 39.– par mois, sans engagement, avec 14 jours d''essai gratuit. Les entreprises qui démarrent ont 3 mois offerts (cantia.ch/nouvelle-entreprise). Objectif du message : proposer une démonstration de 10 minutes ou l''essai gratuit, sans pression.',
  E'Bastien Ryser\nCantia · cantia.ch',
  '{4}',
  15
from public.businesses
where slug = 'cantia'
on conflict (business_id) do nothing;
