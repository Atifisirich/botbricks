import { randomUUID as uuid } from "node:crypto";
import type pg from "pg";

export const DB = "botbricks_dash_test";
export const NOW = "2026-12-04T10:00:00Z"; // = 15:30 IST on 4 Dec 2026

export interface ConvSeed {
  key: string; status: string; outcome: string | null; sentiment: number | null; duration: number; started: string; branch: "b1" | "b2";
  values: Record<string, string> | null; costPaise: number; campaign: boolean;
}
export interface TenantSeed {
  id: string; agent: string; b1: string; b2: string; campaign: string; convs: ConvSeed[];
}
export interface Fixtures { A: TenantSeed; B: TenantSeed; productId: string; categoryId: string }

declare module "vitest" { interface ProvidedContext { fixtures: Fixtures } }

const A_CONVS: ConvSeed[] = [
  { key: "c1", status: "completed", outcome: "Interested", sentiment: 0.5, duration: 120, started: "2026-12-04T05:00:00Z", branch: "b1", values: { child_grade: "5", interested: "yes", score: "8", fee_payment_promise_date: "2026-12-10" }, costPaise: 700, campaign: true },
  { key: "c2", status: "completed", outcome: "Not interested", sentiment: -0.5, duration: 60, started: "2026-12-03T10:00:00Z", branch: "b1", values: { child_grade: "5", interested: "no", score: "4" }, costPaise: 500, campaign: false },
  { key: "c3", status: "completed", outcome: "Interested", sentiment: 0.9, duration: 180, started: "2026-12-02T10:00:00Z", branch: "b2", values: { child_grade: "6", interested: "yes", score: "10", fee_payment_promise_date: "2026-12-12" }, costPaise: 1000, campaign: true },
  { key: "c4", status: "no_answer", outcome: null, sentiment: null, duration: 0, started: "2026-12-02T11:00:00Z", branch: "b2", values: null, costPaise: 0, campaign: false },
  { key: "c5", status: "completed", outcome: "Call back later", sentiment: 0, duration: 30, started: "2026-11-20T10:00:00Z", branch: "b1", values: { child_grade: "6", interested: "no", score: "2" }, costPaise: 500, campaign: false },
  { key: "c6", status: "completed", outcome: "Interested", sentiment: 0.2, duration: 90, started: "2026-12-03T19:00:00Z", branch: "b1", values: { child_grade: "7", interested: "yes", score: "6" }, costPaise: 700, campaign: false }, // 00:30 IST on 4 Dec
  { key: "c7", status: "completed", outcome: "Not interested", sentiment: -0.1, duration: 40, started: "2026-12-03T18:00:00Z", branch: "b1", values: { child_grade: "7", interested: "no", score: "5", secret: "x" }, costPaise: 500, campaign: false }, // 23:30 IST on 3 Dec
];
const B_CONVS: ConvSeed[] = ["d1", "d2", "d3", "d4"].map((key, i) => ({
  key, status: "completed", outcome: "Interested", sentiment: 1, duration: 600, started: `2026-12-0${3 + (i % 2)}T09:00:00Z`, branch: "b1" as const,
  values: { child_grade: "5", interested: "yes", score: "100", b_only: "secret-b" }, costPaise: 9999, campaign: true,
}));

export async function seed(c: pg.Client): Promise<Fixtures> {
  const productId = (await c.query("select id from products where slug = 'calling'")).rows[0].id as string;
  const categoryId = (await c.query("select id from business_categories where slug = 'edu_school'")).rows[0].id as string;
  const mk = async (name: string, convs: ConvSeed[], fields: [string, string][], category: string | null): Promise<TenantSeed> => {
    const t: TenantSeed = { id: uuid(), agent: uuid(), b1: uuid(), b2: uuid(), campaign: uuid(), convs };
    await c.query("insert into tenants (id, name, category_id) values ($1, $2, $3)", [t.id, name, category]);
    await c.query("insert into branches (id, tenant_id, name, city, lat, lng) values ($1, $2, 'Manneguda', 'Hyderabad', 17.4, 78.5), ($3, $2, 'Kukatpally', 'Hyderabad', 17.5, 78.4)", [t.b1, t.id, t.b2]);
    await c.query("insert into agents (id, tenant_id, product_id, branch_id, name, status) values ($1, $2, $3, $4, $5, 'active')", [t.agent, t.id, productId, t.b1, `${name} agent`]);
    for (const [i, [key, type]] of fields.entries()) await c.query("insert into collect_fields (tenant_id, agent_id, key, label, type, sort_order) values ($1, $2, $3, $4, $5, $6)", [t.id, t.agent, key, key.toUpperCase(), type, i]);
    await c.query("insert into wallets (tenant_id, balance_paise, low_threshold_paise) values ($1, 500000, 50000)", [t.id]);
    await c.query("insert into entitlements (tenant_id, product_id, max_active_agents, max_users, max_concurrent, bundled_remaining) values ($1, $2, 1, 3, 3, 100)", [t.id, productId]);
    const list = uuid();
    await c.query("insert into contact_lists (id, tenant_id, name) values ($1, $2, 'list')", [list, t.id]);
    await c.query("insert into campaigns (id, tenant_id, agent_id, agent_version, list_id, name) values ($1, $2, $3, 1, $4, $5)", [t.campaign, t.id, t.agent, list, `${name} campaign`]);
    for (const v of convs) {
      const id = uuid();
      await c.query(
        `insert into conversations (id, tenant_id, product_id, channel, agent_id, agent_version, campaign_id, branch_id, provider, provider_ref, status, outcome, sentiment, duration_sec, summary, started_at, created_at)
         values ($1, $2, $3, 'voice', $4, 1, $5, $6, 'mock', $7, $8, $9, $10, $11, $12, $13, $13)`,
        [id, t.id, productId, t.agent, v.campaign ? t.campaign : null, v.branch === "b1" ? t.b1 : t.b2, `${t.id}-${v.key}`, v.status, v.outcome, v.sentiment, v.duration, `summary ${v.key}`, v.started]);
      if (v.values) await c.query("insert into extracted_results (tenant_id, conversation_id, agent_id, \"values\") values ($1, $2, $3, $4::jsonb)", [t.id, id, t.agent, JSON.stringify(v.values)]);
      if (v.costPaise) await c.query("insert into usage_records (tenant_id, product_id, conversation_id, unit, raw_seconds, billed_units, amount_paise) values ($1, $2, $3, 'minute', $4, 1, $5)", [t.id, productId, id, v.duration, v.costPaise]);
    }
    return t;
  };
  const common: [string, string][] = [["child_grade", "choice"], ["interested", "yes_no"], ["score", "number"], ["fee_payment_promise_date", "date"]];
  const A = await mk("Tenant A", A_CONVS, [...common, ["secret", "text"]], categoryId);
  const B = await mk("Tenant B", B_CONVS, [...common, ["b_only", "text"]], null);
  return { A, B, productId, categoryId };
}
