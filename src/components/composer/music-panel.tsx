"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Music2, Pause, Play, Plus, Search, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { createUploadTarget } from "@/app/(panel)/b/[slug]/reseaux/actions";
import { createMusicUpload, deleteMusicTrack, discardUpload, listMusicTracks, saveMusicTrack, type MusicTrack } from "@/app/(panel)/b/[slug]/reseaux/music-actions";
import { Button, Input } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { createUploadClient } from "@/lib/supabase/browser";
import type { AudioMix } from "@/lib/types";
import { VIDEO_MAX_BYTES } from "./client-media";
import type { MediaItem } from "./media-picker";
import { audioDuration, mixMusic } from "./music-mix";

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const pct = (v: number) => `${Math.round(v * 100)} %`;
const titleFromName = (name: string) => name.replace(/\.\w+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 200) || "Musique";

const DEFAULT_MIX = { musicVolume: 0.85, originalVolume: 0, offsetMs: 0, fade: true };

/**
 * Musique sur une vidéo : bibliothèque de morceaux (recherche, écoute), écoute en direct avec la vidéo,
 * volumes, départ dans le morceau et fondus, puis mixage dans le navigateur. La vidéo mixée remplace
 * celle du post (l'originale est gardée pour revenir en arrière) et part telle quelle sur tous les réseaux.
 */
