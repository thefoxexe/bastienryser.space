-- École : une préparation d'examen peut porter sur des PDF choisis (sinon : tous les supports de la branche).
alter table public.exam_preps add column if not exists doc_ids uuid[];
-- Dernier coup d'œil aux fichiers d'un cours Cyberlearn (fait au milieu de chaque cours de l'horaire).
alter table public.cyberlearn_courses add column if not exists scanned_at timestamptz;
-- Étagère commune hors branches : « normes » (SIA…), consultée pour toutes les fiches et préparations d'examen.
alter table public.course_documents add column if not exists shelf text check (shelf in ('normes'));
