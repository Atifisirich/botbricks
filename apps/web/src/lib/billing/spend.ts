import { shortCallKey } from "@botbricks/channels";
import { branchCond, type BranchIds } from "../auth/branch";
import type { Q } from "../campaigns/common";

/** One line of the breakdown: calls that cost the business the same way. */
export interface SpendRow { calls: number; seconds: number; minutes: number; bundledMinutes: number; paise: number }
export interface Spend {
  /** Calls under this many seconds are listed as short. */
  shortSeconds: number;
  short: SpendRow;
  /** Longer calls, one line for each number of minutes billed. */
  long: (SpendRow & { each: number })[];
  longTotal: SpendRow;
  /** Calls that cost nothing: not answered, voicemail. */
  free: SpendRow;
  total: SpendRow;
}

const EMPTY: SpendRow = { calls: 0, seconds: 0, minutes: 0, bundledMinutes: 0, paise: 0 };
const add = (a: SpendRow, b: SpendRow): SpendRow => ({
  calls: a.calls + b.calls, seconds: a.seconds + b.seconds, minutes: a.minutes + b.minutes, bundledMinutes: a.bundledMinutes + b.bundledMinutes, paise: a.paise + b.paise,
});

/** What a business was charged for calls, split by length. Test calls are free and left out, unless one was charged, so the total always matches the wallet. */
export async function spendBreakdown(db: Q, tenantId: string, o: { campaignId?: string; branchIds?: BranchIds } = {}): Promise<Spend> {
  const rule = (await db.query("select value from platform_settings where key=$1", [shortCallKey(tenantId)])).rows[0]?.value as { seconds?: number } | undefined;
  const shortSeconds = Number(rule?.seconds) > 0 ? Number(rule!.seconds) : 30;
  const params: unknown[] = [tenantId, shortSeconds];
  let where = `u.tenant_id=$1 and u.unit='minute' and (coalesce(c.is_test, false)=false or u.amount_paise > 0) and ${branchCond(o.branchIds, "coalesce(v.branch_id, a.branch_id)", params)}`;
  if (o.campaignId) { params.push(o.campaignId); where += ` and v.campaign_id=$${params.length}`; }
  const rows = (await db.query(`select case when u.billed_units = 0 and u.amount_paise = 0 then 'free' when u.raw_seconds < $2 then 'short' else 'long' end as kind,
      case when u.raw_seconds < $2 then 0 else u.billed_units end::float as each,
      count(*)::int as calls, coalesce(sum(u.raw_seconds),0)::float as seconds, coalesce(sum(u.billed_units),0)::float as minutes,
      coalesce(sum(u.bundled_used),0)::float as bundled, coalesce(sum(u.amount_paise),0)::float as paise
    from usage_records u
    join conversations v on v.id=u.conversation_id
    left join agents a on a.id=v.agent_id
    left join campaigns c on c.id=v.campaign_id
    where ${where}
    group by 1, 2 order by 2`, params)).rows as { kind: "free" | "short" | "long"; each: number; calls: number; seconds: number; minutes: number; bundled: number; paise: number }[];

  const out: Spend = { shortSeconds, short: EMPTY, long: [], longTotal: EMPTY, free: EMPTY, total: EMPTY };
  for (const r of rows) {
    const row: SpendRow = { calls: r.calls, seconds: r.seconds, minutes: r.minutes, bundledMinutes: r.bundled, paise: r.paise };
    out.total = add(out.total, row);
    if (r.kind === "free") out.free = add(out.free, row);
    else if (r.kind === "short") out.short = add(out.short, row);
    else { out.long.push({ ...row, each: r.each }); out.longTotal = add(out.longTotal, row); }
  }
  return out;
}

/** "1 h 5 min", "4 min 10 s", "45 s". */
export function talkTime(seconds: number): string {
  const s = Math.round(seconds), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h) return `${h.toLocaleString("en-IN")} h ${m} min`;
  return m ? `${m} min ${s % 60} s` : `${s} s`;
}
