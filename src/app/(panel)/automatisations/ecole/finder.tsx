"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, CheckCircle2, Scale, ChevronLeft, ChevronRight, Circle, ExternalLink, Folder, FolderInput, HelpCircle, LayoutGrid, List, Loader2, Search, Sigma, Trash2, Upload, X } from "lucide-react";
import { Badge, Button, FormError, FormSuccess, Input, Select } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { CourseDoc, ExamKind, ExamPrep } from "@/lib/school";
import { EXAM_KINDS } from "@/lib/school-shared";
import { createUploadClient } from "@/lib/supabase/browser";
import { deleteDocs, moveDocs, openDoc, prepareDocUpload, readDocsNow, recordDoc, startExam } from "./actions";

export type Branch = { id: string; name: string; notionUrl: string | null; sessions: number };

/** Où l'on est : la racine, une branche, son dossier Documents (et une section), ou un de ses dossiers d'examen. */
type Area = "docs" | ExamKind;
type Place = { folder: string | null; area: Area | null; sub: string | null };
type Item =
  | { type: "folder"; id: string; name: string; detail: string; target: Place; drop: string | null }
  | { type: "action"; kind: ExamKind; name: string; detail: string }
  | { type: "link"; id: string; name: string; href: string }
  | { type: "file"; doc: CourseDoc };

const NONE = "none";
/** L'étagère commune des normes (SIA…), hors branches : l'IA y cherche les pages utiles pour chaque calcul. */
const NORMES = "normes";
const DRAG = "application/x-bastien-docs";
const ROOT: Place = { folder: null, area: null, sub: null };
const EXAM_ICON = { resume: BookOpen, formulaire: Sigma, questions: HelpCircle } as const;
const PREP = { queued: { label: "En file", tone: "neutral" }, processing: { label: "En cours", tone: "info" }, done: { label: "Dans Notion", tone: "success" }, error: { label: "Erreur", tone: "danger" } } as const;

