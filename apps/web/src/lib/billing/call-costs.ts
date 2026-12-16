import { toCsv } from "@botbricks/billing";
import { pool } from "../db";

/**
 * What calls cost the platform owner. Super admin only: callers check that first.
 * The figures are what the voice server worked out for each call (measured speech, text and minutes x the providers' rates),
 * not the providers' invoices. Calls made before the split was recorded have a total but no Sarvam / Plivo share.
 */
export interface CostRange { from: string; to: string; tenantId: string | null }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);

export function parseCostParams(sp: Record<string, string | string[] | undefined>, now = new Date()): CostRange {
  const one = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v[0] : v) ?? ""; };
  const valid = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(s));
  const from = valid(one("from")) ? one("from") : istDay(new Date(now.getTime() - 29 * 86_400_000));
  const to = valid(one("to")) ? one("to") : istDay(now);
  const tenant = one("tenant");
  return { from, to, tenantId: /^[0-9a-f-]{36}$/i.test(tenant) ? tenant : null };
}

// Only voice calls with a recorded cost: calls that never started, or saved none, would drag the averages down.
const CALLS = `from usage_records u
  join conversations c on c.id = u.conversation_id
  join tenants t on t.id = u.tenant_id
  where u.unit = 'minute' and u.provider_cost_paise > 0
    and u.created_at >= ($1::date::timestamp at time zone 'Asia/Kolkata')
    and u.created_at < (($2::date + 1)::timestamp at time zone 'Asia/Kolkata')
    and ($3::uuid is null or u.tenant_id = $3::uuid)`;

const part = (k: string) => `coalesce((u.cost_parts->>'${k}')::numeric, 0)`;
const SARVAM = `(${part("stt")} + ${part("sarvamVoice")} + ${part("ai")})`;
const PLIVO = `(${part("plivoVoice")} + ${part("phone")})`;
/** Paid to the premium voice companies (ElevenLabs, Cartesia, Inworld). */
const PREMIUM = `(${part("elevenVoice")} + ${part("cartesiaVoice")} + ${part("inworldVoice")})`;

export interface CostTotals {
  calls: number; seconds: number; costPaise: number; chargedPaise: number;
  /** Calls whose cost is split by provider, and those shares. */
  splitCalls: number; splitSeconds: number; sarvamPaise: number; plivoPaise: number;
}
const TOTALS = `count(*)::int as calls, coalesce(sum(u.raw_seconds),0)::float as seconds, coalesce(sum(u.provider_cost_paise),0)::float as cost,
  coalesce(sum(u.amount_paise),0)::float as charged, count(u.cost_parts)::int as split_calls,
  coalesce(sum(u.raw_seconds) filter (where u.cost_parts is not null),0)::float as split_seconds,
  coalesce(sum(${SARVAM}),0)::float as sarvam, coalesce(sum(${PLIVO}),0)::float as plivo`;
const totals = (r: Record<string, number>): CostTotals => ({ calls: r.calls!, seconds: r.seconds!, costPaise: r.cost!, chargedPaise: r.charged!, splitCalls: r.split_calls!, splitSeconds: r.split_seconds!, sarvamPaise: r.sarvam!, plivoPaise: r.plivo! });

export const perCall = (t: CostTotals) => (t.calls ? t.costPaise / t.calls : null);
export const perMinute = (paise: number, seconds: number) => (seconds > 0 ? paise / (seconds / 60) : null);

/**
 * One steady figure per voice engine: what a minute of conversation costs, for pricing a client.
 * Measured from calls of a minute or more in the last 90 days (very short calls are billed a whole phone minute and
 * would swamp the figure). An engine with too few calls yet is estimated from the same call at its voice price.
 */
export interface VoiceRate {
  engine: "plivo" | "sarvam"; calls: number; measured: boolean;
  /** Paise per minute. */
  perMinute: number; phone: number; voice: number; brain: number; toPlivo: number; toSarvam: number;
}
const ENOUGH_CALLS = 5;
/** Paise per minute before any real calls exist (measured on this platform, December 2026). */
const STANDARD = { phone: 80, brain: 11, voice: { sarvam: 115, plivo: 37 } };
/** Plivo's voice price against Sarvam's: Rs 0.65 and Rs 2.00 per 1,000 characters. */
const VOICE_PRICE = { sarvam: 2.0, plivo: 0.65 };

export async function voiceRates(): Promise<VoiceRate[]> {
  const rows = (await pool.query(`select u.cost_parts->>'voices' as engine, count(*)::int as calls, sum(u.raw_seconds)::float / 60 as minutes,
      sum(${part("phone")})::float as phone, sum(${part("sarvamVoice")})::float as sarvam_voice, sum(${part("plivoVoice")})::float as plivo_voice,
      sum(${part("stt")} + ${part("ai")})::float as brain
    from usage_records u where u.unit = 'minute' and u.cost_parts is not null and u.provider_cost_paise > 0 and u.raw_seconds >= 60
      and u.created_at > now() - interval '90 days' group by 1`)).rows;
  const measured = new Map(rows.filter(r => r.calls >= ENOUGH_CALLS).map(r => [r.engine as string,
    { calls: r.calls as number, phone: r.phone / r.minutes, brain: r.brain / r.minutes, sarvamVoice: r.sarvam_voice / r.minutes, plivoVoice: r.plivo_voice / r.minutes }]));
  return (["plivo", "sarvam"] as const).map(engine => {
    const own = measured.get(engine);
    const other = engine === "plivo" ? "sarvam" : "plivo";
    const from = own ?? measured.get(other);
    const voice = own ? own.sarvamVoice + own.plivoVoice
      : from ? (from.sarvamVoice + from.plivoVoice) * (VOICE_PRICE[engine] / VOICE_PRICE[other]) : STANDARD.voice[engine];
    const phone = from?.phone ?? STANDARD.phone, brain = from?.brain ?? STANDARD.brain;
    const sarvamVoice = own ? own.sarvamVoice : engine === "sarvam" ? voice : 0;
    return { engine, calls: own?.calls ?? 0, measured: !!own, perMinute: phone + voice + brain, phone, voice, brain, toPlivo: phone + voice - sarvamVoice, toSarvam: brain + sarvamVoice };
  });
}

