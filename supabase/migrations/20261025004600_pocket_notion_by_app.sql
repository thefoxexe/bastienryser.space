-- Pocket : retenir quelles pages Notion l'app a créées elle-même (semestre, pages de cours). Seules celles-là peuvent
-- être mises à la corbeille de Notion quand tu changes de semestre ; les pages que tu avais déjà ne sont jamais touchées.
alter table public.courses add column if not exists notion_by_app boolean not null default false;
alter table public.pocket_settings add column if not exists notion_courses_by_app boolean not null default false;