const size = (b: number) => (!b ? "—" : b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);
const date = (iso: string) => new Date(iso).toLocaleDateString("fr-CH", { timeZone: "Europe/Zurich", day: "numeric", month: "short", year: "numeric" });
const ext = (name: string) => (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "").toUpperCase();
/** « Semaine 3 · Cours 3 » → sous-dossier « Semaine 3 ». */
const subOf = (d: CourseDoc) => (d.shelf === "normes" || !d.section ? null : d.section.split(" · ")[0].trim() || null);
const folderOf = (d: CourseDoc) => (d.shelf === NORMES ? NORMES : (d.course_id ?? NONE));
/** Une étagère sans sous-niveaux (Normes, Sans branche) s'ouvre directement sur ses fichiers. */
const flat = (id: string) => id === NONE || id === NORMES;
const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? "s" : ""}`;
/** Ce que l'IA peut lire : un PDF (ou du texte) qui n'a pas été écarté. */
const readable = (d: CourseDoc) => d.status !== "skipped" && /\.(pdf|txt|md)$/i.test(d.filename);

/** Icônes ou liste : retenu dans ce navigateur. */
const viewStore = (() => {
  const KEY = "ecole-finder-view";
  const listeners = new Set<() => void>();
  return {
    get: (): "icons" | "list" => {
      try {
        return localStorage.getItem(KEY) === "list" ? "list" : "icons";
      } catch {
        return "icons";
      }
    },
    set: (v: "icons" | "list") => {
      try {
        localStorage.setItem(KEY, v);
      } catch {}
      listeners.forEach((l) => l());
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
})();

// --- Icônes ------------------------------------------------------------------------------------

function FolderIcon({ large, glyph: Glyph }: { large?: boolean; glyph?: typeof BookOpen }) {
  if (!large) return <Folder className="size-4 shrink-0 fill-fill-strong text-muted" />;
  return (
    <span className="relative grid size-12 place-items-center sm:size-14 desk:size-[76px]">
      <Folder className="size-12 shrink-0 fill-fill-strong stroke-[1.2] text-muted sm:size-14 desk:size-[76px]" />
      {Glyph ? <Glyph className="absolute top-[20px] size-4 stroke-[1.6] text-text sm:top-[24px] sm:size-5 desk:top-[32px] desk:size-6" /> : null}
    </span>
  );
}

/** Une page blanche au coin plié, avec l'extension : la vignette d'un document du Finder. */
function FileIcon({ name, large }: { name: string; large?: boolean }) {
  if (!large) return <span className="h-4 w-3.5 shrink-0 rounded-[2px] border border-border-strong bg-surface" />;
  return (
    <span className="relative flex h-12 w-[38px] shrink-0 items-end justify-center overflow-hidden rounded-[4px] border border-border-strong bg-surface pb-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.06)] sm:h-14 sm:w-11 desk:h-[76px] desk:w-[60px] desk:pb-2">
      <span className="absolute right-0 top-0 size-3 rounded-bl-[3px] border-b border-l border-border-strong bg-fill" />
      <span className="text-[9px] font-semibold tracking-wide text-muted desk:text-[11px]">{ext(name) || "DOC"}</span>
    </span>
  );
}

// --- Dossier d'examen : sujet, PDF choisis, historique -----------------------------------------

function ExamPanel({ branch, kind, docs, preps, preset, onDone }: { branch: Branch; kind: ExamKind; docs: CourseDoc[]; preps: ExamPrep[]; preset: string[]; onDone: () => void }) {
  const router = useRouter();
  const info = EXAM_KINDS.find((k) => k.id === kind)!;
  const pdfs = docs.filter(readable);
  const [focus, setFocus] = useState("");
  const [pick, setPick] = useState(preset.length > 0);
  const [chosen, setChosen] = useState<Set<string>>(new Set(preset));
  const [filter, setFilter] = useState("");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; message?: string }>({});
  const shown = pdfs.filter((d) => d.filename.toLocaleLowerCase("fr").includes(filter.trim().toLocaleLowerCase("fr")));
  const history = preps.filter((p) => p.course_id === branch.id && p.kind === kind);
  const empty = !branch.sessions && !pdfs.length;

  const submit = () =>
    start(async () => {
      setMsg({});
      if (pick && !chosen.size) return setMsg({ error: "Coche au moins un PDF, ou prends tous les documents." });
      const res = await startExam({ courseId: branch.id, kind, focus, docIds: pick ? [...chosen] : [] });
      setMsg(res);
      if (res.ok) {
        setFocus("");
        onDone();
      }
      router.refresh();
    });

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5 p-4 pb-8 sm:p-6" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start gap-3">
        <FolderIcon large glyph={EXAM_ICON[kind]} />
        <div className="min-w-0 pt-1">
          <h3 className="text-[17px] font-semibold">{info.label}</h3>
          <p className="text-[13px] text-muted">{info.hint} La page arrive dans Notion, sous {branch.name}.</p>
        </div>
      </div>

      {!branch.notionUrl ? <p className="rounded-[12px] bg-fill px-3 py-2 text-[13px] text-muted">Cette branche n&apos;a pas encore de page Notion : synchronise l&apos;horaire (onglet Horaire).</p> : null}

      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">Sujet à cibler</span>
        <Input value={focus} onChange={(e) => setFocus(e.target.value)} maxLength={300} placeholder="Facultatif, ex. chapitres 3 à 5, écoulements à surface libre" />
      </label>

      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium">Supports</span>
        <div className="flex flex-col gap-0.5 rounded-[10px] bg-fill p-0.5 text-[13px] sm:flex-row">
          <button type="button" onClick={() => setPick(false)} className={cn("flex-1 rounded-[8px] px-3 py-1.5", !pick ? "bg-surface font-medium shadow-sm" : "text-muted")}>
            Toute la branche ({plural(branch.sessions, "séance")}, {pdfs.length} PDF)
          </button>
          <button type="button" onClick={() => setPick(true)} className={cn("flex-1 rounded-[8px] px-3 py-1.5", pick ? "bg-surface font-medium shadow-sm" : "text-muted")}>
            Choisir des PDF{chosen.size ? ` (${chosen.size})` : ""}
          </button>
        </div>
        {pick ? (
          <div className="flex flex-col gap-2 rounded-[14px] border border-border p-2">
            <div className="flex items-center gap-2">
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrer" className="h-8 min-w-0 flex-1 text-[13px]" />
              <button type="button" className="text-[12px] text-muted hover:text-text" onClick={() => setChosen(new Set(shown.map((d) => d.id)))}>
                Tout cocher
              </button>
              <button type="button" className="text-[12px] text-muted hover:text-text" onClick={() => setChosen(new Set())}>
                Aucun
              </button>
            </div>
            <ul className="flex max-h-64 flex-col overflow-y-auto">
              {shown.map((d) => (
                <li key={d.id}>
                  <label className="flex items-center gap-2 rounded-[8px] px-2 py-2 text-[14px] hover:bg-fill sm:py-1.5 sm:text-[13px]">
                    <input
                      type="checkbox"
                      checked={chosen.has(d.id)}
                      onChange={(e) =>
                        setChosen((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(d.id);
                          else n.delete(d.id);
                          return n;
                        })
                      }
                    />
                    <FileIcon name={d.filename} />
                    <span className="min-w-0 flex-1 truncate">{d.filename}</span>
                    {subOf(d) ? <span className="hidden truncate text-[11px] text-faint sm:block">{subOf(d)}</span> : null}
                  </label>
                </li>
              ))}
              {!shown.length ? <li className="px-2 py-3 text-[13px] text-muted">Aucun PDF dans cette branche.</li> : null}
            </ul>
          </div>
        ) : (
          <p className="text-[12px] text-faint">Les fiches de toutes tes séances, plus les PDF de la branche (les plus récents en premier si c&apos;est trop long).</p>
        )}
      </div>

      <div className="flex flex-col items-start gap-1.5">
        <Button type="button" onClick={submit} disabled={pending || !branch.notionUrl || empty} className="w-full sm:w-auto">
          {pending ? <Loader2 className="animate-spin" /> : null} Créer {info.label.toLocaleLowerCase("fr").startsWith("questions") ? "les questions" : `le ${info.label.toLocaleLowerCase("fr")}`}
        </Button>
        {empty ? <p className="text-[12px] text-faint">Rien à réviser pour l&apos;instant : ni séance enregistrée, ni PDF.</p> : null}
        <FormError message={msg.error} />
        <FormSuccess message={msg.message} />
      </div>

      {history.length ? (
        <div className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">Déjà préparés</span>
          <ul className="flex flex-col divide-y divide-border">
            {history.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <FileIcon name="x.notion" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{p.focus || "Toute la matière"}</span>
                  {p.error ? <span className="block truncate text-[12px] text-danger">{p.error}</span> : <span className="block text-[12px] text-faint">{date(p.created_at)}</span>}
                </span>
                {p.status === "done" && p.notion_url ? (
                  <a href={p.notion_url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                    Ouvrir <ExternalLink className="size-3.5" />
                  </a>
                ) : (
                  <Badge tone={PREP[p.status].tone}>{PREP[p.status].label}</Badge>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// --- Explorateur -------------------------------------------------------------------------------

export function Finder({ branches, docs: initial, preps }: { branches: Branch[]; docs: CourseDoc[]; preps: ExamPrep[] }) {
  const router = useRouter();
  // Les données du serveur remplacent les changements optimistes à chaque actualisation.
  const [docs, setDocs] = useState(initial);
  const [prev, setPrev] = useState(initial);
  if (prev !== initial) {
    setPrev(initial);
    setDocs(initial);
  }
  const [place, setPlace] = useState<Place>(ROOT);
  const [history, setHistory] = useState<{ back: Place[]; forward: Place[] }>({ back: [], forward: [] });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const view = useSyncExternalStore(viewStore.subscribe, viewStore.get, () => "icons" as const);
  const [query, setQuery] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preset, setPreset] = useState<string[]>([]);
  // Au doigt : toucher ouvre ; « Sélectionner » pour cocher des fichiers (déplacer, retirer, réviser).
  const [selecting, setSelecting] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  // La fenêtre remplit exactement l'écran sous les onglets : la page elle-même ne défile pas.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      // Marge sous la fenêtre : les espacements bas des conteneurs parents (pas la hauteur de la page, qui vaut au moins l'écran).
      let below = 0;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        below += parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.marginBottom);
      }
      el.style.height = `${Math.max(420, window.innerHeight - top - Math.max(below, 16))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const folders = useMemo(() => {
    const list = branches.map((b) => ({ ...b, count: docs.filter((d) => folderOf(d) === b.id).length }));
    const norms = { id: NORMES, name: "Normes", notionUrl: null, sessions: 0, count: docs.filter((d) => folderOf(d) === NORMES).length };
    const loose = docs.filter((d) => folderOf(d) === NONE).length;
    return [norms, ...list, ...(loose ? [{ id: NONE, name: "Sans branche", notionUrl: null, sessions: 0, count: loose }] : [])];
  }, [branches, docs]);
  const nameOf = (id: string | null) => folders.find((f) => f.id === id)?.name ?? "Branche";
  const branch = branches.find((b) => b.id === place.folder) ?? null;
  const uploadTarget = place.folder && place.folder !== NONE && (place.area === null || place.area === "docs") ? place.folder : null;
  const shelfPlace = (id: string): Place => (flat(id) ? { folder: id, area: "docs", sub: null } : { folder: id, area: null, sub: null });

  const go = useCallback(
    (next: Place) => {
      setHistory((h) => ({ back: [...h.back, place], forward: [] }));
      setPlace(next);
      setSelected(new Set());
      setSelecting(false);
      setQuery("");
      setError(null);
    },
    [place],
  );
  const back = () => {
    const prevPlace = history.back.at(-1);
    if (!prevPlace) return;
    setHistory((h) => ({ back: h.back.slice(0, -1), forward: [place, ...h.forward] }));
    setPlace(prevPlace);
    setSelected(new Set());
  };
  const forward = () => {
    const next = history.forward[0];
    if (!next) return;
    setHistory((h) => ({ back: [...h.back, place], forward: h.forward.slice(1) }));
    setPlace(next);
    setSelected(new Set());
  };
  const up = () => {
    if (place.sub) go({ ...place, sub: null });
    else if (place.area && place.folder && !flat(place.folder)) go({ ...place, area: null });
    else if (place.folder) go(ROOT);
  };

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLocaleLowerCase("fr");
    if (q) {
      return docs
        .filter((d) => (place.folder ? folderOf(d) === place.folder : true) && d.filename.toLocaleLowerCase("fr").includes(q))
        .map((doc) => ({ type: "file", doc }));
    }
    if (!place.folder) {
      return folders.map((f) => ({
        type: "folder",
        id: f.id,
        name: f.name,
        detail: f.id === NORMES ? `${plural(f.count, "norme")} · pour tous les cours` : plural(f.count, "document"),
        target: shelfPlace(f.id),
        drop: f.id === NONE ? null : f.id,
      }));
    }
    if (!place.area) {
      const b = branches.find((x) => x.id === place.folder);
      const count = docs.filter((d) => folderOf(d) === place.folder).length;
      return [
        ...EXAM_KINDS.map((k): Item => ({ type: "action", kind: k.id, name: k.label, detail: "Créer" })),
        { type: "folder", id: "docs", name: "Documents", detail: plural(count, "élément"), target: { folder: place.folder, area: "docs", sub: null }, drop: place.folder },
        ...(b?.notionUrl ? [{ type: "link", id: "notion", name: "Page Notion", href: b.notionUrl } as Item] : []),
      ];
    }
    if (place.area !== "docs") return [];
    const inside = docs.filter((d) => folderOf(d) === place.folder);
    if (place.sub) return inside.filter((d) => subOf(d) === place.sub).map((doc) => ({ type: "file", doc }));
    const subs = new Map<string, number>();
    for (const d of inside) {
      const s = subOf(d);
      if (s) subs.set(s, (subs.get(s) ?? 0) + 1);
    }
    return [
      ...[...subs.entries()].map(([name, count]): Item => ({ type: "folder", id: `sub:${name}`, name, detail: plural(count, "élément"), target: { ...place, sub: name }, drop: null })),
      ...inside.filter((d) => !subOf(d)).map((doc): Item => ({ type: "file", doc })),
    ];
  }, [docs, place, query, folders, branches]);

  const files = items.filter((i): i is Extract<Item, { type: "file" }> => i.type === "file").map((i) => i.doc);
  const chosen = docs.filter((d) => selected.has(d.id));

  // --- Actions ---

  const open = (d: CourseDoc) =>
    start(async () => {
      const res = await openDoc(d.id);
      if (res.url) window.open(res.url, "_blank", "noopener");
      else setError(res.error ?? "Ouverture impossible.");
    });

  const move = (ids: string[], to: string) => {
    const moving = ids.filter((id) => docs.find((d) => d.id === id && folderOf(d) !== to));
    if (!moving.length || to === NONE) return;
    const patch = to === NORMES ? { course_id: null, shelf: "normes" as const } : { course_id: to, shelf: null };
    setDocs((all) => all.map((d) => (moving.includes(d.id) ? { ...d, ...patch } : d)));
    setSelected(new Set());
    setNotice(`${plural(moving.length, "fichier")} déplacé${moving.length > 1 ? "s" : ""} dans « ${nameOf(to)} ».`);
    start(async () => {
      const res = await moveDocs(moving, to);
      if (res.error) setError(res.error);
      router.refresh();
    });
  };

  const remove = (ids: string[]) => {
    if (!ids.length || !window.confirm(ids.length > 1 ? `Retirer ces ${ids.length} fichiers ?` : "Retirer ce fichier ?")) return;
    setDocs((all) => all.filter((d) => !ids.includes(d.id)));
    setSelected(new Set());
    start(async () => {
      const res = await deleteDocs(ids);
      if (res.error) setError(res.error);
      router.refresh();
    });
  };

  const upload = (list: FileList | File[], to: string | null) =>
    start(async () => {
      setError(null);
      setNotice(null);
      if (!to || to === NONE) return setError("Dépose les fichiers dans une branche ou dans Normes.");
      let sent = 0;
      for (const file of Array.from(list)) {
        const prep = await prepareDocUpload({ courseId: to, name: file.name, size: file.size });
        if ("error" in prep) {
          setError(prep.error ?? "Envoi impossible.");
          continue;
        }
        const { error: upErr } = await createUploadClient().storage.from("course-docs").uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "application/pdf" });
        if (upErr) {
          setError(`Envoi de ${file.name} impossible.`);
          continue;
        }
        const rec = await recordDoc({ courseId: to, path: prep.path, name: file.name, size: file.size, mime: file.type });
        if (rec.error) setError(rec.error);
        else sent++;
      }
      if (sent) {
        await readDocsNow();
        setNotice(`${plural(sent, "fichier")} ajouté${sent > 1 ? "s" : ""} dans « ${nameOf(to)} ».`);
      }
      router.refresh();
    });

  /** Les PDF sélectionnés partent dans un dossier d'examen, déjà cochés. */
  const examWith = (kind: ExamKind) => {
    const ids = chosen.filter(readable).map((d) => d.id);
    const folder = chosen[0]?.course_id;
    if (!folder || chosen.some((d) => d.course_id !== folder || d.shelf)) return setError("Choisis des fichiers d'une seule branche (les normes sont consultées d'office).");
    setPreset(ids);
    go({ folder, area: kind, sub: null });
  };

  // --- Sélection et clavier ---

  const touch = () => typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
  const click = (e: React.MouseEvent, d: CourseDoc) => {
    e.stopPropagation();
    if (touch() && !selecting) return open(d);
    if (selecting || e.metaKey || e.ctrlKey) {
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(d.id)) n.delete(d.id);
        else n.add(d.id);
        return n;
      });
      setAnchor(d.id);
    } else if (e.shiftKey && anchor) {
      const a = files.findIndex((f) => f.id === anchor);
      const b = files.findIndex((f) => f.id === d.id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSelected(new Set(files.slice(lo, hi + 1).map((f) => f.id)));
    } else {
      setSelected(new Set([d.id]));
      setAnchor(d.id);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if ((e.metaKey || e.ctrlKey) && e.key === "a") {
      e.preventDefault();
      setSelected(new Set(files.map((f) => f.id)));
    } else if ((e.key === "Backspace" || e.key === "Delete") && selected.size) {
      e.preventDefault();
      remove([...selected]);
    } else if (e.key === "Enter" && chosen.length === 1) {
      open(chosen[0]);
    } else if (e.key === "Escape") {
      setSelected(new Set());
    } else if ((e.metaKey || e.ctrlKey) && e.key === "ArrowUp") {
      up();
    }
  };

  // --- Glisser-déposer : un fichier du panel = déplacement ; un fichier de l'ordinateur = import ---

  const dragStart = (e: React.DragEvent, d: CourseDoc) => {
    const ids = selected.has(d.id) ? [...selected] : [d.id];
    if (!selected.has(d.id)) setSelected(new Set([d.id]));
    e.dataTransfer.setData(DRAG, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
  };
  const dropProps = (target: string | null, key: string) => ({
    onDragOver: (e: React.DragEvent) => {
      const internal = e.dataTransfer.types.includes(DRAG);
      const external = e.dataTransfer.types.includes("Files");
      if ((!internal && !external) || !target) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = internal ? "move" : "copy";
      setOver(key);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === key ? null : o));
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setOver(null);
      const raw = e.dataTransfer.getData(DRAG);
      if (raw && target) move(JSON.parse(raw) as string[], target);
      else if (e.dataTransfer.files.length) upload(e.dataTransfer.files, target);
    },
  });

  // --- Rendu ---

  const crumbs: { label: string; place: Place }[] = [{ label: "Branches", place: ROOT }];
  if (place.folder && !flat(place.folder)) crumbs.push({ label: nameOf(place.folder), place: { folder: place.folder, area: null, sub: null } });
  if (place.folder && flat(place.folder)) crumbs.push({ label: nameOf(place.folder), place: { ...place, sub: null } });
  else if (place.area) crumbs.push({ label: place.area === "docs" ? "Documents" : EXAM_KINDS.find((k) => k.id === place.area)!.label, place: { ...place, sub: null } });
  if (place.sub) crumbs.push({ label: place.sub, place });

  const tile = "flex w-full flex-col items-center gap-1.5 rounded-[10px] p-2 text-center transition-colors";
  const isExam = !!place.area && place.area !== "docs" && !query;

  const renderTile = (it: Item) => {
    if (it.type === "file") {
      const on = selected.has(it.doc.id);
      return (
        <button type="button" draggable onDragStart={(e) => dragStart(e, it.doc)} onClick={(e) => click(e, it.doc)} onDoubleClick={() => open(it.doc)} className={tile} title={it.doc.filename}>
          <span className={cn("relative rounded-[8px] p-1.5", on && "bg-fill-strong")}>
            <FileIcon name={it.doc.filename} large />
            {selecting ? (
              <span className="absolute -right-1 -top-1 rounded-full bg-surface">{on ? <CheckCircle2 className="size-5 fill-ink text-ink-text" /> : <Circle className="size-5 text-faint" />}</span>
            ) : null}
          </span>
          <span className={cn("line-clamp-2 rounded-[4px] [overflow-wrap:anywhere] px-1 text-[11px] leading-tight sm:text-[12px] desk:line-clamp-3 desk:text-[13px]", on && "bg-ink text-ink-text")}>{it.doc.filename}</span>
        </button>
      );
    }
    if (it.type === "link") {
      return (
        <a href={it.href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className={cn(tile, "hover:bg-fill")}>
          <span className="relative flex h-12 w-[38px] items-center justify-center rounded-[6px] border border-border-strong bg-surface text-[20px] font-semibold sm:h-14 sm:w-11 sm:text-[22px] desk:h-[76px] desk:w-[60px] desk:text-[28px]">N</span>
          <span className="text-[11px] leading-tight sm:text-[12px] desk:text-[13px]">{it.name}</span>
          <span className="inline-flex items-center gap-0.5 text-[11px] text-faint">
            Ouvrir <ExternalLink className="size-3" />
          </span>
        </a>
      );
    }
    const target: Place = it.type === "action" ? { folder: place.folder, area: it.kind, sub: null } : it.target;
    const drop = it.type === "folder" ? it.drop : null;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setPreset([]);
          go(target);
        }}
        {...dropProps(drop, `tile:${it.type === "action" ? it.kind : it.id}`)}
        className={cn(tile, "hover:bg-fill", over === `tile:${it.type === "action" ? it.kind : it.id}` && "bg-fill-strong")}
      >
        <FolderIcon large glyph={it.type === "action" ? EXAM_ICON[it.kind] : it.id === NORMES && !place.folder ? Scale : undefined} />
        <span className="line-clamp-2 text-[11px] leading-tight sm:text-[12px] desk:text-[13px]">{it.name}</span>
        <span className="text-[11px] text-faint">{it.detail}</span>
      </button>
    );
  };

  return (
    <div ref={frame} tabIndex={0} onKeyDown={onKey} className="flex h-[calc(100dvh-220px)] min-h-[420px] overflow-hidden rounded-[18px] border border-border bg-surface outline-none sm:rounded-[22px]">
      {/* Barre latérale : les branches, aussi cibles de dépôt. */}
      <aside className="hidden w-48 shrink-0 desk:w-60 flex-col gap-0.5 overflow-y-auto border-r border-border bg-sunken p-2 sm:flex">
        {folders.map((f, i) => (
          <div key={f.id} className="contents">
            {i === 0 ? <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-faint">Bibliothèque</p> : null}
            {i === 1 ? <p className="px-2 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-faint">Branches</p> : null}
          <button
            type="button"
            onClick={() => go(shelfPlace(f.id))}
            {...dropProps(f.id === NONE ? null : f.id, `side:${f.id}`)}
            className={cn(
              "flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] transition-colors",
              place.folder === f.id ? "bg-fill-strong font-medium" : "hover:bg-fill",
              over === `side:${f.id}` && "bg-ink text-ink-text",
            )}
          >
            {f.id === NORMES ? <Scale className="size-4 shrink-0 text-muted" /> : <FolderIcon />}
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="tabular text-[11px] text-faint">{f.count}</span>
          </button>
          </div>
        ))}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Barre d'outils */}
        <div className="flex items-center gap-1.5 border-b border-border px-2 py-2 sm:px-3">
          <button type="button" onClick={back} disabled={!history.back.length} className="grid size-8 place-items-center rounded-[8px] text-muted hover:bg-fill disabled:opacity-30" aria-label="Précédent">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" onClick={forward} disabled={!history.forward.length} className="hidden size-8 place-items-center rounded-[8px] text-muted hover:bg-fill disabled:opacity-30 sm:grid" aria-label="Suivant">
            <ChevronRight className="size-4" />
          </button>
          <nav className="flex min-w-0 flex-1 items-center gap-1 text-[14px]">
            {crumbs.map((c, i) => (
              <span key={c.label + i} className={cn("flex min-w-0 items-center gap-1", i < crumbs.length - 1 && "hidden", i === crumbs.length - 2 && "sm:flex", i < crumbs.length - 2 && "lg:flex")}>
                {i ? <ChevronRight className={cn("size-3.5 shrink-0 text-faint", i < crumbs.length - 1 && "hidden", i === crumbs.length - 2 && "sm:block", i < crumbs.length - 2 && "lg:block", i === crumbs.length - 1 && crumbs.length > 1 && "hidden sm:block")} /> : null}
                <button
                  type="button"
                  onClick={() => i < crumbs.length - 1 && go(c.place)}
                  {...dropProps(i === 1 && place.folder !== NONE ? place.folder : null, `crumb:${i}`)}
                  className={cn("truncate rounded-[6px] px-1", i === crumbs.length - 1 ? "font-semibold" : "text-muted hover:text-text", over === `crumb:${i}` && "bg-ink text-ink-text")}
                >
                  {c.label}
                </button>
              </span>
            ))}
          </nav>
          <label className="hidden items-center gap-1.5 rounded-[8px] bg-fill px-2 lg:flex">
            <Search className="size-3.5 text-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher" className="h-8 w-36 bg-transparent text-[13px] outline-none" />
            {query ? (
              <button type="button" onClick={() => setQuery("")} aria-label="Effacer">
                <X className="size-3.5 text-faint" />
              </button>
            ) : null}
          </label>
          <button
            type="button"
            onClick={() => setSearchOpen((o) => !o)}
            className={cn("grid size-8 place-items-center rounded-[8px] text-muted hover:bg-fill lg:hidden", searchOpen && "bg-fill text-text")}
            aria-label="Rechercher"
          >
            <Search className="size-4" />
          </button>
          {files.length ? (
            <button
              type="button"
              onClick={() => {
                setSelecting((v) => !v);
                setSelected(new Set());
              }}
              className={cn("h-8 rounded-[8px] px-2 text-[13px] font-medium sm:hidden", selecting ? "bg-ink text-ink-text" : "text-muted hover:bg-fill")}
            >
              {selecting ? "OK" : "Choisir"}
            </button>
          ) : null}
          <div className="hidden rounded-[8px] bg-fill p-0.5 sm:flex">
            <button type="button" onClick={() => viewStore.set("icons")} className={cn("grid size-7 place-items-center rounded-[6px]", view === "icons" ? "bg-surface shadow-sm" : "text-muted")} aria-label="Icônes">
              <LayoutGrid className="size-3.5" />
            </button>
            <button type="button" onClick={() => viewStore.set("list")} className={cn("grid size-7 place-items-center rounded-[6px]", view === "list" ? "bg-surface shadow-sm" : "text-muted")} aria-label="Liste">
              <List className="size-3.5" />
            </button>
          </div>
          {branch?.notionUrl ? (
            <a href={branch.notionUrl} target="_blank" rel="noreferrer" className="hidden h-8 items-center gap-1 rounded-[8px] px-2 text-[13px] font-medium text-muted hover:bg-fill hover:text-text lg:inline-flex">
              Notion <ExternalLink className="size-3.5" />
            </a>
          ) : null}
          <Button type="button" size="sm" variant="secondary" disabled={pending || !uploadTarget} onClick={() => input.current?.click()} title="Ajouter des PDF dans cette branche">
            {pending ? <Loader2 className="animate-spin" /> : <Upload />} <span className="hidden sm:inline">Ajouter</span>
          </Button>
          <input
            ref={input}
            type="file"
            accept="application/pdf,.pdf,.txt,.md"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) upload(e.target.files, uploadTarget);
              e.target.value = "";
            }}
          />
        </div>

        {searchOpen ? (
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 lg:hidden">
            <Search className="size-4 text-faint" />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un fichier" className="h-8 min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              aria-label="Fermer"
            >
              <X className="size-4 text-faint" />
            </button>
          </div>
        ) : null}

        {/* Contenu */}
        <div className={cn("relative min-h-0 flex-1 overflow-y-auto", over === "main" && "bg-fill")} onClick={() => setSelected(new Set())} {...dropProps(uploadTarget, "main")}>
          {isExam && branch ? (
            <ExamPanel key={`${branch.id}:${place.area}:${preset.join(",")}`} branch={branch} kind={place.area as ExamKind} docs={docs.filter((d) => d.course_id === branch.id)} preps={preps} preset={preset} onDone={() => setPreset([])} />
          ) : !items.length ? (
            <div className="grid h-full place-items-center p-8 text-center text-[13px] text-muted">
              {query ? "Aucun fichier ne correspond." : place.folder ? "Dossier vide. Glisse des PDF ici depuis ton ordinateur." : "Aucune branche : importe ton horaire dans l'onglet Horaire."}
            </div>
          ) : view === "icons" ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] content-start gap-1 p-2 sm:grid-cols-[repeat(auto-fill,minmax(108px,1fr))] sm:p-4 desk:grid-cols-[repeat(auto-fill,minmax(136px,1fr))] desk:gap-2 desk:p-5">
              {items.map((it) => (
                <li key={it.type === "file" ? it.doc.id : it.type === "action" ? it.kind : it.id}>{renderTile(it)}</li>
              ))}
            </ul>
          ) : (
            <table className="w-full table-fixed text-[13px]">
              <thead className="sticky top-0 bg-surface text-left text-[11px] text-faint">
                <tr className="border-b border-border">
                  <th className="px-4 py-1.5 font-medium">Nom</th>
                  <th className="hidden w-36 px-2 py-1.5 font-medium md:table-cell">Modifié</th>
                  <th className="hidden w-24 px-2 py-1.5 font-medium sm:table-cell">Taille</th>
                  <th className="hidden w-28 px-2 py-1.5 font-medium lg:table-cell">Type</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => {
                  const stripe = i % 2 ? "bg-sunken/60" : "";
                  if (it.type === "file") {
                    return (
                      <tr
                        key={it.doc.id}
                        draggable
                        onDragStart={(e) => dragStart(e, it.doc)}
                        onClick={(e) => click(e, it.doc)}
                        onDoubleClick={() => open(it.doc)}
                        className={cn("cursor-default", selected.has(it.doc.id) ? "bg-ink text-ink-text" : stripe)}
                      >
                        <td className="px-4 py-1.5">
                          <span className="flex min-w-0 items-center gap-2">
                            <FileIcon name={it.doc.filename} />
                            <span className="truncate">{it.doc.filename}</span>
                          </span>
                        </td>
                        <td className="hidden px-2 py-1.5 opacity-70 md:table-cell">{date(it.doc.modified_at ?? it.doc.created_at)}</td>
                        <td className="hidden px-2 py-1.5 tabular opacity-70 sm:table-cell">{size(it.doc.size)}</td>
                        <td className="hidden px-2 py-1.5 opacity-70 lg:table-cell">{it.doc.source === "cyberlearn" ? "Cyberlearn" : "Déposé"}</td>
                      </tr>
                    );
                  }
                  const key = it.type === "action" ? it.kind : it.id;
                  const target: Place | null = it.type === "action" ? { folder: place.folder, area: it.kind, sub: null } : it.type === "folder" ? it.target : null;
                  return (
                    <tr
                      key={key}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (it.type === "link") window.open(it.href, "_blank", "noopener");
                        else if (target) {
                          setPreset([]);
                          go(target);
                        }
                      }}
                      {...dropProps(it.type === "folder" ? it.drop : null, `row:${key}`)}
                      className={cn("cursor-default", over === `row:${key}` ? "bg-fill-strong" : cn(stripe, "hover:bg-fill"))}
                    >
                      <td className="px-4 py-1.5">
                        <span className="flex min-w-0 items-center gap-2">
                          {it.type === "link" ? <ExternalLink className="size-4 text-muted" /> : <FolderIcon />}
                          <span className="truncate">{it.name}</span>
                        </span>
                      </td>
                      <td className="hidden px-2 py-1.5 text-muted md:table-cell">—</td>
                      <td className="hidden px-2 py-1.5 text-muted sm:table-cell">{it.type === "folder" ? it.detail : "—"}</td>
                      <td className="hidden px-2 py-1.5 text-muted lg:table-cell">{it.type === "action" ? "Préparation" : it.type === "link" ? "Notion" : "Dossier"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Barre d'état : la sélection, ou ce que contient le dossier. */}
        <div className="flex min-h-11 flex-wrap items-center gap-2 border-t border-border px-3 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] text-[12px] text-muted">
          {chosen.length ? (
            <>
              <span className="min-w-0 flex-1 truncate">
                {selecting && chosen.length !== 1 ? `${chosen.length} sélectionné${chosen.length > 1 ? "s" : ""}` : chosen.length === 1 ? [chosen[0].filename, size(chosen[0].size), chosen[0].pages ? `${chosen[0].pages} pages` : null].filter(Boolean).join(" · ") : `${chosen.length} fichiers sélectionnés`}
              </span>
              {chosen.length === 1 ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => open(chosen[0])}>
                  Ouvrir
                </Button>
              ) : null}
              {chosen.some(readable) && chosen[0].course_id && !chosen[0].shelf ? (
                <Select
                  value=""
                  aria-label="Préparer avec ces fichiers"
                  className="h-8 w-full text-[12px] sm:w-44"
                  onChange={(e) => {
                    if (e.target.value) examWith(e.target.value as ExamKind);
                  }}
                >
                  <option value="">Réviser avec ces PDF…</option>
                  {EXAM_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              ) : null}
              <label className="flex min-w-0 flex-1 items-center gap-1 sm:flex-none">
                <FolderInput className="size-3.5 shrink-0" />
                <Select
                  value=""
                  aria-label="Déplacer vers"
                  className="h-8 w-full text-[12px] sm:w-40"
                  onChange={(e) => {
                    if (e.target.value) move([...selected], e.target.value);
                  }}
                >
                  <option value="">Déplacer vers…</option>
                  {branches.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </label>
              <button type="button" onClick={() => remove([...selected])} className="grid size-8 place-items-center rounded-full text-faint hover:bg-fill hover:text-danger" aria-label="Retirer">
                <Trash2 className="size-4" />
              </button>
            </>
          ) : (
            <span className="flex-1">
              {notice ??
                (isExam
                  ? "Choisis le sujet et les supports, puis crée la page."
                  : branch && !place.area
                    ? `${branch.sessions} séance${branch.sessions > 1 ? "s" : ""} enregistrée${branch.sessions > 1 ? "s" : ""} · ouvre un dossier pour préparer un examen`
                    : (
                        <>
                          {plural(items.length, "élément")}
                          {uploadTarget ? <span className="hidden sm:inline"> · glisse des PDF depuis ton ordinateur pour les ajouter, ou des fichiers sur une branche pour les déplacer</span> : null}
                        </>
                      ))}
            </span>
          )}
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
        </div>
        {error ? (
          <div className="border-t border-border px-3 py-1.5">
            <FormError message={error} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
