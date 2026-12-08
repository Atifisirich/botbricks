/** Reads the messages Meta's Embedded Signup popup posts back to our page. No server imports: used in the browser. */
export type SignupMessage =
  | { kind: "finish"; wabaId: string; phoneNumberId: string }
  | { kind: "cancel"; message: string };

/** Only facebook.com and its subdomains may speak for Meta ("evilfacebook.com" must not pass). */
export function isMetaOrigin(origin: string): boolean {
  try { const u = new URL(origin); return u.protocol === "https:" && (u.hostname === "facebook.com" || u.hostname.endsWith(".facebook.com")); } catch { return false; }
}

export function parseSignupMessage(origin: string, data: unknown): SignupMessage | null {
  if (!isMetaOrigin(origin) || typeof data !== "string") return null;
  let m: { type?: string; event?: string; data?: Record<string, unknown> };
  try { m = JSON.parse(data); } catch { return null; }
  if (m?.type !== "WA_EMBEDDED_SIGNUP") return null;
  const d = m.data ?? {};
  if (m.event === "CANCEL" || m.event === "ERROR") {
    return { kind: "cancel", message: d.error_message ? `Meta reported: ${String(d.error_message)}` : "The Meta window was closed before finishing." };
  }
  if (m.event?.startsWith("FINISH")) {
    const wabaId = String(d.waba_id ?? ""), phoneNumberId = String(d.phone_number_id ?? "");
    return wabaId && phoneNumberId ? { kind: "finish", wabaId, phoneNumberId } : { kind: "cancel", message: "Meta finished without a phone number. Connect again and add a phone number." };
  }
  return null;
}
