-- Pocket : la page Notion qui contient les dossiers de cours (ex. « Semestre 5 ») ; chaque nouveau cours y reçoit
-- son dossier automatiquement. Sonnet 5.5 devient le modèle par défaut (soigné, deux fois moins cher qu'Opus).
alter table public.pocket_settings add column if not exists notion_courses_page_id text;
alter table public.pocket_settings add column if not exists notion_courses_url text;
alter table public.pocket_settings alter column ai_model set default 'claude-sonnet-5-5';
update public.pocket_settings set ai_model = 'claude-sonnet-5-5' where ai_model = 'claude-opus-5-5';