export function MusicPanel({ item, businessId, onChange }: { item: MediaItem; businessId: string; onChange: (patch: Partial<MediaItem>) => void }) {
  const [open, setOpen] = useState(false);
  const [tracks, setTracks] = useState<MusicTrack[] | null>(null);
  const [query, setQuery] = useState("");
  const [trackId, setTrackId] = useState<string | null>(item.audioMix?.trackId ?? null);
  const [mix, setMix] = useState(item.audioMix ? { ...DEFAULT_MIX, ...item.audioMix } : DEFAULT_MIX);
  const [listening, setListening] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "upload" | "mix">(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const synced = useRef<HTMLAudioElement>(null);
  const listen = useRef<HTMLAudioElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const mixed = !!item.sourcePath;
  // Toujours la vidéo d'origine (sans musique) dans l'aperçu en direct.
  const sourceUrl = item.sourceUrl ?? item.previewUrl;
  const sourcePath = item.sourcePath ?? item.storagePath;
  const duration = item.durationMs ?? 0;
  const track = tracks?.find((t) => t.id === trackId) ?? null;
  const trackMs = track?.durationMs ?? 0;
  const maxOffset = trackMs > duration ? trackMs - duration : trackMs;

  useEffect(() => {
    if (!open || tracks) return;
    listMusicTracks()
      .then(setTracks)
      .catch(() => setError("Bibliothèque illisible"));
  }, [open, tracks]);

  // Volumes appliqués en direct à l'aperçu.
  useEffect(() => {
    if (video.current) video.current.volume = mix.originalVolume;
    if (synced.current) synced.current.volume = mix.musicVolume;
  }, [mix.originalVolume, mix.musicVolume, track]);

  // La musique suit la vidéo : lecture, pause, déplacement, et recalage si elle dérive.
  useEffect(() => {
    const v = video.current;
    const a = synced.current;
    if (!v || !a || !track?.url) return;
    const at = () => {
      const t = mix.offsetMs / 1000 + v.currentTime;
      const d = a.duration;
      return Number.isFinite(d) && d > 0 ? t % d : t;
    };
    const sync = () => {
      a.currentTime = at();
    };
    const play = () => {
      listen.current?.pause();
      setListening(null);
      sync();
      void a.play().catch(() => {});
    };
    const pause = () => a.pause();
    const tick = () => {
      if (!v.paused && Math.abs(a.currentTime - at()) > 0.25) sync();
    };
    v.addEventListener("play", play);
    v.addEventListener("pause", pause);
    v.addEventListener("seeked", sync);
    v.addEventListener("timeupdate", tick);
    v.addEventListener("ended", pause);
    if (!v.paused) play();
    return () => {
      v.removeEventListener("play", play);
      v.removeEventListener("pause", pause);
      v.removeEventListener("seeked", sync);
      v.removeEventListener("timeupdate", tick);
      v.removeEventListener("ended", pause);
      a.pause();
    };
  }, [track, mix.offsetMs]);

  function toggleListen(t: MusicTrack) {
    const a = listen.current;
    if (!a || !t.url) return;
    if (listening === t.id) {
      a.pause();
      setListening(null);
      return;
    }
    video.current?.pause();
    a.src = t.url;
    a.currentTime = 0;
    void a.play().catch(() => {});
    setListening(t.id);
  }

  function choose(t: MusicTrack) {
    setTrackId(t.id);
    setMix((m) => ({ ...m, offsetMs: 0 }));
    setError(null);
  }

  async function upload(file: File) {
    setBusy("upload");
    setError(null);
    try {
      const target = await createMusicUpload({ mimeType: file.type, size: file.size });
      if ("error" in target) throw new Error(target.error);
      const { error: uploadError } = await createUploadClient().storage.from("media").uploadToSignedUrl(target.path, target.token, file, { contentType: file.type });
      if (uploadError) throw new Error("Envoi interrompu");
      const res = await saveMusicTrack({
        path: target.path,
        title: titleFromName(file.name),
        artist: null,
        source: null,
        durationMs: await audioDuration(file),
        mimeType: file.type,
      });
      if (!res.track) throw new Error(res.error ?? "Enregistrement impossible");
      setTracks((prev) => [res.track!, ...(prev ?? [])]);
      choose(res.track);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Envoi impossible");
    } finally {
      setBusy(null);
    }
  }

  async function remove(t: MusicTrack) {
    if (!confirm(`Retirer « ${t.title} » de la bibliothèque ?`)) return;
    const res = await deleteMusicTrack(t.id);
    if (res.error) return setError(res.error);
    setTracks((prev) => (prev ?? []).filter((x) => x.id !== t.id));
    if (trackId === t.id) setTrackId(null);
    if (listening === t.id) {
      listen.current?.pause();
      setListening(null);
    }
  }

  async function apply() {
    if (!track?.url || !sourceUrl || !sourcePath) return;
    setBusy("mix");
    setProgress(0);
    setError(null);
    video.current?.pause();
    try {
      const [videoBlob, musicBlob] = await Promise.all([fetch(sourceUrl).then((r) => r.blob()), fetch(track.url).then((r) => r.blob())]);
      const settings: AudioMix = { trackId: track.id, title: track.title, ...mix };
      const file = await mixMusic(videoBlob, musicBlob, settings, setProgress);
      if (file.size > VIDEO_MAX_BYTES * 1.04) throw new Error("Vidéo trop lourde après l'ajout de la musique");
      const target = await createUploadTarget({ businessId, mimeType: file.type, size: file.size });
      if ("error" in target) throw new Error(target.error);
      const { error: uploadError } = await createUploadClient().storage.from("media").uploadToSignedUrl(target.path, target.token, file, { contentType: file.type });
      if (uploadError) throw new Error("Envoi interrompu");
      // Un mixage précédent, jamais enregistré, est remplacé.
      if (mixed && item.storagePath) void discardUpload({ businessId, path: item.storagePath });
      onChange({
        storagePath: target.path,
        previewUrl: URL.createObjectURL(file),
        size: file.size,
        mimeType: file.type,
        sourcePath,
        sourceUrl,
        audioMix: settings,
        muted: false,
      });
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Mixage impossible");
    } finally {
      setBusy(null);
    }
  }

  function removeMusic() {
    if (!mixed || !item.sourcePath) return;
    if (item.storagePath) void discardUpload({ businessId, path: item.storagePath });
    onChange({ storagePath: item.sourcePath, previewUrl: item.sourceUrl ?? null, sourcePath: null, sourceUrl: null, audioMix: null });
  }

  const shown = (tracks ?? []).filter((t) => !query.trim() || `${t.title} ${t.artist ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));

  if (!open) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[14px] bg-fill px-3 py-2.5">
        <Music2 className="size-4 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[13px]">
          {mixed && item.audioMix ? (
            <>
              Musique : <span className="font-medium">{item.audioMix.title}</span>
              <span className="text-muted"> · son d&apos;origine {pct(item.audioMix.originalVolume)}</span>
            </>
          ) : (
            <span className="text-muted">Pas de musique ajoutée</span>
          )}
        </span>
        {mixed ? (
          <button type="button" onClick={removeMusic} className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-text">
            <X className="size-3.5" /> Retirer
          </button>
        ) : null}
        <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)} disabled={item.status !== "ready"}>
          <Music2 /> {mixed ? "Changer la musique" : "Ajouter une musique"}
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-3 flex flex-col gap-4 rounded-[16px] bg-fill p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[14px] font-semibold">
          <Music2 className="size-4" /> Musique
        </span>
        <button type="button" onClick={() => setOpen(false)} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface hover:text-text" aria-label="Fermer">
          <X className="size-4" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-[168px_minmax(0,1fr)]">
        {/* Aperçu en direct : vidéo d'origine + musique synchronisée. */}
        <div className="flex flex-col gap-2">
          <div className="relative mx-auto aspect-[9/16] w-40 overflow-hidden rounded-[12px] bg-black sm:w-full">
            {sourceUrl ? <video ref={video} src={sourceUrl} controls playsInline preload="metadata" className="size-full object-contain" /> : null}
          </div>
          <audio ref={synced} src={track?.url ?? undefined} preload="auto" hidden />
          <p className="text-center text-[11px] text-muted">{track ? "Lance la vidéo pour écouter le mélange" : "Choisis un morceau"}</p>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher dans ma bibliothèque" className="h-9 pl-8" />
            </div>
            <Button type="button" size="sm" variant="secondary" className="h-9" disabled={busy !== null} onClick={() => picker.current?.click()}>
              {busy === "upload" ? <Loader2 className="animate-spin" /> : <Plus />} Importer
            </Button>
            <input
              ref={picker}
              type="file"
              accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/x-wav,audio/ogg,.mp3,.m4a,.wav,.aac,.ogg"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
          </div>

          <ul className="flex max-h-56 flex-col gap-px overflow-y-auto rounded-[12px] bg-surface p-1">
            {tracks === null ? (
              <li className="flex items-center gap-2 px-3 py-3 text-[13px] text-muted">
                <Loader2 className="size-3.5 animate-spin" /> Chargement…
              </li>
            ) : shown.length ? (
              shown.map((t) => (
                <li key={t.id} className={cn("group flex items-center gap-2 rounded-[10px] px-2 py-1.5", trackId === t.id ? "bg-fill" : "hover:bg-fill")}>
                  <button
                    type="button"
                    onClick={() => toggleListen(t)}
                    className="grid size-8 shrink-0 place-items-center rounded-full bg-fill text-text hover:bg-fill-strong"
                    aria-label={listening === t.id ? "Arrêter l'écoute" : `Écouter ${t.title}`}
                  >
                    {listening === t.id ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  </button>
                  <button type="button" onClick={() => choose(t)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[13px] font-medium">{t.title}</span>
                    <span className="block truncate text-[11px] text-muted">
                      {[t.artist, t.durationMs ? clock(t.durationMs) : null, t.source].filter(Boolean).join(" · ") || "Morceau importé"}
                    </span>
                  </button>
                  {trackId === t.id ? <Check className="size-4 shrink-0" /> : null}
                  <button
                    type="button"
                    onClick={() => remove(t)}
                    className="grid size-7 shrink-0 place-items-center rounded-full text-faint opacity-0 transition hover:text-text group-hover:opacity-100 max-sm:opacity-100"
                    aria-label={`Retirer ${t.title}`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))
            ) : (
              <li className="px-3 py-3 text-[13px] text-muted">
                {tracks.length ? "Aucun morceau ne correspond." : "Bibliothèque vide : importe un MP3 ou un M4A pour commencer."}
              </li>
            )}
          </ul>
          <audio ref={listen} hidden onEnded={() => setListening(null)} />
          <p className="text-[11px] leading-relaxed text-muted">
            Musiques libres de droits :{" "}
            <a href="https://pixabay.com/music/" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
              Pixabay Music
            </a>{" "}
            ou la{" "}
            <a href="https://studio.youtube.com/" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
              bibliothèque audio de YouTube Studio
            </a>
            . La bibliothèque musicale d&apos;Instagram et TikTok n&apos;est pas accessible hors de leurs applis.
          </p>

          {track ? (
            <div className="flex flex-col gap-3 rounded-[12px] bg-surface p-3">
              <Slider
                label="Musique"
                icon={<Volume2 className="size-3.5" />}
                value={mix.musicVolume}
                onChange={(v) => setMix((m) => ({ ...m, musicVolume: v }))}
                display={pct(mix.musicVolume)}
              />
              <Slider
                label="Son d'origine"
                icon={mix.originalVolume === 0 ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                value={mix.originalVolume}
                onChange={(v) => setMix((m) => ({ ...m, originalVolume: v }))}
                display={mix.originalVolume === 0 ? "Coupé" : pct(mix.originalVolume)}
              />
              {maxOffset > 500 ? (
                <Slider
                  label="Départ dans le morceau"
                  value={mix.offsetMs}
                  min={0}
                  max={maxOffset}
                  step={250}
                  onChange={(v) => setMix((m) => ({ ...m, offsetMs: v }))}
                  display={clock(mix.offsetMs)}
                />
              ) : null}
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={mix.fade} onChange={(e) => setMix((m) => ({ ...m, fade: e.target.checked }))} className="accent-[var(--ink)]" />
                Fondu au début et à la fin
              </label>
              {trackMs && trackMs - mix.offsetMs < duration ? (
                <p className="text-[11px] text-muted">Le morceau est plus court que la vidéo : il reprendra au début.</p>
              ) : null}
            </div>
          ) : null}

          {error ? <p className="text-[12px] text-danger">{error}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={!track || busy !== null} onClick={apply}>
              {busy === "mix" ? <Loader2 className="animate-spin" /> : <Check />}
              {busy === "mix" ? `Mixage ${Math.round(progress * 100)} %` : "Appliquer à la vidéo"}
            </Button>
            <span className="text-[11px] text-muted">Mixage sur ton appareil, l&apos;image n&apos;est pas recompressée. Vaut pour tous les réseaux.</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Slider({
  label,
  icon,
  value,
  onChange,
  display,
  min = 0,
  max = 1,
  step = 0.05,
}: {
  label: string;
  icon?: React.ReactNode;
  value: number;
  onChange: (v: number) => void;
  display: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex items-center justify-between text-[12px]">
        <span className="flex items-center gap-1.5 text-muted">
          {icon}
          {label}
        </span>
        <span className="tabular font-medium">{display}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--ink)]" />
    </label>
  );
}
