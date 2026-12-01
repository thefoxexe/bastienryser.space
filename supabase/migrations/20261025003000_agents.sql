-- Équipe d'agents : interrupteur et journal par agent, fiche de connaissance du produit, rythme de recherche quotidien.

create table public.agents (
  id text primary key check (id in ('chercheur', 'analyste', 'commercial', 'courrier', 'community')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.agents (id) values ('chercheur'), ('analyste'), ('commercial'), ('courrier'), ('community') on conflict do nothing;

create table public.agent_logs (
  id bigint generated always as identity primary key,
  agent text not null,
  business_id uuid references public.businesses (id) on delete cascade,
  level text not null default 'info' check (level in ('info', 'warn', 'error')),
  message text not null check (length(message) <= 1000),
  created_at timestamptz not null default now()
);
create index on public.agent_logs (agent, created_at desc);
create index on public.agent_logs (created_at);

do $$
declare
  t text;
begin
  foreach t in array array['agents', 'agent_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',
      t || '_admin_all', t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Tout ce que l'entreprise propose (fonctionnalités, tarifs, offres) : lu par le commercial et le tri des réponses.
alter table public.prospect_settings add column if not exists knowledge text not null default '' check (length(knowledge) <= 15000);
-- Recherches Google du jour (réparties sur la journée, week-end compris).
alter table public.prospect_settings add column if not exists places_day text;
alter table public.prospect_settings add column if not exists places_day_calls integer not null default 0;

-- Lecture du site (gratuite) séparée de la rédaction (IA, seulement quand il faut de nouveaux e-mails).
alter table public.prospects add column if not exists site_text text;
alter table public.prospects drop constraint if exists prospects_status_check;
alter table public.prospects add constraint prospects_status_check check (status in (
  'new', 'qualified', 'no_email', 'not_relevant', 'to_review', 'approved', 'contacted', 'replied',
  'interested', 'not_interested', 'unsubscribed', 'bounced', 'skipped', 'customer', 'error'
));

update public.prospect_settings s
set knowledge = $kb$CANTIA — fiche de référence (source : cantia.ch, décembre 2026). Ne rien affirmer qui n'est pas ici.

QUI : Cantia est un logiciel suisse de gestion pour les entreprises qui travaillent par projets. Cible principale : artisans, entreprises générales et PME du bâtiment. Aussi : service et entretien (nettoyage, conciergerie, garages, déménagement), bureaux d'études (ingénieurs, architectes, géomètres), agences et événementiel. Conçu et hébergé en Suisse (données à Zurich). Site et interface en français, allemand et italien. Fonctionne dans le navigateur, sur ordinateur et téléphone, sans rien installer (app.cantia.ch).

LE FIL : Signer → Organiser → Collaborer → Facturer → Piloter. Tout ce qui se gérait entre un tableur, des papiers et WhatsApp tient dans un seul outil.

FONCTIONNALITÉS
- Devis : dictée vocale des lignes sur le chantier ou en voiture, transformées en positions chiffrées avec les prix du catalogue ; modèles réutilisables ; alerte si un prix diffère du catalogue ; signature du client en ligne, sans compte ; suivi des statuts.
- Facturation : facture QR suisse conforme générée automatiquement (IBAN, référence QRR/SCOR) ; devis accepté → facture en un clic ; factures d'acompte ; factures ouvertes suivies et relancées ; rapprochement des paiements par référence.
- Rapports de chantier : notes vocales et photos géolocalisées → rapport rédigé par l'IA, prêt à envoyer en PDF.
- Travaux supplémentaires : chaque extra devient un document numéroté, signé en ligne par le client, puis facturé automatiquement.
- Soumissions (bêta) : importer la soumission PDF de l'architecte (CAN ou non), mettre ses prix, renvoyer le PDF d'origine rempli.
- Métrés / post-calcul : quantités exécutées et coûts réels → bénéfice position par position.
- Planning d'équipe (membres × jours, lié aux chantiers) ; planning de chantier proposé par l'IA (phases SIA).
- RH et salaires : heures pointées par chantier sur le téléphone, frais, fiches de salaire brut → net (AVS/AC, LPP, LAA, impôt à la source), certificats de salaire.
- Rentabilité par chantier : devisé contre coût réel (matériel et main-d'œuvre depuis les heures), ticket photographié lu automatiquement, badge vert/orange/rouge.
- Trésorerie : projection à 90 jours (factures à encaisser, salaires, sous-traitants, charges récurrentes).
- Comptabilité et TVA : décompte TVA préparé à partir des factures.
- Assistant vocal IA dans toute l'application.
- Intégration Bexio (clients, articles, factures envoyées en brouillon, statuts de paiement synchronisés toutes les 15 minutes). Cantia fonctionne aussi sans Bexio.
- Import des clients et du catalogue depuis Excel ou CSV. Portail client sécurisé.

TARIFS (prix finaux, aucune TVA ajoutée, sans engagement ; facturation mensuelle, ou annuelle avec −20 %)
- Essentiel, CHF 39.–/mois : 3 membres, 5 Go ; devis, factures et rapports illimités ; factures QR et personnalisation ; comptabilité et TVA ; 40 modèles de devis ; assistant 150 usages/mois ; 1 soumission à l'essai.
- Équipe, CHF 79.–/mois : 10 membres, 15 Go ; tout Essentiel sans limite de modèles ; planning, heures et salaires ; rentabilité et trésorerie à 90 jours ; documents dans la langue du client ; planning de chantier par l'IA ; 3 soumissions/mois ; 600 usages.
- Entreprise, CHF 129.–/mois : 25 membres, 40 Go ; tout Équipe ; suivi d'ouverture et relances automatiques des devis ; soumissions illimitées ; 2 000 usages ; support prioritaire.
- Plus de 25 personnes ou besoin particulier : sur demande ; développements sur mesure possibles.

ESSAI : 14 jours sur chaque formule. Une carte est demandée à l'inscription (vérification anti-faux comptes par Stripe) ; rien n'est débité pendant l'essai ; résiliation en ligne en deux clics.

NOUVELLES ENTREPRISES : pour une entreprise créée il y a moins de 6 mois, 3 mois offerts au lieu de 14 jours, sur demande via cantia.ch/nouvelle-entreprise (code personnel envoyé par e-mail, valable 60 jours). Ne le proposer que si l'entreprise semble récente, et toujours avec cette condition.

CONTACT : info@cantia.ch · +41 78 450 14 57 · cantia.ch$kb$
from public.businesses b
where b.id = s.business_id and b.slug = 'cantia' and s.knowledge = '';
