-- Prospection des fiduciaires : un agent dédié à mi-temps (Chloé), qui les cherche, lit leur site,
-- leur écrit et les relance, 2 e-mails par jour au plus, avec le lien de Cantia Accounting.
-- Chaque entreprise, recherche et message porte un segment : « metier » (artisans) ou « fiduciaire ».

alter table public.agents drop constraint if exists agents_id_check;
alter table public.agents add constraint agents_id_check check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community', 'fiduciaire'));
insert into public.agents (id, name, schedule) values
  ('fiduciaire', 'Chloé', '{"days":[1,2,3,4,5],"start":"08:00","end":"12:00","pause":null}'::jsonb)
on conflict (id) do nothing;

alter table public.prospects add column if not exists segment text not null default 'metier' check (segment in ('metier', 'fiduciaire'));
alter table public.prospect_searches add column if not exists segment text not null default 'metier' check (segment in ('metier', 'fiduciaire'));
alter table public.prospect_messages add column if not exists segment text not null default 'metier' check (segment in ('metier', 'fiduciaire'));
create index if not exists prospects_segment_status_idx on public.prospects (business_id, segment, status);
create index if not exists prospect_messages_segment_idx on public.prospect_messages (business_id, segment, direction, status);

alter table public.prospect_settings add column if not exists fiduciary_daily_limit integer not null default 2 check (fiduciary_daily_limit between 0 and 10);
alter table public.prospect_settings add column if not exists fiduciary_url text default 'https://accounting.cantia.ch' check (fiduciary_url is null or fiduciary_url ~ '^https://');
alter table public.prospect_settings add column if not exists fiduciary_knowledge text not null default '';
alter table public.prospect_settings add column if not exists fiduciary_next_send_at timestamptz;

-- Ce que Chloé sait de Cantia Accounting (fiche rédigée par Bastien, modifiable dans la page Équipe).
update public.prospect_settings s set fiduciary_knowledge = $fiche$Cantia Accounting, côté fiduciaire.

Pour la fiduciaire, c'est gratuit. Une fiduciaire ne paie rien pour utiliser Cantia Accounting. Ce sont ses clients qui paient leur abonnement Cantia. Et si elle rejoint le programme partenaire, elle gagne de l'argent sur les clients qu'elle amène.

1. La fiduciaire crée son espace. Elle s'inscrit sur accounting.cantia.ch et crée son espace, au nom de son bureau. Elle invite ensuite ses collaborateurs par e-mail, avec le rôle Administrateur ou Membre. Chacun se connecte avec sa propre adresse, et chaque client peut être attribué à un collaborateur.

2. Elle ajoute ses clients (ses « mandats »), de deux façons qu'elle peut mélanger.
A. Elle invite un client par e-mail. Cantia vérifie automatiquement si l'adresse correspond déjà à une entreprise inscrite.
- Le client est déjà sur Cantia : il reçoit une demande dans son app (Paramètres › Fiduciaire), « [Fiduciaire] souhaite accéder à vos données comptables ». Il accepte ou refuse, et choisit ce qu'elle peut voir. Une fois qu'il a accepté, la fiduciaire voit directement ses factures, paiements, clients, documents et exports, sans échange de fichiers.
- Le client n'est pas encore sur Cantia : il reçoit un e-mail « [Fiduciaire] vous invite à utiliser Cantia », avec un bouton Créer mon compte Cantia. Il crée son compte, a son essai gratuit, et il est automatiquement relié à sa fiduciaire. Rien n'est partagé avant qu'il accepte.
B. Elle crée le client à la main (un « client externe »), pour ceux qui ne veulent pas de Cantia ou qui utilisent un autre logiciel : nom, forme juridique, numéro IDE, méthode TVA, salaires oui ou non, échéance de bouclement et de déclaration d'impôt, collaborateur responsable et son tarif horaire. Elle peut alors importer le plan comptable et les écritures, tenir la TVA, boucler l'année, suivre les échéances, les notes et le temps passé.
Elle a ainsi tous ses clients au même endroit, qu'ils soient sur Cantia ou non.

3. Le programme partenaire : c'est là que la fiduciaire gagne de l'argent.
- Dans son espace, elle active Cantia Partners en un clic.
- Chaque invitation qu'elle envoie à un client qui n'est pas encore sur Cantia contient alors automatiquement son code partenaire. Elle n'a rien à faire de plus.
- Si ce client s'abonne, la fiduciaire touche 25 % de commission sur ce qu'il paie pendant ses 12 premiers mois. C'est le taux de base ; un autre taux ou une autre durée peut se négocier avec une fiduciaire importante.
- Elle peut aussi partager son lien partenaire à n'importe qui (mail, site, newsletter).
Exemple : une fiduciaire qui amène 10 clients sur le plan Équipe (79.– par mois) touche environ CHF 2'370 la première année (10 × 79 × 12 × 25 %). Elle gagne aussi du temps, puisque ses clients ne lui envoient plus leurs pièces par e-mail.

4. Au quotidien, entre la fiduciaire et son client.
- Elle demande des pièces au client, qui les envoie directement depuis Cantia.
- Elle lui fait signer des documents en ligne.
- Elle lui propose des corrections d'écritures, qui n'entrent dans sa comptabilité que s'il les accepte.
- Le client garde la main : il voit qui a accès, nom par nom, avec l'historique, et peut changer les droits ou couper l'accès à tout moment.

Limites : 40 invitations par jour et par fiduciaire ; une invitation est valable 30 jours et peut être renvoyée ; jusqu'à 2 000 clients externes par fiduciaire.

En une phrase : « Cantia Accounting est gratuit pour votre fiduciaire : vous retrouvez tous vos clients au même endroit, ceux qui sont sur Cantia vous ouvrent leur comptabilité en un clic, les autres vous les gérez à la main. Et chaque client que vous amenez sur Cantia vous rapporte 25 % de ce qu'il paie pendant un an. »

Ce qu'on cherche avec les fiduciaires : qu'elles l'essaient gratuitement, nous disent ce dont elles ont besoin, et qu'on construise l'outil étroitement avec elles ; à terme, qu'elles fassent venir leurs clients sur Cantia.$fiche$
from public.businesses b where b.id = s.business_id and b.slug = 'cantia' and s.fiduciary_knowledge = '';

-- L'envoi à l'heure fixe vaut aussi pour les fiduciaires (compte à rebours séparé).
create or replace function public.prospect_send_due()
returns void
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/prospect',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{"action":"send_next"}'::jsonb,
    timeout_milliseconds := 55000
  )
  where exists (select 1 from public.prospect_settings where enabled and (next_send_at <= now() or fiduciary_next_send_at <= now()));
$$;
revoke execute on function public.prospect_send_due() from public, anon, authenticated;
