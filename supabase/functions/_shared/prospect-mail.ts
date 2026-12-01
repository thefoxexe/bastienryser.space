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
  m: { to: string; subject: string; text: string; inReplyTo?: string | null; unsubscribeUrl: string },
): Promise<string> {
  const t = transport(box);
  try {
    const info = await t.sendMail({
      from: { name: box.fromName, address: box.email },
      to: m.to,
      subject: m.subject,
      text: m.text,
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

export type Incoming = { uid: number; messageId: string | null; inReplyTo: string | null; references: string[]; from: string; subject: string; text: string; bounce: boolean };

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
        const refs = parsed.references ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references]) : [];
        const subject = parsed.subject ?? "";
        messages.push({
          uid: msg.uid,
          messageId: parsed.messageId ?? null,
          inReplyTo: (parsed.inReplyTo as string | undefined) ?? null,
          references: refs,
          from,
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
