// Boîte mail de prospection : envoi par SMTP (port 465, TLS) et lecture des réponses par IMAP (port 993).
// Supabase bloque les ports 25 et 587 en sortie : on passe toujours par les ports chiffrés.
import nodemailer from "npm:nodemailer@6.10.1";
import { ImapFlow } from "npm:imapflow@1.0.191";
import { simpleParser } from "npm:mailparser@3.7.4";

export type MailBox = {
  email: string;
  fromName: string;
  username: string;
  password: string;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
};

type Transport = { sendMail: (m: Record<string, unknown>) => Promise<{ messageId?: string }>; verify: () => Promise<unknown>; close: () => void };

function transport(box: MailBox): Transport {
  return (nodemailer as unknown as { createTransport: (o: Record<string, unknown>) => Transport }).createTransport({
    host: box.smtpHost,
    port: box.smtpPort,
    secure: box.smtpPort === 465,
    auth: { user: box.username, pass: box.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

function imap(box: MailBox) {
  return new ImapFlow({
    host: box.imapHost,
    port: box.imapPort,
    secure: true,
    auth: { user: box.username, pass: box.password },
    logger: false,
    socketTimeout: 30_000,
  });
}

/** Vérifie l'envoi et la lecture ; renvoie un message clair en cas d'échec. */
export async function testMailBox(box: MailBox): Promise<string | null> {
  if ([25, 587].includes(box.smtpPort)) return "Utilise le port SMTP 465 (les ports 25 et 587 sont bloqués par Supabase).";
  const t = transport(box);
  try {
    await t.verify();
  } catch (e) {
    return `Envoi (SMTP) refusé : ${e instanceof Error ? e.message : "erreur"}`;
  } finally {
    t.close();
  }
  const client = imap(box);
  try {
    await client.connect();
    await client.mailboxOpen("INBOX");
  } catch (e) {
    return `Lecture (IMAP) refusée : ${e instanceof Error ? e.message : "erreur"}`;
  } finally {
    await client.logout().catch(() => {});
  }
  return null;
}

export async function sendMail(
  box: MailBox,
  m: { to: string; subject: string; text: string; html?: string | null; inReplyTo?: string | null; unsubscribeUrl: string },
): Promise<string> {
  const t = transport(box);
  try {
    const info = await t.sendMail({
      from: { name: box.fromName, address: box.email },
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html ? { html: m.html } : {}),
      ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: [m.inReplyTo] } : {}),
      // Désinscription en un clic reconnue par Gmail et Outlook.
      list: { unsubscribe: { url: m.unsubscribeUrl, comment: "Ne plus recevoir de message" } },
      headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    return info.messageId ?? "";
  } finally {
    t.close();
  }
}

export type Incoming = { uid: number; messageId: string | null; inReplyTo: string | null; references: string[]; from: string; fromName: string | null; subject: string; text: string; bounce: boolean };

/** Messages reçus depuis le dernier passage (au plus 40), du plus ancien au plus récent. */
export async function fetchReplies(box: MailBox, sinceUid: number | null): Promise<{ messages: Incoming[]; lastUid: number | null }> {
  const client = imap(box);
  await client.connect();
  const messages: Incoming[] = [];
  let lastUid = sinceUid;
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const status = client.mailbox && typeof client.mailbox === "object" ? client.mailbox : null;
      const next = Number((status as { uidNext?: number } | null)?.uidNext ?? 1);
      // Premier passage : on part de maintenant, sans relire l'historique de la boîte.
      if (sinceUid === null) return { messages, lastUid: Math.max(0, next - 1) };
      if (next - 1 <= sinceUid) return { messages, lastUid: sinceUid };
      const range = `${sinceUid + 1}:*`;
      for await (const msg of client.fetch(range, { uid: true, source: true }, { uid: true })) {
        if (msg.uid <= sinceUid || !msg.source) continue;
        const parsed = await simpleParser(msg.source as Uint8Array);
        const from = (parsed.from?.value?.[0]?.address ?? "").toLowerCase();
        const fromName = parsed.from?.value?.[0]?.name || null;
        const refs = parsed.references ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references]) : [];
        const subject = parsed.subject ?? "";
        messages.push({
          uid: msg.uid,
          messageId: parsed.messageId ?? null,
          inReplyTo: (parsed.inReplyTo as string | undefined) ?? null,
          references: refs,
          from,
          fromName,
          subject,
          text: stripQuoted(parsed.text ?? ""),
          bounce: /mailer-daemon|postmaster/i.test(from) || /undeliver|delivery status|non remis|unzustellbar|zustellung|returned mail|failure notice/i.test(subject),
        });
        lastUid = Math.max(lastUid ?? 0, msg.uid);
        if (messages.length >= 40) break;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return { messages, lastUid };
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Version HTML d'un e-mail : le texte tel quel (paragraphes), la signature HTML de l'utilisateur,
 * puis la ligne de désinscription en petit. Mise en page sobre, comme un e-mail écrit à la main.
 */
/** Adresses de site écrites dans le texte (https://cantia.ch, cantia.ch/…) rendues cliquables. */
function linkify(escaped: string) {
  return escaped.replace(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<]*)?)/gi, (m, url: string, offset: number, all: string) => {
    if (all[offset - 1] === "@" || /@/.test(url)) return m;
    const clean = url.replace(/[.,;:!?)]+$/, "");
    const tail = url.slice(clean.length);
    const href = clean.startsWith("http") ? clean : `https://${clean}`;
    return `<a href="${href}" style="color:#1d1d1f">${clean}</a>${tail}`;
  });
}

export function htmlEmail(body: string, signatureHtml: string, stop: { label: string; url: string } | null) {
  const paragraphs = body
    .trim()
    .split(/\n{2,}/)
    .map((para) => `<p style="margin:0 0 14px">${linkify(esc(para)).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const unsub = stop
    ? `<p style="margin:22px 0 0;font-size:11px;color:#8a8f94"><a href="${esc(stop.url)}" style="color:#8a8f94">${esc(stop.label.replace(/\s*:\s*$/, ""))}</a></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0"><div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1d1d1f;max-width:600px">${paragraphs}<div style="margin-top:18px">${signatureHtml}</div>${unsub}</div></body></html>`;
}

/** Texte brut tiré d'une signature HTML (pour la version texte de l'e-mail). */
export function htmlToText(html: string) {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** Retire la partie citée (« Le … a écrit : », lignes en >) pour ne garder que la réponse. */
function stripQuoted(text: string) {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    if (/^(le .+ a écrit|on .+ wrote|am .+ schrieb|il .+ ha scritto|-----\s*original|de\s*:\s|von\s*:\s|from\s*:\s)/i.test(line.trim())) break;
    if (line.trim().startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim().slice(0, 8000);
}
