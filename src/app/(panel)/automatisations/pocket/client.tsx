"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, FileUp, Loader2, Play, Plus, RotateCw, Search, Trash2, X } from "lucide-react";
import { Button, FormError, FormSuccess, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { AI_MODELS, KIND_LABEL, WEEKDAYS, type PocketKind } from "@/lib/pocket-shared";
import {
  addBreak,
  addSlot,
  analyseNotion,
  classifyRecording,
  connectKey,
  createNotionFolder,
  deleteBreak,
  deleteCourse,
  deleteRecording,
  deleteSlot,
  ignoreRecording,
  importSlots,
  linkNotionPage,
  listSemesters,
  readScheduleFile,
  reprocess,
  runNow,
  saveAi,
  saveRecipe,
  syncCourseFolders,
  syncSchedule,
  searchNotion,
  simulate,
  unlinkNotionPage,
  type FormState,
  type NotionPage,
  type NotionChoice,
  type ReadSlot,
} from "./actions";

/** Destinations possibles d'un enregistrement ou d'une page Notion : « course:<id> », « business:<id> », « courses ». */
export type Target = { value: string; label: string };

// ---------------------------------------------------------------------------
// Petits boutons
// ---------------------------------------------------------------------------

function ActionButton({ run, children, variant = "secondary", title, confirm }: { run: () => Promise<FormState>; children: React.ReactNode; variant?: "secondary" | "ghost" | "danger" | "primary"; title?: string; confirm?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        size="sm"
        variant={variant}
        title={title}
        disabled={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => {
            setError(null);
            const res = await run().catch(() => ({ error: "Panel mis à jour : recharge la page." }) as FormState);
            if (res.error) setError(res.error);
            router.refresh();
          });
        }}
      >
        {pending ? <Loader2 className="animate-spin" /> : null}
        {children}
      </Button>
      <FormError message={error} />
    </span>
  );
}

export function RunNowButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>({});
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        disabled={pending || disabled}
        onClick={() =>
          start(async () => {
            setMsg(await runNow());
            setTimeout(() => router.refresh(), 20_000);
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <Play />} Lancer maintenant
      </Button>
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </div>
  );
}

