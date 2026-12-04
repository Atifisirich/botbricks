import nodemailer from "nodemailer";

export interface MailMessage {
  to: string[]; subject: string; text: string; html?: string;
  attachments?: { filename: string; contentType: string; content: Uint8Array }[];
}
/** Tiny seam so jobs never depend on a mail vendor. */
export interface Mailer { send(m: MailMessage): Promise<void> }

/** Dev/no-config mailer: logs the subject and recipients (never the body) and succeeds. */
export class ConsoleMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private log: (m: string) => void = console.log, private keep = false) {}
  async send(m: MailMessage) { if (this.keep) this.sent.push(m); this.log(`[mail:console] to=${m.to.join(",")} subject=${JSON.stringify(m.subject)}${m.attachments?.length ? ` attachments=${m.attachments.length}` : ""}`); }
}

export interface SmtpEnv { url?: string; host?: string; port: number; user?: string; pass?: string; secure: boolean; from: string }
/** SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465) or SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS, plus MAIL_FROM. Works with any SMTP provider (Resend, SES, Zoho, ...). */
export function smtpEnv(e: Record<string, string | undefined> = process.env): SmtpEnv | null {
  const from = e.MAIL_FROM || ""; if (!from) return null;
  if (!e.SMTP_URL && !e.SMTP_HOST) return null;
  const port = Number(e.SMTP_PORT || "587");
  return { url: e.SMTP_URL || undefined, host: e.SMTP_HOST || undefined, port, user: e.SMTP_USER || undefined, pass: e.SMTP_PASS || undefined, secure: e.SMTP_SECURE ? e.SMTP_SECURE === "true" : port === 465, from };
}
export class SmtpMailer implements Mailer {
  private t: { sendMail(o: unknown): Promise<unknown> };
  constructor(private cfg: SmtpEnv, transport?: { sendMail(o: unknown): Promise<unknown> }) {
    this.t = transport ?? (cfg.url ? nodemailer.createTransport(cfg.url) : nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined }));
  }
  async send(m: MailMessage) {
    await this.t.sendMail({ from: this.cfg.from, to: m.to, subject: m.subject, text: m.text, html: m.html,
      attachments: m.attachments?.map(a => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.content) })) });
  }
}
export function mailerFromEnv(e: Record<string, string | undefined> = process.env): Mailer {
  const c = smtpEnv(e); return c ? new SmtpMailer(c) : new ConsoleMailer();
}
