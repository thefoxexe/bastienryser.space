"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Folder, FolderInput, LayoutGrid, List, Loader2, Search, Trash2, Upload, X } from "lucide-react";
import { Button, FormError, Select } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { CourseDoc } from "@/lib/school";
import { createUploadClient } from "@/lib/supabase/browser";
import { deleteDocs, moveDocs, openDoc, prepareDocUpload, readDocsNow, recordDoc } from "./actions";

type Place = { folder: string | null; sub: string | null };
type Item = { type: "folder"; id: string; name: string; count: number; target: Place } | { type: "file"; doc: CourseDoc };

const NONE = "none";
const DRAG = "application/x-bastien-docs";

const size = (b: number) => (!b ? "—" : b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);
const date = (iso: string) => new Date(iso).toLocaleDateString("fr-CH", { timeZone: "Europe/Zurich", day: "numeric", month: "short", year: "numeric" });
const ext = (name: string) => (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "").toUpperCase();
/** « Semaine 3 · Cours 3 » → sous-dossier « Semaine 3 ». */
const subOf = (d: CourseDoc) => (d.section ? d.section.split(" · ")[0].trim() || null : null);
const folderOf = (d: CourseDoc) => d.course_id ?? NONE;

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

function FolderIcon({ large }: { large?: boolean }) {
  return <Folder className={cn("shrink-0 fill-fill-strong text-muted", large ? "size-14 stroke-[1.2]" : "size-4")} />;
}

/** Une page blanche au coin plié, avec l'extension : la vignette d'un document du Finder. */
function FileIcon({ name, large }: { name: string; large?: boolean }) {
  const e = ext(name);
  if (!large) {
    return (
      <span className="relative grid h-4 w-3.5 shrink-0 place-items-end rounded-[2px] border border-border-strong bg-surface">
        <span className="sr-only">{e}</span>
      </span>
    );
  }
  return (
    <span className="relative flex h-14 w-11 shrink-0 items-end justify-center overflow-hidden rounded-[4px] border border-border-strong bg-surface pb-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
      <span className="absolute right-0 top-0 size-3 rounded-bl-[3px] border-b border-l border-border-strong bg-fill" />
      <span className="text-[9px] font-semibold tracking-wide text-muted">{e || "DOC"}</span>
    </span>
  );
}

// --- Explorateur -------------------------------------------------------------------------------

