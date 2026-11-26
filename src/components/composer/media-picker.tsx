"use client";

import { useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertCircle, ArrowDownWideNarrow, FileText, GripVertical, ImagePlus, Loader2, Play, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { AudioMix } from "@/lib/types";
import { compareNames, hasNumbering } from "./client-media";

export type MediaItem = {
  key: string;
  status: "uploading" | "ready" | "error";
  error?: string;
  storagePath: string | null;
  kind: "image" | "pdf" | "video";
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  previewUrl: string | null;
  name: string;
  /** Vidéo : durée, couverture (instant ou image importée) et suivi de la préparation. */
  durationMs?: number | null;
  coverMs?: number | null;
  coverPath?: string | null;
  coverUrl?: string | null;
  stage?: "analyse" | "convert" | "upload" | null;
  progress?: number | null;
  note?: string | null;
  muted?: boolean;
  /** Musique mixée : fichier d'origine (sans musique) et réglages du mixage. */
  sourcePath?: string | null;
  sourceUrl?: string | null;
  audioMix?: AudioMix | null;
};

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,video/*";

export function MediaPicker({
  items,
  onChange,
  onFiles,
  notice,
}: {
  items: MediaItem[];
  onChange: (items: MediaItem[]) => void;
  onFiles: (files: File[]) => void;
  /** Message après un tri automatique des fichiers déposés. */
  notice?: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = items.findIndex((i) => i.key === active.id);
    const to = items.findIndex((i) => i.key === over.id);
    onChange(arrayMove(items, from, to));
  }

  // Tri par numéro proposé quand les noms sont numérotés et que l'ordre actuel ne le suit pas
  // (photos ajoutées en plusieurs fois, ou réordonnées à la main).
  const byName = [...items].sort((a, b) => compareNames(a.name, b.name));
  const canSort = items.length > 1 && hasNumbering(items.map((i) => i.name)) && byName.some((m, i) => m.key !== items[i].key);
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      setOver(false);
      onFiles([...e.dataTransfer.files]);
    },
  };

  return (
    <div className="flex flex-col gap-3">
      {items.length > 0 && (canSort || notice) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
          <span>{notice ?? "Les noms des fichiers sont numérotés."}</span>
          {canSort ? (
            <button type="button" onClick={() => onChange(byName)} className="inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 font-medium text-text hover:bg-fill-strong">
              <ArrowDownWideNarrow className="size-3.5" /> Trier par numéro
            </button>
          ) : null}
        </div>
      ) : null}
      {items.length > 0 ? (
        <div {...dropProps} className={cn("rounded-2xl transition-shadow", over && "shadow-[0_0_0_2px_var(--ink)]")}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={items.map((i) => i.key)} strategy={rectSortingStrategy}>
              <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-5">
                {items.map((item, index) => (
                  <SortableTile key={item.key} item={item} index={index} onRemove={() => onChange(items.filter((i) => i.key !== item.key))} />
                ))}
                <li>
                  <button
                    type="button"
                    onClick={() => input.current?.click()}
                    className="grid aspect-[4/5] w-full place-items-center rounded-[14px] bg-fill text-muted transition hover:bg-fill-strong hover:text-text"
                  >
                    <span className="flex flex-col items-center gap-1 text-[12px]">
                      <ImagePlus className="size-5" />
                      Ajouter
                    </span>
                  </button>
                </li>
              </ul>
            </SortableContext>
          </DndContext>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            onFiles([...e.dataTransfer.files]);
          }}
          className={cn(
            "flex flex-col items-center justify-center gap-2 rounded-2xl px-6 py-12 text-center transition-all duration-200",
            over ? "bg-fill-strong shadow-[inset_0_0_0_1.5px_var(--ink)]" : "bg-fill hover:bg-fill-strong",
          )}
        >
          <span className="mb-1 grid size-12 place-items-center rounded-full bg-surface shadow-card">
            <ImagePlus className="size-5 text-text" />
          </span>
          <span className="text-sm font-medium">Dépose tes images ou ta vidéo ici</span>
          <span className="max-w-sm text-[13px] text-muted">
            1 image = post simple, plusieurs = carrousel (4:5 conseillé). Une vidéo = Reel : n&apos;importe quelle taille, même en 4K, elle est convertie automatiquement. PDF pour LinkedIn.
          </span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function SortableTile({ item, index, onRemove }: { item: MediaItem; index: number; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.key });
  const ratio = item.width && item.height ? item.width / item.height : null;
  const offRatio = item.kind === "image" && ratio !== null && Math.abs(ratio - 0.8) > 0.03;

  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("group relative", isDragging && "z-10 opacity-80")}>
      <div
        {...attributes}
        {...listeners}
        className={cn(
          "relative aspect-[4/5] cursor-grab touch-none overflow-hidden rounded-[14px] bg-fill active:cursor-grabbing",
          item.status === "error" && "shadow-[0_0_0_1.5px_var(--danger)]",
          isDragging && "shadow-pop",
        )}
      >
        {item.kind === "image" && item.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.previewUrl} alt="" className="size-full object-cover" draggable={false} />
        ) : item.kind === "video" && item.previewUrl ? (
          <>
            <video src={item.previewUrl} muted playsInline preload="metadata" className="size-full object-cover" />
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
                <Play className="ml-0.5 size-4 fill-current" />
              </span>
            </span>
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-2 text-center text-muted">
            <FileText className="size-7" />
            <span className="line-clamp-2 text-[11px]">{item.name}</span>
          </div>
        )}
        {item.status === "uploading" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/45 backdrop-blur-[1px]">
            <Loader2 className="size-5 animate-spin text-white" />
            {item.stage === "convert" && item.progress != null ? <span className="tabular text-[11px] font-semibold text-white">{Math.round(item.progress * 100)} %</span> : null}
          </div>
        ) : null}
        {item.status === "error" ? (
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-danger px-2 py-1 text-[11px] text-white">
            <AlertCircle className="size-3 shrink-0" />
            <span className="truncate">{item.error ?? "Erreur"}</span>
          </div>
        ) : null}
        <span className="absolute left-1.5 top-1.5 grid h-5 min-w-5 place-items-center rounded-md bg-black/60 px-1 text-[11px] font-semibold text-white">{index + 1}</span>
        <GripVertical className="absolute bottom-1.5 left-1.5 size-4 text-white opacity-0 drop-shadow transition group-hover:opacity-100" />
        {offRatio && item.status === "ready" ? (
          <span
            title={`Ratio ${item.width}×${item.height} : Instagram recadrera. Conseillé 4:5 (1080 × 1350).`}
            className="absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 text-[10px] font-semibold text-white backdrop-blur"
          >
            {item.width}×{item.height}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-ink text-ink-text shadow-pop transition sm:opacity-0 sm:group-hover:opacity-100"
        aria-label="Retirer"
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}
