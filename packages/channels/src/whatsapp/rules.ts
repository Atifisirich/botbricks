/** Channel rules for WhatsApp chat: opt-out words, AI disclosure on the first agent message. Pure functions. */
import { hasDisclosure, isOptOut } from "../voice/disclosure";

/** Whole-message keywords (any case, surrounding punctuation ignored). Short and unambiguous on purpose. */
const OPT_OUT_WORDS = new Set(["stop", "stop all", "stopall", "unsubscribe", "opt out", "optout", "opt-out", "cancel", "end", "quit", "remove me",
  "band karo", "bandh karo", "mat bhejo", "nahi chahiye", "aapukondi", "vaddu", "ఆపు", "ఆపండి", "बंद करो", "बंद", "रोको"]);
/** Phrases anywhere in a longer message. */
const OPT_OUT_PHRASES = [/\bunsubscribe\b/i, /\bopt[\s-]?out\b/i, /\bstop (messaging|messages|sending|texting|whatsapp)/i, /\b(don'?t|do not) (message|text|whatsapp|contact) me\b/i,
  /\bmessage mat (karo|bhejo)\b/i, /\bmessages? band karo\b/i];

/** STOP / UNSUBSCRIBE etc., plus the calling opt-out phrases ("do not call", "remove my number" ...). */
export function isWhatsAppOptOut(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/^[\s.!,;:'"]+|[\s.!,;:'"]+$/g, "").replace(/\s+/g, " ");
  if (!t) return false;
  if (OPT_OUT_WORDS.has(t)) return true;
  return OPT_OUT_PHRASES.some(r => r.test(t)) || isOptOut(t);
}

/** "START" re-subscribes in many WhatsApp programmes. We only detect it; re-enabling is a human decision (see README). */
export const isWhatsAppOptIn = (text: string) => /^\s*(start|subscribe|unstop)\s*[.!]?\s*$/i.test(text);

export const OPT_OUT_CONFIRMATION = "You will not get any more messages from us on WhatsApp. If this was a mistake, please contact us directly.";

/** The first agent message of every conversation must say it is an automated assistant (spec §10, same rule as calls). */
export function chatDisclosure(text: string, businessName: string): string {
  const t = text.trim();
  if (hasDisclosure(t)) return t;
  return `Hi, this is an automated assistant for ${businessName || "the business"}. ${t}`.trim();
}

export const NUMBER_RE = /^\+[1-9]\d{6,14}$/;
