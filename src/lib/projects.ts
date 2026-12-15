import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { LedgerEntry } from "@/lib/finance";
import { minutesOf } from "@/lib/time";

export type ProjectStatus = "active" | "paused" | "done";
export type TaskStatus = "todo" | "doing" | "done";
export type TaskPriority = "low" | "normal" | "high";

export type Project = {
  id: string;
  business_id: string;
  name: string;
  client: string | null;
  url: string | null;
  description: string | null;
  status: ProjectStatus;
  due_date: string | null;
  /** Tarif horaire en CHF, facultatif : donne la valeur du temps pointé. */
  hourly_rate?: number | null;
  created_at: string;
};

export type ProjectTask = {
  id: string;
  /** Null : tâche libre du business, sans projet. */
  project_id: string | null;
  title: string;
  notes: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  position: number;
  done_at: string | null;
  created_at: string;
};

export type ProjectFile = { id: string; name: string; size: number; mime: string | null; created_at: string; url: string | null };

export type ProjectSummary = Project & {
  tasks: { total: number; done: number; late: number; next: { title: string; due_date: string | null } | null };
  money: { income: number; expenses: number };
  minutes: number;
};

export type TimeEntry = { id: string; task_id: string | null; started_at: string; ended_at: string | null; note: string | null; minutes: number };



// « * » : les colonnes ajoutées plus tard (tarif horaire) apparaissent dès que la migration est appliquée.
const PROJECT_COLUMNS = "*";
const TASK_COLUMNS = "id,project_id,title,notes,status,priority,due_date,position,done_at,created_at";

export const STATUS_LABEL: Record<ProjectStatus, string> = { active: "En cours", paused: "En pause", done: "Terminé" };
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: "À faire", doing: "En cours", done: "Fait" };
export const PRIORITY_LABEL: Record<TaskPriority, string> = { low: "Basse", normal: "Normale", high: "Haute" };

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(new Date());

/** Projets d'un business, avec l'avancement des tâches et les montants liés (CHF). */
export async function listProjects(businessId: string): Promise<ProjectSummary[]> {
  const supabase = await createClient();
  const { data: projects } = await supabase.from("projects").select(PROJECT_COLUMNS).eq("business_id", businessId).order("created_at", { ascending: false });
  const ids = (projects ?? []).map((p) => p.id);
  if (!ids.length) return [];
  const [{ data: tasks }, { data: entries }, { data: time }] = await Promise.all([
    supabase.from("project_tasks").select("project_id,title,status,due_date,position").in("project_id", ids).order("position"),
    supabase.from("ledger_entries").select("project_id,kind,amount").in("project_id", ids),
    supabase.from("project_time_entries").select("project_id,started_at,ended_at").in("project_id", ids),
  ]);
  const now = today();
  return (projects as Project[]).map((p) => {
    const own = (tasks ?? []).filter((t) => t.project_id === p.id);
    const open = own.filter((t) => t.status !== "done");
    const dated = open.filter((t) => t.due_date).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
    const next = dated[0] ?? open[0] ?? null;
    const money = (entries ?? []).filter((e) => e.project_id === p.id);
    return {
      ...p,
      tasks: {
        total: own.length,
        done: own.length - open.length,
        late: open.filter((t) => t.due_date && t.due_date < now).length,
        next: next ? { title: next.title, due_date: next.due_date } : null,
      },
      money: {
        income: money.filter((e) => e.kind === "income").reduce((a, e) => a + Number(e.amount), 0),
        expenses: money.filter((e) => e.kind === "expense").reduce((a, e) => a + Number(e.amount), 0),
      },
      minutes: (time ?? []).filter((t) => t.project_id === p.id).reduce((a, t) => a + minutesOf(t), 0),
    };
  });
}

