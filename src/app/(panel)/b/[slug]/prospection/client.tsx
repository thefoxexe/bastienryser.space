"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, Loader2, Mail, Phone, Play, Plus, Send, Star, Trash2, X, Sparkles } from "lucide-react";
import { Button, FormError, FormSuccess, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { Prospect, ProspectMessage, ProspectSearch, ProspectSettings } from "@/lib/prospects";
import {
  addDefaultSearches,
  addSearch,
  approveProspect,
  connectMail,
  connectPlaces,
  deleteSearch,
  markProspect,
  runAgents,
  saveSettings,
  sendReply,
  redraftWithAI,
  toggleSearch,
} from "./actions";

const LANG_LABEL = { fr: "FR", de: "DE", it: "IT" } as const;
const STEP_LABEL = ["Premier e-mail", "Relance 1", "Relance 2"];

// ---------------------------------------------------------------------------
// Validation d'une séquence
// ---------------------------------------------------------------------------

export function ReviewCard({ prospect, messages, slug, followupDays }: { prospect: Prospect; messages: ProspectMessage[]; slug: string; followupDays: number[] }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState(messages.map((m) => ({ id: m.id, subject: m.subject, body: m.body })));
  const [open, setOpen] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [done, setDone] = useState<null | "approved" | "skipped">(null);

  const approve = () =>
    start(async () => {
      setError(null);
      const res = await approveProspect({ prospectId: prospect.id, slug, messages: drafts });
      if (res.error) return setError(res.error);
      setDone("approved");
      router.refresh();
    });
  // Réécriture avec réflexion : seulement quand tu le demandes (un appel un peu plus cher que d'habitude).
  const [rewriting, setRewriting] = useState(false);
  const rewrite = async () => {
    setError(null);
    setRewriting(true);
    const res = await redraftWithAI({ prospectId: prospect.id, slug }).catch(() => ({ error: "Panel mis à jour : recharge la page." }));
    setRewriting(false);
    if ("error" in res && res.error) return setError(res.error);
    if ("emails" in res && res.emails) {
      const emails = res.emails;
      setDrafts((prev) => prev.map((x, i) => (emails[i] ? { ...x, subject: emails[i].subject, body: emails[i].body } : x)));
    }
  };
  const skip = () =>
    start(async () => {
      await markProspect({ prospectId: prospect.id, slug, status: "skipped" });
      setDone("skipped");
      router.refresh();
    });

  if (done) {
    return (
      <div className="flex items-center gap-2 rounded-[16px] bg-fill px-4 py-3 text-[13px] text-muted">
        {done === "approved" ? <Check className="size-4 text-glow" /> : <X className="size-4" />}
        {prospect.name} : {done === "approved" ? "validé, le premier e-mail part au prochain passage (heures de bureau)." : "écarté."}
      </div>
    );
  }

  const d = drafts[open];
  return (
    <div className="flex flex-col gap-4 rounded-[18px] bg-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-[16px] font-semibold">
              {prospect.name}
              {prospect.segment === "fiduciaire" ? <span className="rounded-full bg-fill px-2 py-0.5 text-[11px] font-medium text-muted">Fiduciaire · Chloé</span> : null}
            </h3>
            <span className="rounded-full bg-fill px-2 py-0.5 text-[11px] font-medium text-muted">{LANG_LABEL[prospect.language]}</span>
            {prospect.score !== null ? <span className="tabular rounded-full bg-fill px-2 py-0.5 text-[11px] font-medium">{prospect.score}/100</span> : null}
          </div>
          <p className="mt-0.5 text-[13px] text-muted">
            {[prospect.category, prospect.city].filter(Boolean).join(" · ")}
            {prospect.rating ? (
              <span className="ml-2 inline-flex items-center gap-0.5">
                <Star className="size-3" /> {prospect.rating} ({prospect.reviews ?? 0})
              </span>
            ) : null}
          </p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted">
            {prospect.email ? (
              <span className="inline-flex items-center gap-1">
                <Mail className="size-3" /> {prospect.email}
              </span>
            ) : null}
            {prospect.website ? (
              <a href={prospect.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-text">
                <ExternalLink className="size-3" /> {prospect.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
              </a>
            ) : null}
          </p>
        </div>
      </div>
      {prospect.summary || prospect.angle ? (
        <div className="rounded-[12px] bg-fill px-3 py-2.5 text-[13px]">
          {prospect.summary ? <p>{prospect.summary}</p> : null}
          {prospect.angle ? <p className="mt-1 text-muted">Angle : {prospect.angle}</p> : null}
        </div>
      ) : null}

      <div className="flex gap-0.5 self-start rounded-[10px] bg-fill p-[3px]">
        {drafts.map((m, i) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setOpen(i)}
            className={cn("rounded-[8px] px-3 py-1 text-[12px] font-medium transition", i === open ? "bg-surface shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-text")}
          >
            {STEP_LABEL[messages[i]?.step ?? i] ?? `Message ${i + 1}`}
            {i > 0 && followupDays[i - 1] ? <span className="ml-1 text-faint">J+{followupDays[i - 1]}</span> : null}
          </button>
        ))}
      </div>
      {d ? (
        <div className="flex flex-col gap-2">
          <Input
            value={d.subject}
            disabled={open > 0}
            onChange={(e) => setDrafts((prev) => prev.map((x, i) => (i === open ? { ...x, subject: e.target.value } : x)))}
            aria-label="Objet"
            className="h-9 font-medium"
          />
          {open > 0 ? <p className="text-[11px] text-muted">Les relances partent en réponse au premier e-mail (même fil, objet « Re: »).</p> : null}
          <Textarea
            value={d.body}
            onChange={(e) => setDrafts((prev) => prev.map((x, i) => (i === open ? { ...x, body: e.target.value } : x)))}
            className="min-h-44 text-[14px] leading-relaxed"
            aria-label="Message"
          />
          <p className="text-[11px] text-muted">Ta signature et le lien « ne plus me contacter » sont ajoutés automatiquement.</p>
        </div>
      ) : null}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={approve} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Send />} Valider la séquence
        </Button>
        <Button type="button" variant="secondary" onClick={rewrite} disabled={pending || rewriting} title="Salma réfléchit avant de réécrire : plus soigné, un peu plus cher">
          {rewriting ? <Loader2 className="animate-spin" /> : <Sparkles />} {rewriting ? "Réécriture…" : "Réécrire avec réflexion"}
        </Button>
        <Button type="button" variant="ghost" onClick={skip} disabled={pending || rewriting}>
          <X /> Écarter
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lancer les agents à la main
// ---------------------------------------------------------------------------

const REPORT_LABEL: Record<string, string> = {
  replies: "réponses lues",
  sent: "e-mails envoyés",
  found: "entreprises trouvées",
  drafted: "séquences rédigées",
  inbox_error: "boîte mail",
  discover_error: "Google Maps",
};

export function RunButton({ businessId, slug, step, label }: { businessId: string; slug: string; step?: "discover" | "analyse" | "send" | "inbox"; label: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setMsg(null);
            const res = await runAgents({ businessId, slug, step });
            if (res.error) return setMsg(res.error);
            const parts = Object.entries(res.report ?? {}).map(([k, v]) => (typeof v === "number" ? `${v} ${REPORT_LABEL[k] ?? k}` : `${REPORT_LABEL[k] ?? k} : ${v}`));
            setMsg(parts.length ? parts.join(" · ") : "Rien à faire pour le moment.");
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <Play />} {label}
      </Button>
      {msg ? <span className="text-[12px] text-muted">{msg}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Classement manuel et réponse
// ---------------------------------------------------------------------------

export function MarkButtons({ prospectId, slug, compact }: { prospectId: string; slug: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const mark = (status: "interested" | "not_interested" | "customer" | "unsubscribed" | "skipped") =>
    start(async () => {
      await markProspect({ prospectId, slug, status });
      router.refresh();
    });
  const items: [Parameters<typeof mark>[0], string][] = [
    ["interested", "Intéressé"],
    ["customer", "Devenu client"],
    ["not_interested", "Pas intéressé"],
    ["unsubscribed", "Ne plus contacter"],
  ];
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map(([s, label]) => (
        <button
          key={s}
          type="button"
          disabled={pending}
          onClick={() => mark(s)}
          className={cn("rounded-full bg-fill font-medium transition hover:bg-fill-strong disabled:opacity-50", compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-[12px]")}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function ReplyForm({ prospectId, slug, suggestion }: { prospectId: string; slug: string; suggestion: string }) {
  const router = useRouter();
  const [body, setBody] = useState(suggestion);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} className="min-h-32" placeholder="Ta réponse…" />
      <FormError message={error} />
      {sent ? <FormSuccess message="Réponse envoyée." /> : null}
      <Button
        type="button"
        className="self-start"
        disabled={pending || !body.trim()}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await sendReply({ prospectId, slug, body });
            if (res.error) return setError(res.error);
            setSent(true);
            setBody("");
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <Send />} Envoyer la réponse
      </Button>
    </div>
  );
}

export function CallLink({ phone }: { phone: string }) {
  return (
    <a href={`tel:${phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-ink-text">
      <Phone className="size-3.5" /> {phone}
    </a>
  );
}

// ---------------------------------------------------------------------------
// Recherches
// ---------------------------------------------------------------------------

export function AddSearchForm({ businessId, slug }: { businessId: string; slug: string }) {
  const [state, action, pending] = useActionState(addSearch, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="businessId" value={businessId} />
      <input type="hidden" name="slug" value={slug} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input name="query" required placeholder="ex. menuisier Lausanne, Elektriker Bern" className="min-w-0 flex-1" />
        <Select name="language" defaultValue="fr" className="sm:w-40" aria-label="Langue des e-mails">
          <option value="fr">Français</option>
          <option value="de">Allemand</option>
          <option value="it">Italien</option>
        </Select>
        <Button type="submit" disabled={pending} className="shrink-0">
          {pending ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
        </Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}

export function DefaultSearches({ businessId, slug }: { businessId: string; slug: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await addDefaultSearches({ businessId, slug });
            setMsg(res.error ?? `Liste automatique à jour : ${res.added} recherches métier × ville en Suisse romande.`);
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <Plus />} Régénérer la liste automatique
      </Button>
      {msg ? <span className="text-[12px] text-muted">{msg}</span> : null}
    </div>
  );
}

export function SearchRow({ search, slug }: { search: ProspectSearch; slug: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <span className="w-7 shrink-0 text-[11px] font-medium text-muted">{LANG_LABEL[search.language]}</span>
      <span className={cn("min-w-0 flex-1 truncate text-[14px]", !search.enabled && "text-faint line-through")}>{search.query}</span>
      <span className="tabular hidden text-[12px] text-muted sm:inline">
        {search.found} trouvée{search.found > 1 ? "s" : ""}
        {search.exhausted ? " · terminée" : search.last_run_at ? "" : " · pas encore lancée"}
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await toggleSearch({ id: search.id, slug, enabled: !search.enabled });
            router.refresh();
          })
        }
        className="rounded-full bg-fill px-2.5 py-1 text-[11px] font-medium hover:bg-fill-strong"
      >
        {search.enabled ? "Pause" : "Reprendre"}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await deleteSearch({ id: search.id, slug });
            router.refresh();
          })
        }
        className="grid size-7 place-items-center rounded-full text-faint hover:text-text"
        aria-label={`Supprimer ${search.query}`}
      >
        <Trash2 className="size-3.5" />
      </button>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

export function SettingsForm({ settings, slug }: { settings: ProspectSettings; slug: string }) {
  const [state, action, pending] = useActionState(saveSettings, {});
  const [followups, setFollowups] = useState(Math.min(2, settings.followup_days.length));
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="businessId" value={settings.business_id} />
      <input type="hidden" name="slug" value={slug} />
      <label className="flex items-center gap-2.5 text-[14px] font-medium">
        <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="size-4 accent-[var(--ink)]" />
        Agents actifs (recherche, rédaction, envoi et lecture des réponses toutes les 10 minutes)
      </label>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="p-pitch" className="text-[13px] font-medium">
          Ce que tu proposes (le but des e-mails)
        </label>
        <Textarea
          id="p-pitch"
          name="pitch"
          defaultValue={settings.pitch}
          maxLength={4000}
          className="min-h-32"
          placeholder="Donner envie d'aller voir la démo en ligne et de s'inscrire à l'essai gratuit ; mettre en avant les devis dictés sur le chantier et la facture QR."
        />
        <p className="text-[12px] text-muted">
          Le message que tu veux faire passer et ce que tu demandes au prospect (voir la démo, s&apos;inscrire à l&apos;essai). Les faits sur le produit (fonctionnalités, prix, offres) sont dans la fiche produit : la commerciale combine les deux pour chaque entreprise.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="p-demo" className="text-[13px] font-medium">
          Lien de la démo
        </label>
        <Input id="p-demo" name="demoUrl" type="url" defaultValue={settings.demo_url ?? ""} placeholder="https://demo.cantia.ch" />
        <p className="text-[12px] text-muted">Mis dans chaque e-mail : le prospect regarde la démo et s&apos;inscrit seul, sans appel ni rendez-vous.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="p-sig" className="text-[13px] font-medium">
          Signature texte
        </label>
        <Textarea id="p-sig" name="signature" defaultValue={settings.signature} maxLength={1000} className="min-h-20" placeholder={"L'équipe Cantia\ncantia.ch · +41 …"} />
        <p className="text-[12px] text-muted">Utilisée dans la version texte des e-mails (et partout si tu ne mets pas de signature HTML).</p>
      </div>
      <SignatureHtmlField initial={settings.signature_html} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="p-mode" className="text-[13px] font-medium">
            Envoi
          </label>
          <Select id="p-mode" name="mode" defaultValue={settings.mode}>
            <option value="review">Je valide chaque séquence</option>
            <option value="auto">Automatique (sans validation)</option>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="p-limit" className="text-[13px] font-medium">
            E-mails par jour au plus
          </label>
          <Input id="p-limit" name="dailyLimit" type="number" min={1} max={60} defaultValue={settings.daily_limit} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="p-fu" className="text-[13px] font-medium">
            Relances
          </label>
          <Select id="p-fu" name="followups" value={followups} onChange={(e) => setFollowups(Number(e.target.value))}>
            <option value={0}>Aucune</option>
            <option value={1}>1 relance</option>
            <option value={2}>2 relances</option>
          </Select>
        </div>
        <div className="flex gap-3">
          <div className={cn("flex flex-1 flex-col gap-1.5", followups < 1 && "opacity-40")}>
            <label htmlFor="p-f1" className="text-[13px] font-medium">
              Relance 1 (jours)
            </label>
            <Input id="p-f1" name="followup1" type="number" min={1} max={30} defaultValue={settings.followup_days[0] ?? 4} disabled={followups < 1} />
          </div>
          <div className={cn("flex flex-1 flex-col gap-1.5", followups < 2 && "opacity-40")}>
            <label htmlFor="p-f2" className="text-[13px] font-medium">
              Relance 2 (jours)
            </label>
            <Input id="p-f2" name="followup2" type="number" min={2} max={45} defaultValue={settings.followup_days[1] ?? 9} disabled={followups < 2} />
          </div>
        </div>
      </div>
      <p className="text-[12px] text-muted">
        Envois du lundi au vendredi, de 8 h à 17 h 30, espacés. Une nouvelle boîte doit monter doucement : commence vers 15 par jour la première semaine.
      </p>
      <FormError message={state.error} />
      {state.ok ? <FormSuccess message="Enregistré." /> : null}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" /> : null} Enregistrer
      </Button>
    </form>
  );
}

function SignatureHtmlField({ initial }: { initial: string }) {
  const [html, setHtml] = useState(initial);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="p-sig-html" className="text-[13px] font-medium">
        Signature HTML (facultatif)
      </label>
      <Textarea
        id="p-sig-html"
        name="signatureHtml"
        value={html}
        onChange={(e) => setHtml(e.target.value)}
        maxLength={20000}
        className="min-h-28 font-mono text-[12px]"
        placeholder='<table style="font-family:Arial;font-size:13px">…</table>'
      />
      <p className="text-[12px] text-muted">
        Colle le code HTML de ta signature (générateur de signature, styles en ligne). Les e-mails partent alors en HTML sobre avec cette signature, et en texte pour les messageries qui n&apos;affichent pas le HTML. Les images doivent être hébergées en ligne (adresse https).
      </p>
      {html.trim() ? (
        <div className="overflow-hidden rounded-[12px] bg-white p-3 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-[#8a8f94]">Aperçu</p>
          <iframe title="Aperçu de la signature" sandbox="" srcDoc={`<!doctype html><html><body style="margin:0;font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#1d1d1f">${html}</body></html>`} className="h-40 w-full bg-white" />
        </div>
      ) : null}
    </div>
  );
}

export function PlacesForm({ settings, slug }: { settings: ProspectSettings; slug: string }) {
  const [state, action, pending] = useActionState(connectPlaces, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="businessId" value={settings.business_id} />
      <input type="hidden" name="slug" value={slug} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input name="key" type="password" required autoComplete="off" placeholder={settings.places_connected ? "Clé enregistrée — en coller une autre pour la remplacer" : "Clé d'API Google Maps (Places API New)"} className="min-w-0 flex-1" />
        <Button type="submit" disabled={pending} className="shrink-0">
          {pending ? <Loader2 className="animate-spin" /> : null} {settings.places_connected ? "Remplacer" : "Connecter"}
        </Button>
      </div>
      <FormError message={state.error} />
      {state.ok ? <FormSuccess message="Clé vérifiée auprès de Google et rangée dans le coffre." /> : null}
    </form>
  );
}

const PRESETS = {
  google: { label: "Google Workspace", smtpHost: "smtp.gmail.com", imapHost: "imap.gmail.com" },
  infomaniak: { label: "Infomaniak", smtpHost: "mail.infomaniak.com", imapHost: "mail.infomaniak.com" },
  other: { label: "Autre", smtpHost: "", imapHost: "" },
} as const;

export function MailForm({ settings, slug }: { settings: ProspectSettings; slug: string }) {
  const [state, action, pending] = useActionState(connectMail, {});
  const initial = settings.smtp_host === PRESETS.google.smtpHost ? "google" : settings.smtp_host === PRESETS.infomaniak.smtpHost ? "infomaniak" : settings.smtp_host ? "other" : "google";
  const [preset, setPreset] = useState<keyof typeof PRESETS>(initial);
  const [smtpHost, setSmtpHost] = useState(settings.smtp_host ?? PRESETS[initial].smtpHost);
  const [imapHost, setImapHost] = useState(settings.imap_host ?? PRESETS[initial].imapHost);
  const choose = (p: keyof typeof PRESETS) => {
    setPreset(p);
    if (p !== "other") {
      setSmtpHost(PRESETS[p].smtpHost);
      setImapHost(PRESETS[p].imapHost);
    }
  };
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="businessId" value={settings.business_id} />
      <input type="hidden" name="slug" value={slug} />
      <div className="flex gap-0.5 self-start rounded-[10px] bg-fill p-[3px]">
        {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => choose(p)}
            className={cn("rounded-[8px] px-3 py-1 text-[12px] font-medium transition", p === preset ? "bg-surface shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-text")}
          >
            {PRESETS[p].label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input name="email" type="email" required defaultValue={settings.mail_email ?? ""} placeholder="bastien@getcantia.ch" aria-label="Adresse d'envoi" />
        <Input name="fromName" defaultValue={settings.mail_from_name ?? ""} placeholder="Nom affiché (ex. Bastien de Cantia)" aria-label="Nom affiché" />
        <Input name="username" defaultValue={settings.mail_username ?? ""} placeholder="Identifiant (vide = l'adresse)" aria-label="Identifiant" />
        <Input
          name="password"
          type="password"
          autoComplete="new-password"
          required={settings.mail_status !== "connected"}
          placeholder={settings.mail_status === "connected" ? "Mot de passe enregistré (laisser vide)" : preset === "google" ? "Mot de passe d'application Google" : "Mot de passe"}
          aria-label="Mot de passe"
        />
        <div className="flex gap-2">
          <Input name="smtpHost" required value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="Serveur SMTP" aria-label="Serveur SMTP" className="min-w-0" />
          <Input name="smtpPort" type="number" defaultValue={settings.smtp_port ?? 465} className="w-24" aria-label="Port SMTP" />
        </div>
        <div className="flex gap-2">
          <Input name="imapHost" required value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="Serveur IMAP" aria-label="Serveur IMAP" className="min-w-0" />
          <Input name="imapPort" type="number" defaultValue={settings.imap_port ?? 993} className="w-24" aria-label="Port IMAP" />
        </div>
      </div>
      {preset === "google" ? (
        <p className="text-[12px] text-muted">
          Google : active la validation en deux étapes sur ce compte, puis crée un « mot de passe d&apos;application » (myaccount.google.com → Sécurité). Port SMTP 465.
        </p>
      ) : null}
      <FormError message={state.error ?? (settings.mail_status === "error" ? settings.mail_error : null)} />
      {state.ok ? <FormSuccess message="Envoi et lecture vérifiés : la boîte est connectée." /> : null}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" /> : null} {settings.mail_status === "connected" ? "Mettre à jour" : "Tester et connecter"}
      </Button>
    </form>
  );
}
