/**
 * The whole voice library of Cartesia (Premium 2) and Inworld (Premium 3), for choosing a voice in the agent builder
 * the way each company's own site does: by language, accent, gender and name. The keys stay on this server; the
 * builder asks for the list through a signed request. Lists change rarely, so each is kept for six hours.
 *
 * Read from the companies on 16 Dec 2026: Cartesia GET /voices (paged, 999 public voices, 49 languages, each with the
 * other languages it speaks with an accent); Inworld GET /voices/v1/voices (499 voices, each in one language and region).
 */
export interface LibraryVoice {
  /** The company's own id for the voice. */
  id: string; name: string; description: string;
  gender: "female" | "male" | "neutral";
  /** The voice's own language ("hi", "en", "yue") and region where known ("IN", "US"). */
  language: string; region?: string;
  /** A few words on the voice: Cartesia's tagline, Inworld's tags and age. */
  tagline?: string;
  /** Other languages it can speak, in an accent (Cartesia only). */
  alsoSpeaks?: string[];
}
type Company = "cartesia" | "inworld";

const SIX_HOURS = 6 * 3600_000;
const gender = (g: unknown): LibraryVoice["gender"] => (g === "feminine" || g === "female" ? "female" : g === "masculine" || g === "male" ? "male" : "neutral");

async function cartesiaVoices(apiKey: string, fetchImpl: typeof fetch): Promise<LibraryVoice[]> {
  const out: LibraryVoice[] = [];
  let after: string | undefined;
  for (let page = 0; page < 30; page++) {
    const res = await fetchImpl(`https://api.cartesia.ai/voices?limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ""}`,
      { headers: { Authorization: `Bearer ${apiKey}`, "Cartesia-Version": "2026-08-14" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Cartesia voices (${res.status})`);
    const body = await res.json() as { data?: Record<string, unknown>[]; has_more?: boolean };
    for (const v of body.data ?? []) {
      if (v.status && v.status !== "active") continue;
      const accents = (v.accents as { locale?: string; is_native?: boolean }[] | undefined) ?? [];
      out.push({
        id: String(v.id), name: String(v.name ?? "Voice"), description: String(v.description ?? ""), gender: gender(v.gender),
        language: String(v.language ?? ""), region: v.country ? String(v.country) : undefined, tagline: v.tagline ? String(v.tagline) : undefined,
        alsoSpeaks: [...new Set(accents.filter((a) => !a.is_native && a.locale).map((a) => a.locale!.split("-")[0]!.toLowerCase()))],
      });
    }
    if (!body.has_more || !body.data?.length) break;
    after = String(body.data.at(-1)!.id);
  }
  return out;
}

async function inworldVoices(apiKey: string, fetchImpl: typeof fetch): Promise<LibraryVoice[]> {
  const out: LibraryVoice[] = [];
  let token = "";
  for (let page = 0; page < 20; page++) {
    const res = await fetchImpl(`https://api.inworld.ai/voices/v1/voices?pageSize=500${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`,
      { headers: { Authorization: `Basic ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Inworld voices (${res.status})`);
    const body = await res.json() as { voices?: Record<string, unknown>[]; nextPageToken?: string };
    for (const v of body.voices ?? []) {
      // "hi-IN"; older entries only have "HI_IN".
      const code = String(v.languageCode ?? String(v.langCode ?? "").replace("_", "-")), [lang, region] = code.split("-");
      const tags = ((v.tags as string[] | undefined) ?? []).filter((t) => !/^(hindi|english|telugu)$/i.test(t)).slice(0, 4);
      const age = v.ageGroup ? String(v.ageGroup).replace(/_/g, " ") : "";
      out.push({
        id: String(v.voiceId ?? v.name), name: String(v.displayName ?? v.voiceId ?? "Voice"), description: String(v.description ?? ""), gender: gender(v.gender),
        language: (lang ?? "").toLowerCase(), region: region?.toUpperCase(), tagline: [age, ...tags].filter(Boolean).join(", ") || undefined,
      });
    }
    token = body.nextPageToken ?? "";
    if (!token) break;
  }
  return out;
}

export class VoiceLibrary {
  private cache = new Map<Company, { at: number; voices: Promise<LibraryVoice[]> }>();
  constructor(private readonly keys: Partial<Record<Company, string>>, private readonly fetchImpl: typeof fetch = fetch, private readonly now = Date.now) {}

  /** Null when this server has no key for the company. */
  list(company: Company): Promise<LibraryVoice[]> | null {
    const key = this.keys[company];
    if (!key) return null;
    const hit = this.cache.get(company);
    if (hit && this.now() - hit.at < SIX_HOURS) return hit.voices;
    const voices = (company === "cartesia" ? cartesiaVoices : inworldVoices)(key, this.fetchImpl)
      .then((v) => v.sort((a, b) => a.name.localeCompare(b.name)));
    // A failed fetch is not kept, so the next request tries again.
    voices.catch(() => this.cache.delete(company));
    this.cache.set(company, { at: this.now(), voices });
    return voices;
  }
}