export function Finder({ folders, docs: initial }: { folders: { id: string; name: string }[]; docs: CourseDoc[] }) {
  const router = useRouter();
  // Les données du serveur remplacent les changements optimistes à chaque actualisation.
  const [docs, setDocs] = useState(initial);
  const [prev, setPrev] = useState(initial);
  if (prev !== initial) {
    setPrev(initial);
    setDocs(initial);
  }
  const [place, setPlace] = useState<Place>({ folder: null, sub: null });
  const [history, setHistory] = useState<{ back: Place[]; forward: Place[] }>({ back: [], forward: [] });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const view = useSyncExternalStore(viewStore.subscribe, viewStore.get, () => "icons" as const);
  const [query, setQuery] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const changeView = viewStore.set;

  const allFolders = useMemo(() => {
    const list = folders.map((f) => ({ ...f, count: docs.filter((d) => d.course_id === f.id).length }));
    const loose = docs.filter((d) => !d.course_id).length;
    return loose ? [...list, { id: NONE, name: "Sans branche", count: loose }] : list;
  }, [folders, docs]);
  const nameOf = (id: string | null) => allFolders.find((f) => f.id === id)?.name ?? "Branche";

  const go = useCallback(
    (next: Place) => {
      setHistory((h) => ({ back: [...h.back, place], forward: [] }));
      setPlace(next);
      setSelected(new Set());
      setQuery("");
    },
    [place],
  );
  const back = () => {
    const prev = history.back.at(-1);
    if (!prev) return;
    setHistory((h) => ({ back: h.back.slice(0, -1), forward: [place, ...h.forward] }));
    setPlace(prev);
    setSelected(new Set());
  };
  const forward = () => {
    const next = history.forward[0];
    if (!next) return;
    setHistory((h) => ({ back: [...h.back, place], forward: h.forward.slice(1) }));
    setPlace(next);
    setSelected(new Set());
  };

  // Ce qui s'affiche : les dossiers de branche à la racine, les sous-dossiers puis les fichiers dans une branche.
  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLocaleLowerCase("fr");
    if (q) {
      // Recherche : dans le dossier ouvert, ou partout depuis la racine.
      return docs
        .filter((d) => (place.folder ? folderOf(d) === place.folder : true) && d.filename.toLocaleLowerCase("fr").includes(q))
        .map((doc) => ({ type: "file", doc }));
    }
    if (!place.folder) return allFolders.map((f) => ({ type: "folder", id: f.id, name: f.name, count: f.count, target: { folder: f.id, sub: null } }));
    const inside = docs.filter((d) => folderOf(d) === place.folder);
    if (place.sub) return inside.filter((d) => subOf(d) === place.sub).map((doc) => ({ type: "file", doc }));
    const subs = new Map<string, number>();
    for (const d of inside) {
      const s = subOf(d);
      if (s) subs.set(s, (subs.get(s) ?? 0) + 1);
    }
    return [
      ...[...subs.entries()].map(([name, count]): Item => ({ type: "folder", id: `sub:${name}`, name, count, target: { folder: place.folder, sub: name } })),
      ...inside.filter((d) => !subOf(d)).map((doc): Item => ({ type: "file", doc })),
    ];
  }, [docs, place, query, allFolders]);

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
    const courseId = to === NONE ? null : to;
    const moving = ids.filter((id) => docs.find((d) => d.id === id && folderOf(d) !== to));
    if (!moving.length) return;
    setDocs((all) => all.map((d) => (moving.includes(d.id) ? { ...d, course_id: courseId } : d)));
    setSelected(new Set());
    setNotice(`${moving.length} fichier${moving.length > 1 ? "s" : ""} déplacé${moving.length > 1 ? "s" : ""} dans « ${nameOf(to)} ».`);
    start(async () => {
      const res = await moveDocs(moving, courseId);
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
      if (!to || to === NONE) return setError("Ouvre d'abord le dossier d'une branche (ou dépose sur un dossier).");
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
        setNotice(`${sent} fichier${sent > 1 ? "s" : ""} ajouté${sent > 1 ? "s" : ""} dans « ${nameOf(to)} ».`);
      }
      router.refresh();
    });

  // --- Sélection et clavier ---

  const click = (e: React.MouseEvent, d: CourseDoc) => {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey) {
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
    if ((e.target as HTMLElement).tagName === "INPUT") return;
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
      if (place.sub) go({ folder: place.folder, sub: null });
      else if (place.folder) go({ folder: null, sub: null });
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
      if (!internal && !external) return;
      if (internal && !target) return;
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

  const crumbs: { label: string; place: Place }[] = [{ label: "Branches", place: { folder: null, sub: null } }];
  if (place.folder) crumbs.push({ label: nameOf(place.folder), place: { folder: place.folder, sub: null } });
  if (place.sub) crumbs.push({ label: place.sub, place });

  return (
    <div
      ref={box}
      tabIndex={0}
      onKeyDown={onKey}
      className="flex h-[calc(100dvh-230px)] min-h-[460px] overflow-hidden rounded-[22px] border border-border bg-surface outline-none"
    >
      {/* Barre latérale : les branches, aussi cibles de dépôt. */}
      <aside className="hidden w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-sunken p-2 sm:flex">
        <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-faint">Branches</p>
        {allFolders.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => go({ folder: f.id, sub: null })}
            {...dropProps(f.id, `side:${f.id}`)}
            className={cn(
              "flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] transition-colors",
              place.folder === f.id ? "bg-fill-strong font-medium" : "hover:bg-fill",
              over === `side:${f.id}` && "bg-ink text-ink-text",
            )}
          >
            <FolderIcon />
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="tabular text-[11px] text-faint">{f.count}</span>
          </button>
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
              <span key={c.label + i} className="flex min-w-0 items-center gap-1">
                {i ? <ChevronRight className="size-3.5 shrink-0 text-faint" /> : null}
                <button
                  type="button"
                  onClick={() => i < crumbs.length - 1 && go(c.place)}
                  {...dropProps(i === 1 ? place.folder : null, `crumb:${i}`)}
                  className={cn("truncate rounded-[6px] px-1", i === crumbs.length - 1 ? "font-semibold" : "text-muted hover:text-text", over === `crumb:${i}` && "bg-ink text-ink-text")}
                >
                  {c.label}
                </button>
              </span>
            ))}
          </nav>
          <label className="hidden items-center gap-1.5 rounded-[8px] bg-fill px-2 md:flex">
            <Search className="size-3.5 text-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher" className="h-8 w-40 bg-transparent text-[13px] outline-none" />
            {query ? (
              <button type="button" onClick={() => setQuery("")} aria-label="Effacer">
                <X className="size-3.5 text-faint" />
              </button>
            ) : null}
          </label>
          <div className="flex rounded-[8px] bg-fill p-0.5">
            <button type="button" onClick={() => changeView("icons")} className={cn("grid size-7 place-items-center rounded-[6px]", view === "icons" ? "bg-surface shadow-sm" : "text-muted")} aria-label="Icônes">
              <LayoutGrid className="size-3.5" />
            </button>
            <button type="button" onClick={() => changeView("list")} className={cn("grid size-7 place-items-center rounded-[6px]", view === "list" ? "bg-surface shadow-sm" : "text-muted")} aria-label="Liste">
              <List className="size-3.5" />
            </button>
          </div>
          <Button type="button" size="sm" variant="secondary" disabled={pending || !place.folder || place.folder === NONE} onClick={() => input.current?.click()} title="Ajouter des PDF dans ce dossier">
            {pending ? <Loader2 className="animate-spin" /> : <Upload />} <span className="hidden sm:inline">Ajouter</span>
          </Button>
          <input
            ref={input}
            type="file"
            accept="application/pdf,.pdf,.txt,.md"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) upload(e.target.files, place.folder);
              e.target.value = "";
            }}
          />
        </div>

        {/* Contenu */}
        <div
          className={cn("relative min-h-0 flex-1 overflow-y-auto", over === "main" && "bg-fill")}
          onClick={() => setSelected(new Set())}
          {...dropProps(place.folder && place.folder !== NONE ? place.folder : null, "main")}
        >
          {!items.length ? (
            <div className="grid h-full place-items-center p-8 text-center text-[13px] text-muted">
              {query ? "Aucun fichier ne correspond." : place.folder ? "Dossier vide. Glisse des PDF ici depuis ton ordinateur." : "Aucune branche : importe ton horaire dans l'onglet Horaire."}
            </div>
          ) : view === "icons" ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] content-start gap-1 p-3 sm:p-4">
              {items.map((it) =>
                it.type === "folder" ? (
                  <li key={it.id}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        go(it.target);
                      }}
                      {...dropProps(it.target.sub ? null : it.target.folder, `tile:${it.id}`)}
                      className={cn("flex w-full flex-col items-center gap-1.5 rounded-[10px] p-2 text-center transition-colors hover:bg-fill", over === `tile:${it.id}` && "bg-fill-strong")}
                    >
                      <FolderIcon large />
                      <span className="line-clamp-2 text-[12px] leading-tight">{it.name}</span>
                      <span className="text-[11px] text-faint">{it.count} élément{it.count > 1 ? "s" : ""}</span>
                    </button>
                  </li>
                ) : (
                  <li key={it.doc.id}>
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => dragStart(e, it.doc)}
                      onClick={(e) => click(e, it.doc)}
                      onDoubleClick={() => open(it.doc)}
                      className="group flex w-full flex-col items-center gap-1.5 rounded-[10px] p-2 text-center"
                      title={it.doc.filename}
                    >
                      <span className={cn("rounded-[8px] p-1.5", selected.has(it.doc.id) && "bg-fill-strong")}>
                        <FileIcon name={it.doc.filename} large />
                      </span>
                      <span className={cn("line-clamp-2 break-all rounded-[4px] px-1 text-[12px] leading-tight", selected.has(it.doc.id) && "bg-ink text-ink-text")}>{it.doc.filename}</span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <table className="w-full table-fixed text-[13px]">
              <thead className="sticky top-0 bg-surface text-left text-[11px] text-faint">
                <tr className="border-b border-border">
                  <th className="px-4 py-1.5 font-medium">Nom</th>
                  <th className="hidden w-36 px-2 py-1.5 font-medium md:table-cell">Modifié</th>
                  <th className="hidden w-20 px-2 py-1.5 font-medium sm:table-cell">Taille</th>
                  <th className="hidden w-28 px-2 py-1.5 font-medium lg:table-cell">Source</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) =>
                  it.type === "folder" ? (
                    <tr
                      key={it.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        go(it.target);
                      }}
                      {...dropProps(it.target.sub ? null : it.target.folder, `row:${it.id}`)}
                      className={cn("cursor-default", i % 2 ? "bg-sunken/60" : "", over === `row:${it.id}` ? "bg-fill-strong" : "hover:bg-fill")}
                    >
                      <td className="px-4 py-1.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <FolderIcon />
                          <span className="truncate">{it.name}</span>
                        </span>
                      </td>
                      <td className="hidden px-2 py-1.5 text-muted md:table-cell">—</td>
                      <td className="hidden px-2 py-1.5 text-muted sm:table-cell">{it.count} él.</td>
                      <td className="hidden px-2 py-1.5 text-muted lg:table-cell">Dossier</td>
                    </tr>
                  ) : (
                    <tr
                      key={it.doc.id}
                      draggable
                      onDragStart={(e) => dragStart(e, it.doc)}
                      onClick={(e) => click(e, it.doc)}
                      onDoubleClick={() => open(it.doc)}
                      className={cn("cursor-default", selected.has(it.doc.id) ? "bg-ink text-ink-text" : i % 2 ? "bg-sunken/60" : "")}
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
                  ),
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Barre d'état : la sélection, ou ce que contient le dossier. */}
        <div className="flex min-h-11 flex-wrap items-center gap-2 border-t border-border px-3 py-1.5 text-[12px] text-muted">
          {chosen.length ? (
            <>
              <span className="min-w-0 flex-1 truncate">
                {chosen.length === 1
                  ? [chosen[0].filename, size(chosen[0].size), chosen[0].pages ? `${chosen[0].pages} pages` : null, chosen[0].status === "ready" ? "lu par l'IA" : null].filter(Boolean).join(" · ")
                  : `${chosen.length} fichiers sélectionnés`}
              </span>
              {chosen.length === 1 ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => open(chosen[0])}>
                  Ouvrir
                </Button>
              ) : null}
              <label className="flex items-center gap-1">
                <FolderInput className="size-3.5" />
                <Select
                  value=""
                  aria-label="Déplacer vers"
                  className="h-8 w-40 text-[12px]"
                  onChange={(e) => {
                    if (e.target.value) move([...selected], e.target.value);
                  }}
                >
                  <option value="">Déplacer vers…</option>
                  {folders.map((f) => (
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
              {notice ?? `${items.length} élément${items.length > 1 ? "s" : ""}`}
              {place.folder ? " · glisse des fichiers sur une branche pour les déplacer, ou depuis ton ordinateur pour les ajouter" : ""}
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