export async function getProject(businessId: string, id: string) {
  const supabase = await createClient();
  const { data: project } = await supabase.from("projects").select(PROJECT_COLUMNS).eq("id", id).eq("business_id", businessId).maybeSingle();
  if (!project) return null;
  const [{ data: tasks }, { data: files }, { data: linked }, { data: unlinked }, { data: time }] = await Promise.all([
    supabase.from("project_tasks").select(TASK_COLUMNS).eq("project_id", id).order("position").order("created_at"),
    supabase.from("project_files").select("id,name,size,mime,created_at,storage_path").eq("project_id", id).order("created_at", { ascending: false }),
    supabase.from("ledger_entries").select("id,business_id,day,kind,amount,currency,label,category,reference").eq("project_id", id).order("day", { ascending: false }),
    supabase
      .from("ledger_entries")
      .select("id,business_id,day,kind,amount,currency,label,category,reference")
      .eq("business_id", businessId)
      .is("project_id", null)
      .order("day", { ascending: false })
      .limit(60),
    supabase.from("project_time_entries").select("id,task_id,started_at,ended_at,note").eq("project_id", id).order("started_at", { ascending: false }).limit(500),
  ]);
  const signed = files?.length
    ? (await supabase.storage.from("project-files").createSignedUrls(files.map((f) => f.storage_path), 3600, { download: true })).data ?? []
    : [];
  const num = (e: LedgerEntry) => ({ ...e, amount: Number(e.amount) });
  return {
    project: project as Project,
    tasks: (tasks ?? []) as ProjectTask[],
    files: (files ?? []).map((f, i): ProjectFile => ({ id: f.id, name: f.name, size: Number(f.size), mime: f.mime, created_at: f.created_at, url: signed[i]?.signedUrl ?? null })),
    entries: ((linked ?? []) as LedgerEntry[]).map(num),
    unlinked: ((unlinked ?? []) as LedgerEntry[]).map(num),
    time: (time ?? []).map((t): TimeEntry => ({ ...t, minutes: minutesOf(t) })),
  };
}

export type OpenTask = ProjectTask & { project: { id: string; name: string } | null; business: { slug: string; name: string } };

/**
 * Tâches à faire, tous projets en cours confondus (ou ceux d'un business) :
 * retards d'abord, puis par échéance, puis priorité haute, puis le reste.
 */
export async function listOpenTasks(options: { businessId?: string; limit?: number } = {}): Promise<OpenTask[]> {
  const supabase = await createClient();
  let q = supabase
    .from("project_tasks")
    .select(`${TASK_COLUMNS}, projects(id,name,status), businesses!inner(slug,name)`)
    .neq("status", "done")
    .limit(500);
  if (options.businessId) q = q.eq("business_id", options.businessId);
  const { data } = await q;
  type Row = ProjectTask & { projects: { id: string; name: string; status: ProjectStatus } | null; businesses: { slug: string; name: string } };
  const rank = { high: 0, normal: 1, low: 2 } as const;
  // Les tâches d'un projet terminé ne sont plus à faire ; les tâches libres le restent.
  const rows = ((data ?? []) as unknown as Row[])
    .filter((t) => !t.projects || t.projects.status !== "done")
    .sort(
      (a, b) =>
        (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
        Number(b.status === "doing") - Number(a.status === "doing") ||
        rank[a.priority] - rank[b.priority] ||
        a.position - b.position,
    );
  return rows.slice(0, options.limit ?? 500).map(({ projects, businesses, ...t }) => ({
    ...t,
    project: projects ? { id: projects.id, name: projects.name } : null,
    business: { slug: businesses.slug, name: businesses.name },
  }));
}

/** Tâches cochées récemment d'un business (pour pouvoir revenir en arrière). */
export async function listDoneTasks(businessId: string, limit = 15): Promise<OpenTask[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("project_tasks")
    .select(`${TASK_COLUMNS}, projects(id,name), businesses!inner(slug,name)`)
    .eq("business_id", businessId)
    .eq("status", "done")
    .order("done_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  type Row = ProjectTask & { projects: { id: string; name: string } | null; businesses: { slug: string; name: string } };
  return ((data ?? []) as unknown as Row[]).map(({ projects, businesses, ...t }) => ({ ...t, project: projects, business: businesses }));
}

/** Nombre de tâches en retard ou dues aujourd'hui (badge du menu). */
export async function countDueTasks(businessId?: string): Promise<number> {
  const supabase = await createClient();
  let q = supabase.from("project_tasks").select("id, projects(status)").neq("status", "done").lte("due_date", today()).limit(1000);
  if (businessId) q = q.eq("business_id", businessId);
  const { data } = await q;
  return ((data ?? []) as unknown as { projects: { status: string } | null }[]).filter((t) => !t.projects || t.projects.status !== "done").length;
}

/** Chrono en cours (tous projets), pour l'afficher partout dans le panel. */
export async function runningTimer() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("project_time_entries")
    .select("id,started_at,project_id,projects!inner(name,businesses!inner(slug))")
    .is("ended_at", null)
    .maybeSingle();
  if (!data) return null;
  const p = data.projects as unknown as { name: string; businesses: { slug: string } };
  return { id: data.id as string, started_at: data.started_at as string, project_id: data.project_id as string, project: p.name, slug: p.businesses.slug };
}
