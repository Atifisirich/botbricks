/** Minimal transactional email via Resend. Returns false (never throws) when not configured or the send fails, so callers can fall back to showing a link. */
export async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM ?? "BotBricks <no-reply@botbricks.app>", to: [to], subject, text }),
    });
    return r.ok;
  } catch { return false; }
}

export const inviteLink = (token: string) => `${(process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "")}/invite/${token}`;
