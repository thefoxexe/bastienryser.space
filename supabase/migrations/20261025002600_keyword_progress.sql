-- Progression du classement : par semaine (fenêtres de 7 jours finissant au dernier jour livré par Google),
-- nombre de mots-clés dans chaque tranche de position (position moyenne de la semaine, pondérée par les impressions).
create or replace function public.keyword_progress(p_business_id uuid, p_weeks integer default 70)
returns table (
  week_end date,
  top3 integer,
  top10 integer,
  top20 integer,
  top50 integer,
  beyond integer,
  clicks bigint,
  impressions bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with last_day as (
    select max(day) as d from public.search_queries_daily where business_id = p_business_id
  ),
  first_day as (
    select min(day) as d from public.search_queries_daily where business_id = p_business_id
  ),
  weekly as (
    select ld.d - ((ld.d - s.day) / 7) * 7 as week_end,
      s.query,
      sum(s.clicks) as clicks,
      sum(s.impressions) as impressions,
      sum(s.position * s.impressions) / nullif(sum(s.impressions), 0) as position
    from public.search_queries_daily s, last_day ld, first_day fd
    -- Seulement des semaines complètes : la plus ancienne ne doit pas commencer avant le premier jour connu.
    where s.business_id = p_business_id and s.day > ld.d - 7 * p_weeks and s.day <= ld.d
      and ld.d - ((ld.d - s.day) / 7) * 7 - 6 >= fd.d
    group by 1, 2
  )
  select w.week_end,
    (count(*) filter (where w.position <= 3.5))::integer,
    (count(*) filter (where w.position > 3.5 and w.position <= 10.5))::integer,
    (count(*) filter (where w.position > 10.5 and w.position <= 20.5))::integer,
    (count(*) filter (where w.position > 20.5 and w.position <= 50.5))::integer,
    (count(*) filter (where w.position > 50.5))::integer,
    sum(w.clicks)::bigint,
    sum(w.impressions)::bigint
  from weekly w
  where w.position is not null
  group by w.week_end
  order by w.week_end;
$$;

revoke execute on function public.keyword_progress(uuid, integer) from public, anon;
grant execute on function public.keyword_progress(uuid, integer) to authenticated;