export function RecordingActions({ id, status }: { id: string; status: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status === "error" || status === "done" ? (
        <ActionButton run={() => reprocess(id)} variant="ghost" title="Réécrire la fiche">
          <RotateCw /> {status === "error" ? "Réessayer" : "Refaire"}
        </ActionButton>
      ) : null}
      {status === "needs_review" ? (
        <ActionButton run={() => ignoreRecording(id)} variant="ghost">
          <X /> Ignorer
        </ActionButton>
      ) : null}
      <ActionButton run={() => deleteRecording(id)} variant="ghost" title="Supprimer de l'app (la page Notion reste)" confirm="Supprimer cet enregistrement de l'app ? La page Notion, elle, reste.">
        <Trash2 />
      </ActionButton>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Classement à la main
// ---------------------------------------------------------------------------

export function ClassifyForm({ id, kind, target, courses, businesses }: { id: string; kind: PocketKind | null; target: string; courses: Target[]; businesses: Target[] }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(async (p: FormState, f: FormData) => {
    const res = await classifyRecording(p, f);
    router.refresh();
    return res;
  }, {});
  const [k, setK] = useState<PocketKind>(kind ?? "cours");
  const options = k === "cours" ? courses : businesses;
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select name="kind" value={k} onChange={(e) => setK(e.target.value as PocketKind)} className="bg-surface sm:w-36">
          {(Object.keys(KIND_LABEL) as PocketKind[]).map((x) => (
            <option key={x} value={x}>
              {KIND_LABEL[x]}
            </option>
          ))}
        </Select>
        <Select name="target" defaultValue={target} key={k} className="min-w-0 flex-1 bg-surface">
          <option value="">{k === "cours" ? "Choisir le cours" : "Aucun business (la fiche reste dans l'app)"}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Check />} Ranger
        </Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Simulation (avant d'avoir le Pocket)
// ---------------------------------------------------------------------------

export function SimulateForm() {
  const router = useRouter();
  const [state, action, pending] = useActionState(async (p: FormState, f: FormData) => {
    const res = await simulate(p, f);
    if (res.ok) setTimeout(() => router.refresh(), 30_000);
    return res;
  }, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
        <Input name="title" placeholder="Titre (facultatif)" maxLength={200} />
        <Input name="recordedAt" type="datetime-local" title="Heure de l'enregistrement : sert à retrouver le cours dans l'horaire" />
      </div>
      <Textarea name="text" required rows={6} placeholder="Colle ici une retranscription (un cours, une réunion, une idée dictée…)" />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Play />} Traiter comme un enregistrement
        </Button>
        <span className="text-[12px] text-muted">Passe par le vrai circuit : horaire, IA, Notion. Coûte un appel d&apos;IA.</span>
      </div>
      <FormError message={state.error} />
      <FormSuccess message={state.message} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Horaire
// ---------------------------------------------------------------------------

export function SlotForm({ courses }: { courses: string[] }) {
  const [state, action, pending] = useActionState(addSlot, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_100px_100px_minmax(0,1fr)_auto]">
        <Input name="course" required list="pocket-courses" placeholder="Cours (ex. Route)" maxLength={80} />
        <datalist id="pocket-courses">
          {courses.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Select name="weekday" defaultValue="1">
          {WEEKDAYS.map((d, i) => (
            <option key={d} value={i + 1}>
              {d}
            </option>
          ))}
        </Select>
        <Input name="starts" type="time" required defaultValue="08:00" />
        <Input name="ends" type="time" required defaultValue="10:00" />
        <Input name="location" placeholder="Salle (facultatif)" maxLength={80} />
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
        </Button>
      </div>
      <FormError message={state.error} />
      <FormSuccess message={state.message} />
    </form>
  );
}

export function BreakForm() {
  const [state, action, pending] = useActionState(addBreak, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Input name="label" required placeholder="Nom (ex. Vacances de Noël)" maxLength={80} />
        <label className="flex flex-col gap-1">
          <span className="px-0.5 text-[12px] text-muted sm:hidden">Du</span>
          <Input name="starts" type="date" required aria-label="Premier jour sans cours" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="px-0.5 text-[12px] text-muted sm:hidden">Au (vide : jusqu&apos;à nouvel ordre)</span>
          <Input name="ends" type="date" aria-label="Dernier jour sans cours (vide : jusqu'à nouvel ordre)" />
        </label>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
        </Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}

export function DeleteBreakButton({ id }: { id: string }) {
  return (
    <ActionButton run={() => deleteBreak(id)} variant="ghost" title="Retirer cette période">
      <X />
    </ActionButton>
  );
}

export function DeleteSlotButton({ id }: { id: string }) {
  return (
    <ActionButton run={() => deleteSlot(id)} variant="ghost" title="Retirer ce créneau">
      <X />
    </ActionButton>
  );
}

export function DeleteCourseButton({ id, name }: { id: string; name: string }) {
  return (
    <ActionButton run={() => deleteCourse(id)} variant="ghost" title="Supprimer ce cours" confirm={`Supprimer « ${name} » et ses créneaux ? Les pages Notion restent.`}>
      <Trash2 />
    </ActionButton>
  );
}

export function ScheduleImport() {
  const router = useRouter();
  const [state, action, pending] = useActionState(readScheduleFile, {});
  const [slots, setSlots] = useState<ReadSlot[] | null>(null);
  const [replace, setReplace] = useState(true);
  const [saving, start] = useTransition();
  const [result, setResult] = useState<FormState>({});
  const shown = slots ?? state.slots ?? null;

  return (
    <div className="flex flex-col gap-3">
      <form
        action={(f) => {
          setSlots(null);
          setResult({});
          action(f);
        }}
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <Input name="file" type="file" required accept="image/png,image/jpeg,image/webp,application/pdf" className="min-w-0 flex-1 pt-1.5" />
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <FileUp />} Lire l&apos;horaire
        </Button>
      </form>
      <FormError message={state.error} />
      {pending ? <p className="text-[13px] text-muted">L&apos;IA lit ton horaire, ça prend jusqu&apos;à une minute…</p> : null}

      {shown && !result.ok ? (
        <div className="flex flex-col gap-3 rounded-[14px] bg-fill p-3">
          <p className="text-[13px] text-muted">Vérifie avant d&apos;enregistrer : tu peux corriger ou retirer chaque ligne.</p>
          <div className="flex flex-col gap-1.5">
            {shown.map((s, i) => {
              const set = (patch: Partial<ReadSlot>) => setSlots(shown.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_92px_92px_minmax(0,1fr)_auto]">
                  <Input value={s.course} onChange={(e) => set({ course: e.target.value })} className="col-span-1" />
                  <Select value={s.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} className="order-3 sm:order-none">
                    {WEEKDAYS.map((d, k) => (
                      <option key={d} value={k + 1}>
                        {d}
                      </option>
                    ))}
                  </Select>
                  <Input type="time" value={s.starts} onChange={(e) => set({ starts: e.target.value })} className="order-4 sm:order-none" />
                  <Input type="time" value={s.ends} onChange={(e) => set({ ends: e.target.value })} className="order-5 sm:order-none" />
                  <Input value={s.location} placeholder="Salle" onChange={(e) => set({ location: e.target.value })} className="order-6 sm:order-none" />
                  <Button type="button" size="icon" variant="ghost" title="Retirer" onClick={() => setSlots(shown.filter((_, j) => j !== i))} className="order-2 sm:order-none">
                    <X />
                  </Button>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={saving || !shown.length}
              onClick={() =>
                start(async () => {
                  const res = await importSlots(shown, replace);
                  setResult(res);
                  router.refresh();
                })
              }
            >
              {saving ? <Loader2 className="animate-spin" /> : <Check />} Enregistrer {shown.length} créneau{shown.length > 1 ? "x" : ""}
            </Button>
            <label className="flex items-center gap-2 text-[13px] text-muted">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Remplacer l&apos;horaire actuel
            </label>
          </div>
          <FormError message={result.error} />
        </div>
      ) : null}
      <FormSuccess message={result.message} />
      {result.ok ? <FormError message={result.error} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Notion
// ---------------------------------------------------------------------------

export function NotionBrowser({ targets, connected }: { targets: Target[]; connected: boolean }) {
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<NotionPage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const search = (q: string) =>
    start(async () => {
      setError(null);
      const res = await searchNotion(q);
      if (res.error) return setError(res.error);
      setPages(res.pages ?? []);
    });

  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          search(query);
        }}
        className="flex gap-2"
      >
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher une page Notion (vide : les plus récentes)" className="min-w-0 flex-1" disabled={!connected} />
        <Button type="submit" variant="secondary" disabled={pending || !connected}>
          {pending ? <Loader2 className="animate-spin" /> : <Search />} Chercher
        </Button>
      </form>
      <FormError message={error} />
      {pages && !pages.length ? <p className="text-[13px] text-muted">Rien trouvé. L&apos;intégration ne voit que les pages partagées avec elle (menu « … » → Connexions dans Notion).</p> : null}
      {pages?.length ? (
        <ul className="flex flex-col divide-y divide-border">
          {pages.map((p) => (
            <NotionRow key={p.id} page={p} targets={targets} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function NotionRow({ page, targets }: { page: NotionPage; targets: Target[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [target, setTarget] = useState("");
  const [msg, setMsg] = useState<FormState>({});
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium">{page.title || "Sans titre"}</p>
          {page.edited ? <p className="text-[12px] text-faint">Modifiée le {new Date(page.edited).toLocaleDateString("fr-CH", { day: "numeric", month: "short", year: "numeric" })}</p> : null}
        </div>
        <a href={page.url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
          Ouvrir <ExternalLink className="size-3.5" />
        </a>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select value={target} onChange={(e) => setTarget(e.target.value)} className="min-w-0 flex-1">
          <option value="">Utiliser comme dossier de…</option>
          {targets.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!target || pending}
          onClick={() =>
            start(async () => {
              const res = await linkNotionPage(target, page.id, page.url);
              setMsg(res.ok ? { ok: true, message: "Relié." } : res);
              router.refresh();
            })
          }
          className="h-9"
        >
          {pending ? <Loader2 className="animate-spin" /> : <Check />} Relier
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setCreating((v) => !v)} className="h-9">
          <Plus /> Sous-page
        </Button>
      </div>
      {creating ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nom de la nouvelle page (ex. Route)" className="min-w-0 flex-1" />
          <Button
            type="button"
            size="sm"
            disabled={!newName.trim() || pending}
            className="h-9"
            onClick={() =>
              start(async () => {
                const res = await createNotionFolder(page.id, newName, target);
                setMsg(res.ok ? { ok: true, message: target ? "Page créée et reliée." : "Page créée dans Notion." } : res);
                if (res.ok) {
                  setNewName("");
                  setCreating(false);
                }
                router.refresh();
              })
            }
          >
            Créer {target ? "et relier" : ""}
          </Button>
        </div>
      ) : null}
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </li>
  );
}

export function UnlinkButton({ target }: { target: string }) {
  return (
    <ActionButton run={() => unlinkNotionPage(target)} variant="ghost" title="Délier (la page Notion reste)">
      <X />
    </ActionButton>
  );
}

// ---------------------------------------------------------------------------
// Recettes
// ---------------------------------------------------------------------------

export function RecipeForm({ kind, instructions }: { kind: PocketKind; instructions: string }) {
  const [state, action, pending] = useActionState(saveRecipe, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="kind" value={kind} />
      <Textarea name="instructions" defaultValue={instructions} rows={7} maxLength={4000} />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant="secondary" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Check />} Enregistrer
        </Button>
        <FormError message={state.error} />
        <FormSuccess message={state.ok ? state.message : null} />
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

export function KeyForm({ which, connected, placeholder }: { which: "pocket" | "notion" | "mistral" | "webhook"; connected: boolean; placeholder: string }) {
  const [state, action, pending] = useActionState(connectKey, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="which" value={which} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input name="key" type="password" required autoComplete="off" placeholder={connected ? "Enregistrée — en coller une autre pour la remplacer" : placeholder} className="min-w-0 flex-1" />
        <Button type="submit" disabled={pending} className="shrink-0">
          {pending ? <Loader2 className="animate-spin" /> : null} {connected ? "Remplacer" : "Connecter"}
        </Button>
      </div>
      <FormError message={state.error} />
      <FormSuccess message={state.ok ? state.message : null} />
    </form>
  );
}

export function AiForm({ model, enabled }: { model: string; enabled: boolean }) {
  const [state, action, pending] = useActionState(saveAi, {});
  const [current, setCurrent] = useState(model);
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        {AI_MODELS.map((m) => (
          <label key={m.id} className={cn("flex cursor-pointer items-center gap-3 rounded-[12px] px-3 py-2.5 transition-colors", current === m.id ? "bg-fill" : "hover:bg-fill")}>
            <input type="radio" name="model" value={m.id} checked={current === m.id} onChange={() => setCurrent(m.id)} />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium">{m.label}</span>
              <span className="block text-[12px] text-muted">{m.hint}</span>
            </span>
            <span className="tabular shrink-0 text-[12px] text-muted">{m.price}</span>
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" name="enabled" defaultChecked={enabled} /> Relever le Pocket tout seul après chaque cours de l&apos;horaire
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Check />} Enregistrer
        </Button>
        <FormError message={state.error} />
        <FormSuccess message={state.ok ? state.message : null} />
      </div>
    </form>
  );
}

export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <Input readOnly value={value} className="min-w-0 flex-1 font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} />
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check /> : <Copy />} {copied ? "Copié" : "Copier"}
      </Button>
    </div>
  );
}

export function SyncFoldersButton({ disabled }: { disabled?: boolean }) {
  return <RunAction run={syncCourseFolders} label="Créer les dossiers manquants" disabled={disabled} />;
}

export function AnalyseNotionButton({ disabled }: { disabled?: boolean }) {
  return <RunAction run={analyseNotion} label="Analyser mon Notion" disabled={disabled} />;
}

function RunAction({ run, label, disabled }: { run: () => Promise<FormState>; label: string; disabled?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>({});
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={pending || disabled}
        onClick={() =>
          start(async () => {
            setMsg(await run().catch(() => ({ error: "Panel mis à jour : recharge la page." })));
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <RotateCw />} {label}
      </Button>
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </div>
  );
}

/**
 * Horaire → Notion. L'app cherche tes pages « Semestre » (ex. « GC3 / Semestre 5 ») et propose le semestre en cours.
 * S'il n'existe pas, elle te propose de le créer sous la bonne page (ex. GC3) : rien n'est créé sans ton oui.
 */
export function ScheduleNotionSync({ current, connected, courses, linkedCourses }: { current: { title: string; url: string } | null; connected: boolean; courses: number; linkedCourses: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>({});
  const [found, setFound] = useState<{ semesters: NotionChoice[]; parents: NotionChoice[]; hiddenParent: boolean; workspace: string | null } | null>(null);
  const [choice, setChoice] = useState("");
  const [parent, setParent] = useState("");
  const [title, setTitle] = useState("");
  const [changing, setChanging] = useState(!current);
  const creating = choice === "__new";

  const load = () =>
    start(async () => {
      setMsg({});
      const res = await listSemesters();
      if (res.error) return setMsg({ error: res.error });
      const f = { semesters: res.semesters ?? [], parents: res.parents ?? [], hiddenParent: !!res.hiddenParent, workspace: res.workspace ?? null };
      setFound(f);
      setChoice(f.semesters[0]?.id ?? (f.parents.length ? "__new" : ""));
      setParent(f.parents[0]?.id ?? "");
    });
  const sync = () =>
    start(async () => {
      setMsg({});
      const res = await (changing ? (creating ? syncSchedule(null, { parentId: parent, title }) : syncSchedule(choice)) : syncSchedule(null)).catch(
        () => ({ error: "Panel mis à jour : recharge la page." }) as FormState,
      );
      setMsg(res);
      if (res.ok) {
        setChanging(false);
        setFound(null);
      }
      router.refresh();
    });

  if (!connected) return <p className="text-[13px] text-muted">Connecte d&apos;abord Notion dans les réglages.</p>;

  const nothing = found && !found.semesters.length && !found.parents.length;
  return (
    <div className="flex flex-col gap-3">
      {current && !changing ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-[14px]">
            Les cours vont dans{" "}
            <a href={current.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline">
              {current.title} <ExternalLink className="size-3.5" />
            </a>
            <span className="text-muted">
              {" "}
              · {linkedCourses} / {courses} cours avec leur page
            </span>
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => setChanging(true)}>
            Changer
          </Button>
        </div>
      ) : found === null ? (
        <Button type="button" variant="secondary" disabled={pending} onClick={load} className="w-fit">
          {pending ? <Loader2 className="animate-spin" /> : <Search />} Chercher mon semestre dans Notion
        </Button>
      ) : nothing ? (
        <div className="flex flex-col gap-2 rounded-[14px] bg-fill p-3 text-[13px] text-muted">
          <p>
            L&apos;intégration est connectée à l&apos;espace <span className="font-medium text-text">« {found.workspace ?? "inconnu"} »</span>, mais aucune page ne lui est partagée.
          </p>
          <ol className="flex list-decimal flex-col gap-1 pl-5">
            <li>Si ce n&apos;est pas l&apos;espace où se trouve HEPIA GC3 : recrée l&apos;intégration dans le bon espace et recolle le jeton (Réglages).</li>
            <li>Sinon, ouvre HEPIA GC3 dans Notion, menu « … » en haut à droite → Connexions → cherche ton intégration → Confirmer.</li>
            <li>Attends une minute (Notion met un peu de temps à indexer), puis cherche à nouveau.</li>
          </ol>
          <Button type="button" variant="secondary" size="sm" className="w-fit" disabled={pending} onClick={load}>
            {pending ? <Loader2 className="animate-spin" /> : <Search />} Chercher à nouveau
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {found.semesters.length ? (
            <Select value={choice} onChange={(e) => setChoice(e.target.value)}>
              {found.semesters.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
              {found.parents.length ? <option value="__new">Créer une nouvelle page de semestre…</option> : null}
            </Select>
          ) : (
            <p className="text-[13px] text-muted">Pas de page « Semestre » dans ton Notion. Je peux la créer :</p>
          )}
          {creating ? (
            <div className="flex flex-col gap-2 rounded-[14px] bg-fill p-3 sm:flex-row sm:items-center">
              <span className="shrink-0 text-[13px] text-muted">Créer</span>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Semestre 5" className="min-w-0 sm:w-44" />
              <span className="shrink-0 text-[13px] text-muted">dans</span>
              <Select value={parent} onChange={(e) => setParent(e.target.value)} className="min-w-0 flex-1">
                {found.parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          {found.hiddenParent ? (
            <p className="text-[12px] text-muted">
              Ton semestre n&apos;est pas dans la liste ? Je ne vois pas la page au-dessus de tes semestres. Partage toute la page HEPIA GC3 avec l&apos;intégration (menu « … » → Connexions), puis
              cherche à nouveau.
            </p>
          ) : null}
          {current ? (
            <p className="text-[12px] text-muted">
              Les pages de cours que l&apos;app a créées dans « {current.title} » iront à la corbeille de Notion (récupérables 30 jours) et seront recréées dans le nouveau semestre. Tes propres pages
              ne sont jamais touchées.
            </p>
          ) : null}
          {current ? (
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setChanging(false)}>
              Annuler
            </Button>
          ) : null}
        </div>
      )}

      {!changing || (found && !nothing) ? (
        <div>
          <Button type="button" disabled={pending || (changing && (creating ? !parent || !title.trim() : !choice))} onClick={sync}>
            {pending ? <Loader2 className="animate-spin" /> : creating && changing ? <Check /> : <RotateCw />}{" "}
            {creating && changing ? `Oui, créer « ${title.trim() || "…"} » et y mettre les cours` : "Synchroniser l'horaire avec Notion"}
          </Button>
        </div>
      ) : null}
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </div>
  );
}
