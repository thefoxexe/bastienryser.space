-- Programme partenaire des fiduciaires : 20 % de commission (et non 25 %). Exemple recalculé :
-- 10 clients sur le plan Équipe à 79.– par mois → 10 × 79 × 12 × 20 % = CHF 1'896 la première année.
update public.prospect_settings
set fiduciary_knowledge = replace(replace(replace(replace(fiduciary_knowledge,
  '25 % de commission', '20 % de commission'),
  'CHF 2''370 la première année (10 × 79 × 12 × 25 %)', 'CHF 1''896 la première année (10 × 79 × 12 × 20 %)'),
  'vous rapporte 25 % de ce qu''il paie', 'vous rapporte 20 % de ce qu''il paie'),
  '25 %', '20 %')
where fiduciary_knowledge like '%25 %%';
