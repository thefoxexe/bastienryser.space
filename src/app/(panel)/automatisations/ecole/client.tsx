"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, FileUp, Loader2, RotateCw, Trash2 } from "lucide-react";
import { Button, FormError, FormSuccess, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { EXAM_KINDS } from "@/lib/school-shared";
import { createUploadClient } from "@/lib/supabase/browser";
import { connectCyberlearn, deleteDoc, mapCyberlearn, prepareDocUpload, prepareExam, readDocsNow, recordDoc, retryDocs, syncCyberlearn, type FormState } from "./actions";

/** Un bouton qui lance une action et affiche son résultat. */
export function RunAction({ run, label, disabled, icon = true }: { run: () => Promise<FormState>; label: string; disabled?: boolean; icon?: boolean }) {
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
        {pending ? <Loader2 className="animate-spin" /> : icon ? <RotateCw /> : null} {label}
      </Button>
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </div>
  );
}

export function SyncCyberlearnButton({ disabled }: { disabled?: boolean }) {
  return <RunAction run={syncCyberlearn} label="Synchroniser maintenant" disabled={disabled} />;
}

export function ReadNowButton() {
  return <RunAction run={readDocsNow} label="Lire les fichiers en attente" />;
}

export function RetryErrorsButton() {
  return <RunAction run={() => retryDocs()} label="Relire les erreurs" />;
}

// ---------------------------------------------------------------------------
// Cyberlearn
// ---------------------------------------------------------------------------

export function CyberlearnForm({ connected }: { connected: boolean }) {
  const [state, action, pending] = useActionState(connectCyberlearn, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <Textarea name="key" required rows={3} autoComplete="off" spellCheck={false} placeholder={connected ? "Connecté — colle un nouveau lien pour remplacer le jeton" : "moodlemobile://token=…"} className="font-mono text-[12px]" />
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" /> : null} {connected ? "Remplacer" : "Connecter Cyberlearn"}
      </Button>
      <FormError message={state.error} />
      <FormSuccess message={state.ok ? state.message : null} />
    </form>
  );
}

export function CopyLink({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <Input readOnly value={value} className="min-w-0 flex-1 font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? <Check /> : <Copy />} Copier
      </Button>
    </div>
  );
}

/** Le cours de l'horaire où vont les fichiers d'un cours Cyberlearn. */
export function MapSelect({ id, value, courses }: { id: number; value: string; courses: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Select
        defaultValue={value}
        disabled={pending}
        aria-label="Branche"
        className="w-full sm:w-56"
        onChange={(e) => {
          const v = e.target.value;
          start(async () => {
            const res = await mapCyberlearn(id, v);
            setError(res.error ?? null);
            router.refresh();
          });
        }}
      >
        <option value="">Pas relié</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value="ignore">Ignorer ce cours</option>
      </Select>
      <FormError message={error} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

/** Dépôt de PDF : glisser-déposer ou choisir, dans une branche ; lus aussitôt après l'envoi. */
export function DocDrop({ courses, courseId }: { courses: { id: string; name: string }[]; courseId?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [course, setCourse] = useState(courseId ?? courses[0]?.id ?? "");
  const [over, setOver] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const upload = (list: FileList | File[] | null) =>
    start(async () => {
      setError(null);
      setDone(null);
      if (!course) return setError("Choisis d'abord une branche.");
      let sent = 0;
      for (const file of Array.from(list ?? [])) {
        const prep = await prepareDocUpload({ courseId: course, name: file.name, size: file.size });
        if ("error" in prep) {
          setError(prep.error ?? "Envoi impossible.");
          continue;
        }
        const { error: upErr } = await createUploadClient().storage.from("course-docs").uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "application/pdf" });
        if (upErr) {
          setError(`Envoi de ${file.name} impossible.`);
          continue;
        }
        const rec = await recordDoc({ courseId: course, path: prep.path, name: file.name, size: file.size, mime: file.type });
        if (rec.error) setError(rec.error);
        else sent++;
      }
      if (sent) {
        await readDocsNow();
        setDone(`${sent} fichier${sent > 1 ? "s" : ""} envoyé${sent > 1 ? "s" : ""} : lecture en cours.`);
      }
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-2">
      {!courseId ? (
        <Select value={course} onChange={(e) => setCourse(e.target.value)} aria-label="Branche" className="sm:w-72">
          {courses.length ? null : <option value="">Aucune branche : importe ton horaire</option>}
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      ) : null}
      <button
        type="button"
        disabled={pending || !course}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          upload(e.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-1.5 rounded-[16px] border border-dashed border-border-strong px-4 py-6 text-center text-[13px] text-muted transition-colors hover:bg-fill disabled:opacity-50",
          over && "bg-fill text-text",
        )}
      >
        {pending ? <Loader2 className="size-5 animate-spin" /> : <FileUp className="size-5" />}
        <span className="font-medium text-text">{pending ? "Envoi…" : "Dépose tes PDF ici"}</span>
        <span>ou clique pour choisir · 40 Mo max par fichier</span>
      </button>
      <input ref={input} type="file" accept="application/pdf,.pdf,.txt,.md" multiple hidden onChange={(e) => upload(e.target.files)} />
      <FormError message={error} />
      <FormSuccess message={done} />
    </div>
  );
}

export function DocActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<FormState>, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    start(async () => {
      await fn().catch(() => null);
      router.refresh();
    });
  };
  return (
    <div className="flex shrink-0 items-center">
      {status === "error" ? (
        <button type="button" disabled={pending} onClick={() => run(() => retryDocs(id))} className="grid size-8 place-items-center rounded-full text-faint hover:bg-fill-strong hover:text-text" aria-label="Relire">
          {pending ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />}
        </button>
      ) : null}
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => deleteDoc(id), "Retirer ce fichier ? L'IA ne s'en servira plus.")}
        className="grid size-8 place-items-center rounded-full text-faint hover:bg-fill-strong hover:text-danger"
        aria-label="Retirer"
      >
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Préparer un examen
// ---------------------------------------------------------------------------

export function ExamForm({ courseId, disabled }: { courseId: string; disabled?: boolean }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(async (prev: FormState, fd: FormData) => {
    const res = await prepareExam(prev, fd);
    router.refresh();
    return res;
  }, {});
  const [kind, setKind] = useState(EXAM_KINDS[0].id);
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="course" value={courseId} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Type" className="sm:w-56">
          {EXAM_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </Select>
        <Input name="focus" maxLength={300} placeholder="Sujet à cibler (facultatif), ex. chapitres 3 à 5" className="min-w-0 flex-1" />
        <Button type="submit" disabled={pending || disabled} className="shrink-0">
          {pending ? <Loader2 className="animate-spin" /> : null} Préparer
        </Button>
      </div>
      <p className="text-[12px] text-faint">{EXAM_KINDS.find((k) => k.id === kind)?.hint}</p>
      <FormError message={state.error} />
      <FormSuccess message={state.ok ? state.message : null} />
    </form>
  );
}