export interface BusinessCost extends CostTotals { tenantId: string; name: string; voices: "sarvam" | "plivo" }
export interface CallCost {
  at: Date; business: string; phone: string; status: string; seconds: number; voices: string | null;
  sttPaise: number | null; voicePaise: number | null; aiPaise: number | null; phonePaise: number | null;
  sarvamPaise: number | null; plivoPaise: number | null; costPaise: number; chargedPaise: number;
  /** The premium voice companies' shares: ElevenLabs (Premium 1), Cartesia (Premium 2), Inworld (Premium 3). */
  elevenPaise: number | null; cartesiaPaise: number | null; inworldPaise: number | null;
}

export async function costSummary(r: CostRange): Promise<{ all: CostTotals; businesses: BusinessCost[] }> {
  const args = [r.from, r.to, r.tenantId];
  const [all, by] = await Promise.all([
    pool.query(`select ${TOTALS} ${CALLS}`, args),
    pool.query(`select u.tenant_id, t.name,
        coalesce((select value #>> '{}' from platform_settings where key = 'voice_engine:' || u.tenant_id::text),
                 (select value #>> '{}' from platform_settings where key = 'voice_engine'), 'plivo') as voices, ${TOTALS}
      ${CALLS} group by u.tenant_id, t.name order by sum(u.provider_cost_paise) desc`, args),
  ]);
  return { all: totals(all.rows[0]), businesses: by.rows.map(x => ({ ...totals(x), tenantId: x.tenant_id, name: x.name, voices: x.voices === "sarvam" ? "sarvam" : "plivo" })) };
}

export async function callLog(r: CostRange, limit: number, offset = 0): Promise<CallCost[]> {
  const rows = (await pool.query(`select u.created_at, t.name as business, ct.phone, c.status, u.raw_seconds, u.provider_cost_paise::float as cost, u.amount_paise::float as charged,
      u.cost_parts->>'voices' as voices, u.cost_parts is not null as split, ${part("stt")}::float as stt,
      (${part("sarvamVoice")} + ${part("plivoVoice")} + ${PREMIUM})::float as voice, ${part("ai")}::float as ai, ${part("phone")}::float as line,
      ${SARVAM}::float as sarvam, ${PLIVO}::float as plivo,
      ${part("elevenVoice")}::float as eleven, ${part("cartesiaVoice")}::float as cartesia, ${part("inworldVoice")}::float as inworld
    ${CALLS.replace("join tenants t on t.id = u.tenant_id", "join tenants t on t.id = u.tenant_id left join contacts ct on ct.id = c.contact_id")}
    order by u.created_at desc, u.id limit $4 offset $5`, [r.from, r.to, r.tenantId, limit, offset])).rows;
  return rows.map(x => {
    const s = (v: number) => (x.split ? v : null);
    return { at: x.created_at, business: x.business, phone: x.phone ?? "", status: x.status, seconds: Number(x.raw_seconds), voices: x.voices, sttPaise: s(x.stt), voicePaise: s(x.voice),
      aiPaise: s(x.ai), phonePaise: s(x.line), sarvamPaise: s(x.sarvam), plivoPaise: s(x.plivo), costPaise: x.cost, chargedPaise: x.charged,
      elevenPaise: s(x.eleven), cartesiaPaise: s(x.cartesia), inworldPaise: s(x.inworld) };
  });
}

/** Who spoke, by the voices label: premium calls say which premium. */
export const VOICES_LABEL: Record<string, string> = { sarvam: "Sarvam", plivo: "Plivo", eleven: "Premium 1 (ElevenLabs)", cartesia: "Premium 2 (Cartesia)", inworld: "Premium 3 (Inworld)" };

const rs = (p: number | null) => (p === null ? "" : (p / 100).toFixed(2));
export const callLogCsv = (rows: CallCost[]) => toCsv(
  ["time_ist", "business", "number", "status", "seconds", "voices", "listening_inr", "speaking_inr", "ai_inr", "phone_line_inr", "sarvam_inr", "plivo_inr",
    "elevenlabs_inr", "cartesia_inr", "inworld_inr", "your_cost_inr", "charged_inr", "profit_inr"],
  rows.map(c => [new Date(c.at.getTime() + 330 * 60000).toISOString().slice(0, 19).replace("T", " "), c.business, c.phone, c.status, c.seconds, c.voices ? VOICES_LABEL[c.voices] ?? c.voices : "",
    rs(c.sttPaise), rs(c.voicePaise), rs(c.aiPaise), rs(c.phonePaise), rs(c.sarvamPaise), rs(c.plivoPaise),
    rs(c.elevenPaise), rs(c.cartesiaPaise), rs(c.inworldPaise), rs(c.costPaise), rs(c.chargedPaise), rs(c.chargedPaise - c.costPaise)]));
