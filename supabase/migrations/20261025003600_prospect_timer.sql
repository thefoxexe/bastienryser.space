-- Prochain e-mail à heure fixe (compte à rebours dans le panel), lien de la démo dans les e-mails,
-- et entreprises exclues par leur nom (« nom:editech »).
alter table public.prospect_settings add column if not exists next_send_at timestamptz;
alter table public.prospect_settings add column if not exists demo_url text check (demo_url is null or demo_url ~ '^https://');
update public.prospect_settings s set demo_url = 'https://demo.cantia.ch'
  from public.businesses b where b.id = s.business_id and b.slug = 'cantia' and s.demo_url is null;

-- Plus de « démonstration de 10 minutes » : on envoie vers la démo en ligne, le prospect s'inscrit seul.
update public.prospect_settings s
set pitch = regexp_replace(pitch, 'Objectif du message :.*$', 'Objectif du message : donner envie d''aller voir la démo en ligne (demo.cantia.ch), où l''on voit tout le logiciel, puis de s''inscrire seul à l''essai gratuit. Personne ne leur présente le logiciel : pas d''appel, pas de rendez-vous, sans pression.')
from public.businesses b where b.id = s.business_id and b.slug = 'cantia' and pitch ~ 'Objectif du message :';

-- Editech SA : ne jamais la contacter.
insert into public.prospect_suppressions (business_id, value, reason)
select b.id, 'nom:editech', 'Exclue à la demande' from public.businesses b where b.slug = 'cantia'
on conflict (business_id, value) do nothing;

-- Toutes les 20 secondes : n'appelle la fonction que si un e-mail est dû (aucun appel sinon).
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
  where exists (select 1 from public.prospect_settings where enabled and next_send_at <= now());
$$;
revoke execute on function public.prospect_send_due() from public, anon, authenticated;
select cron.schedule('prospect-send', '20 seconds', $$ select public.prospect_send_due() $$);
