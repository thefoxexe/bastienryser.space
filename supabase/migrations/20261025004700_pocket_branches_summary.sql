-- Pocket : la sous-page « Branches » du semestre (où vont les pages de cours) et la page « Résumé du cours »
-- de chaque cours, réécrite après chaque séance enregistrée.
alter table public.pocket_settings add column if not exists notion_branches_page_id text;
alter table public.courses add column if not exists notion_summary_page_id text;
