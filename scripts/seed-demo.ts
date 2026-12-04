/**
 * Demo tenant: "Sloka Demo School" (edu_school, 3 branches) with a Pro subscription, a Rs 5,000 wallet, four school agents,
 * 40 FAKE contacts, a running fee-reminder campaign, mock-provider conversations with extracted results and a home dashboard.
 *
 *   pnpm seed:demo                                   # local DB (DATABASE_URL, default postgres://postgres:postgres@localhost/botbricks)
 *   BOTBRICKS_DB_SCHEMA=botbricks DATABASE_URL=... CONFIRM_SEED_DEMO=1 pnpm seed:demo     # shared Supabase schema
 *   pnpm seed:demo -- --reset                        # delete the demo tenant first, then re-create it
 *
 * Idempotent and tenant-scoped: every row gets a deterministic id derived from a fixed key and is inserted with
 * ON CONFLICT DO NOTHING, so re-running changes nothing. It only ever writes rows that belong to the demo tenant (plus the
 * shared catalogue via seed.sql, itself idempotent). All people and numbers are fake (+91 90000 xxxxx).
 */
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Pool, PoolClient } from "pg";
import { startTerm } from "../packages/billing/src/subscriptions";
import { createDefaultDashboard } from "../packages/dashboards/src/defaults";
import { ensureDisclosure, fillBusinessName } from "../apps/web/src/lib/agents/schema";
import { seedCatalogue } from "./seed-catalogue";
import { makePool, requireConfirmation } from "./_db";

export const DEMO_TENANT_NAME = "Sloka Demo School";
/** Deterministic UUID (v5-style) from a key, so re-runs address the same rows. */
export function uid(key: string): string {
  const h = createHash("sha1").update(`botbricks-demo/${key}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50; h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
export const DEMO_TENANT_ID = uid("tenant");
export const demoPhone = (i: number) => `+9190000${String(i).padStart(5, "0")}`;

/** Small deterministic PRNG. */
function rng(seed: string) { let h = 2166136261; for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => ((h = Math.imul(h ^ (h >>> 15), 2246122517)) >>> 0) / 4294967296; }
const pick = <T,>(r: () => number, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;

const BRANCHES = [
  { key: "manneguda", name: "Manneguda", city: "Vikarabad", lat: 17.3350, lng: 78.3270 },
  { key: "tukkuguda", name: "Tukkuguda", city: "Hyderabad", lat: 17.2400, lng: 78.4800 },
  { key: "vikarabad", name: "Vikarabad", city: "Vikarabad", lat: 17.3380, lng: 77.9040 },
];
const AGENTS = [
  { key: "admission", template: "Admission enquiry follow-up", name: "Admission Assistant", faq: "Admissions for the next academic year are open from Nursery to Class 10. Campus visits are possible Monday to Saturday, 10 am to 4 pm. Prospectus is free at the office." },
  { key: "fee", template: "Fee payment reminder", name: "Fee Reminder", faq: "Fees can be paid at the school office, by UPI at the front desk, or via the online link sent by SMS. Late fee applies after the 15th of the month." },
  { key: "absence", template: "Student absence call", name: "Absence Caller", faq: "Absence of more than three days needs a leave letter or medical certificate. The class teacher can be reached through the school office." },
  { key: "ptm", template: "PTM / event invitation (RSVP)", name: "PTM RSVP", faq: "The parent-teacher meeting runs from 10 am to 1 pm. Parents may bring one guest. Report cards are handed over in the class room." },
] as const;
type AgentKey = (typeof AGENTS)[number]["key"];

const KID_NAMES = ["Aarav", "Diya", "Vihaan", "Ananya", "Reyansh", "Ishita", "Kabir", "Meera", "Arjun", "Saanvi", "Rohan", "Tara", "Aditya", "Navya", "Dev", "Kiara", "Yash", "Myra", "Zayan", "Anika"];

interface Spec { fields: { key: string; label: string; type: string; options?: string[] }[]; outcomes: string[]; [k: string]: unknown }

const iso = (d: Date) => d.toISOString();
/** A time in IST `hour:min` on the day `daysAgo` before `now`, kept in the past and inside the 9-21 calling window. */
function istTime(now: Date, daysAgo: number, hour: number, min: number): Date {
  const ist = new Date(now.getTime() + 330 * 60000);
  let t = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysAgo, hour, min) - 330 * 60000;
  if (t > now.getTime() - 60000) t -= 86400000;
  return new Date(t);
}
const futureDate = (now: Date, days: number) => new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);

function valuesFor(agent: AgentKey, outcome: string, r: () => number, now: Date): Record<string, unknown> {
  switch (agent) {
    case "fee":
      if (outcome === "Promised to pay") return { fee_payment_promise_date: futureDate(now, 1 + Math.floor(r() * 12)), already_paid: "no" };
      if (outcome === "Already paid") return { already_paid: "yes" };
      return { already_paid: "no" };
    case "admission":
      return { interested_in_admission: /Interested|Visit booked/.test(outcome) ? "yes" : "no", child_grade: pick(r, ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6"]),
        ...(outcome === "Visit booked" ? { preferred_visit_date: futureDate(now, 1 + Math.floor(r() * 7)) } : {}), notes: outcome === "Not interested" ? "Has joined another school." : "Wants to see the campus and the fee structure." };
    case "absence":
      return { absence_reason: pick(r, ["Fever", "Family function", "Travelling", "Stomach ache", "Cold and cough"]), expected_return_date: futureDate(now, 1 + Math.floor(r() * 3)) };
    case "ptm": {
      const yes = outcome === "Attending";
      return { rsvp: yes ? "yes" : "no", ...(yes ? { attendees: 1 + Math.floor(r() * 2) } : {}) };
    }
  }
}

function transcript(opening: string, outcome: string, agent: AgentKey, at: Date, dur: number): { role: string; text: string; at: string }[] {
  const t = (s: number) => iso(new Date(at.getTime() + s * 1000));
  const reply: Record<AgentKey, string> = {
    fee: outcome === "Already paid" ? "We have already paid this week." : outcome === "Promised to pay" ? "Yes, I will pay on the date I mentioned." : "Please call me back in the evening.",
    admission: /Interested|Visit booked/.test(outcome) ? "Yes, we are interested. Can we visit the campus?" : "No, thank you. We have decided already.",
    absence: "He had a fever, he will be back soon.",
    ptm: outcome === "Attending" ? "Yes, we will attend." : "Sorry, we cannot make it.",
  };
  return [{ role: "agent", text: opening, at: t(0) }, { role: "user", text: reply[agent], at: t(8) }, { role: "agent", text: `Thank you, I have noted that. Outcome: ${outcome}. Have a good day.`, at: t(Math.max(12, dur - 5)) }];
}

export interface SeedResult { tenantId: string; created: boolean; summary: Record<string, number> }

export async function seedDemo(pool: Pool, opts: { reset?: boolean; now?: Date; userId?: string } = {}): Promise<SeedResult> {
  const now = opts.now ?? new Date();
  const tenantId = DEMO_TENANT_ID;
  if (opts.reset) await pool.query("delete from tenants where id=$1", [tenantId]);
  const existed = (await pool.query("select 1 from tenants where id=$1", [tenantId])).rowCount! > 0;

  // The catalogue (products, packs, school templates) must exist; loading it is idempotent.
  await seedCatalogue(pool);

  const c: PoolClient = await pool.connect();
  try {
    await c.query("begin");
    const one = async <T = any>(sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0] as T | undefined;
    const productId = (await one<{ id: string }>("select id from products where slug='calling'"))!.id;
    const category = (await one<{ id: string }>("select id from business_categories where slug='edu_school'"))!.id;
    const pack = (await one<{ id: string }>("select id from packs where product_id=$1 and slug='pro'", [productId]))!.id;

    await c.query(`insert into tenants(id,name,category_id,status,state_code,address,billing_email,retention_days) values ($1,$2,$3,'active','36',$4,$5,180) on conflict (id) do nothing`,
      [tenantId, DEMO_TENANT_NAME, category, "Demo campus road, Hyderabad (fictional)", "accounts@sloka-demo.invalid"]);

    for (const b of BRANCHES) await c.query("insert into branches(id,tenant_id,name,city,lat,lng) values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing", [uid(`branch/${b.key}`), tenantId, b.name, b.city, b.lat, b.lng]);
    const branchIds = BRANCHES.map(b => uid(`branch/${b.key}`));

    if (opts.userId) {
      await c.query("insert into memberships(id,tenant_id,user_id,role) values ($1,$2,$3,'tenant_admin') on conflict (tenant_id,user_id) do nothing", [uid("membership/admin"), tenantId, opts.userId]);
      await c.query("insert into profiles(user_id,full_name,email) values ($1,'Demo Admin','demo-admin@sloka-demo.invalid') on conflict (user_id) do nothing", [opts.userId]);
    }

    // ---- subscription + entitlements + wallet (only when the tenant has none yet) ----
    if (!(await one("select 1 from tenant_subscriptions where tenant_id=$1 and product_id=$2", [tenantId, productId])))
      await startTerm(c, { tenantId, productId, packId: pack, extraAgents: 0, now });
    await c.query("insert into wallets(tenant_id,balance_paise,low_threshold_paise) values ($1,0,50000) on conflict (tenant_id) do nothing", [tenantId]);

    // ---- agents (built exactly like createAgent does from a template) ----
    const agentIds = {} as Record<AgentKey, string>; const openings = {} as Record<AgentKey, string>; const specs = {} as Record<AgentKey, Spec>;
    for (const [i, a] of AGENTS.entries()) {
      const id = agentIds[a.key] = uid(`agent/${a.key}`);
      const t = await one<{ id: string; description: string; spec: Spec & Record<string, any> }>(
        "select id, description, spec from templates where category_id=$1 and product_id=$2 and name=$3", [category, productId, a.template]);
      if (!t) throw new Error(`Template "${a.template}" is missing. Run pnpm seed:catalogue first.`);
      const s = t.spec as Spec & Record<string, any>; specs[a.key] = s;
      const opening = openings[a.key] = ensureDisclosure(fillBusinessName(String(s.opening_line), DEMO_TENANT_NAME), DEMO_TENANT_NAME);
      const config = { job: a.template, voiceId: "mock-asha", languages: ["en", "hi", "te"], openingLine: opening, instructions: fillBusinessName(String(s.instructions), DEMO_TENANT_NAME),
        outcomes: s.outcomes, voicemail: "hangup_and_retry", maxDurationSec: 300, fields: [] };
      await c.query("insert into agents(id,tenant_id,product_id,name,description,status,current_version,template_id) values ($1,$2,$3,$4,$5,'active',1,$6) on conflict (id) do nothing", [id, tenantId, productId, a.name, t.description, t.id]);
      await c.query("insert into agent_versions(id,tenant_id,agent_id,version,config) values ($1,$2,$3,1,$4) on conflict (agent_id,version) do nothing", [uid(`agentversion/${a.key}`), tenantId, id, JSON.stringify(config)]);
      for (const [j, f] of s.fields.entries())
        await c.query("insert into collect_fields(id,tenant_id,agent_id,key,label,type,options,required,sort_order) values ($1,$2,$3,$4,$5,$6,$7,false,$8) on conflict (agent_id,key) do nothing",
          [uid(`field/${a.key}/${f.key}`), tenantId, id, f.key, f.label, f.type, f.options ? JSON.stringify(f.options) : null, j]);
      await c.query("insert into knowledge_docs(id,tenant_id,agent_id,title,content,source) values ($1,$2,$3,'Knowledge base',$4,'typed') on conflict (id) do nothing", [uid(`kb/${a.key}`), tenantId, id, a.faq]);
      void i;
    }

    // ---- contacts: 40 fake parents ----
    const listId = uid("list/parents");
    await c.query("insert into contact_lists(id,tenant_id,name,tags) values ($1,$2,'Class 1-10 parents (DEMO, fake numbers)','{demo}') on conflict (id) do nothing", [listId, tenantId]);
    const contactIds: string[] = [];
    for (let i = 1; i <= 40; i++) {
      const id = uid(`contact/${i}`); contactIds.push(id);
      const kid = KID_NAMES[(i - 1) % KID_NAMES.length]!;
      await c.query("insert into contacts(id,tenant_id,list_id,name,phone,custom,tags) values ($1,$2,$3,$4,$5,$6,'{demo}') on conflict (id) do nothing",
        [id, tenantId, listId, `Demo Parent ${String(i).padStart(2, "0")}`, demoPhone(i),
          JSON.stringify({ student_name: kid, grade: String(1 + (i % 10)), fee_due: `Rs ${(8 + (i % 5)) * 1000}`, parent_name: `Demo Parent ${String(i).padStart(2, "0")}` })]);
    }

    // ---- campaign (running) + its contacts ----
    const campaignId = uid("campaign/fee-dec");
    await c.query(`insert into campaigns(id,tenant_id,agent_id,agent_version,list_id,name,status,window_start,window_end,days,max_attempts,retry_gap_minutes,retry_outcomes,concurrency,starts_on)
      values ($1,$2,$3,1,$4,'December fee reminder','running',9,21,'{1,2,3,4,5,6}',2,120,'{no_answer,busy}',2,$5) on conflict (id) do nothing`, [campaignId, tenantId, agentIds.fee, listId, futureDate(now, -6)]);

    // ---- conversations ----
    const usage = { totalPaise: 0, convs: 0, results: 0 };
    const RATE = 700;
    const mkConv = async (o: { key: string; agent: AgentKey; contactIdx: number; campaign?: boolean; status: "completed" | "no_answer" | "busy"; direction?: string; daysAgo: number; seed: string }) => {
      const r = rng(o.seed);
      const spec = specs[o.agent];
      const convId = uid(`conv/${o.key}`);
      const at = istTime(now, o.daysAgo, 9 + Math.floor(r() * 11), Math.floor(r() * 60));
      const completed = o.status === "completed";
      const dur = completed ? 45 + Math.floor(r() * 150) : 0;
      const outcome = completed ? pick(r, spec.outcomes.filter(x => x !== "Wrong number")) : null;
      const contact = contactIds[o.contactIdx]!, ccId = uid(`cc/${o.key}`);
      if (o.campaign) {
        const retry = !completed;
        await c.query(`insert into campaign_contacts(id,tenant_id,campaign_id,contact_id,status,attempts,last_outcome,next_attempt_at) values ($1,$2,$3,$4,$5,1,$6,$7) on conflict (campaign_id,contact_id) do nothing`,
          [uid(`cc/fee/${o.contactIdx}`), tenantId, campaignId, contact, retry ? "retry" : "done", completed ? outcome : o.status, retry ? iso(new Date(now.getTime() + 3600000)) : null]);
      }
      void ccId;
      const ccRow = o.campaign ? uid(`cc/fee/${o.contactIdx}`) : null;
      const ins = await c.query(`insert into conversations(id,tenant_id,product_id,channel,agent_id,agent_version,campaign_id,campaign_contact_id,contact_id,branch_id,direction,provider,provider_ref,status,outcome,sentiment,summary,duration_sec,started_at,ended_at,processed_at,created_at)
        values ($1,$2,$3,'voice',$4,1,$5,$6,$7,$8,$9,'mock',$10,$11,$12,$13,$14,$15,$16,$17,$16,$16) on conflict (id) do nothing returning id`,
        [convId, tenantId, productId, agentIds[o.agent], o.campaign ? campaignId : null, ccRow, contact, branchIds[o.contactIdx % 3], o.direction ?? "outbound", `mock_${convId}`, o.status, outcome,
          completed ? Math.round((r() * 1.6 - 0.4) * 100) / 100 : null, completed ? `Simulated call (mock provider). Outcome: ${outcome}.` : `Simulated call: ${o.status.replace("_", " ")}.`,
          dur, iso(at), iso(new Date(at.getTime() + (completed ? dur : 30) * 1000))]);
      usage.convs++;
      if (!ins.rowCount) return; // already seeded: leave all its child rows alone
      if (completed) {
        await c.query("insert into transcripts(id,tenant_id,conversation_id,turns) values ($1,$2,$3,$4) on conflict (conversation_id) do nothing", [uid(`tr/${o.key}`), tenantId, convId, JSON.stringify(transcript(openings[o.agent], outcome!, o.agent, at, dur))]);
        await c.query(`insert into extracted_results(id,tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,$4,$5) on conflict (conversation_id) do nothing`, [uid(`res/${o.key}`), tenantId, convId, agentIds[o.agent], JSON.stringify(valuesFor(o.agent, outcome!, r, now))]);
        usage.results++;
        const mins = Math.ceil(dur / 60), amount = mins * RATE;
        await c.query("insert into usage_records(id,tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,amount_paise,provider,created_at) values ($1,$2,$3,$4,'minute',$5,$6,$7,'mock',$8) on conflict (conversation_id,product_id) do nothing", [uid(`usage/${o.key}`), tenantId, productId, convId, dur, mins, amount, iso(at)]);
        usage.totalPaise += amount;
        await c.query("insert into wallet_transactions(id,tenant_id,amount_paise,kind,ref_type,ref_id,created_at) values ($1,$2,$3,'usage','conversation',$4,$5) on conflict do nothing", [uid(`wtx/${o.key}`), tenantId, -amount, convId, iso(at)]);
      }
      await c.query("insert into conversation_events(id,tenant_id,conversation_id,type,payload,provider_event_id) values ($1,$2,$3,'call.ended',$4,$5) on conflict do nothing", [uid(`ev/${o.key}`), tenantId, convId, JSON.stringify({ mock: true, status: o.status }), `evt_${o.key}`]);
    };

    // Fee campaign: 26 of the 40 contacts already called (20 answered, 4 no answer, 2 busy); the other 14 are still pending.
    for (let i = 0; i < 26; i++) {
      const status = i % 13 === 5 || i === 21 ? "busy" : i % 6 === 3 ? "no_answer" : "completed";
      await mkConv({ key: `fee/${i}`, agent: "fee", contactIdx: i, campaign: true, status, daysAgo: i % 5, seed: `fee${i}` });
    }
    for (let i = 26; i < 40; i++)
      await c.query("insert into campaign_contacts(id,tenant_id,campaign_id,contact_id,status) values ($1,$2,$3,$4,'pending') on conflict (campaign_id,contact_id) do nothing", [uid(`cc/fee/${i}`), tenantId, campaignId, contactIds[i]]);
    // One-off / test conversations for the other agents (no campaign).
    const extra: [AgentKey, number, string][] = [["admission", 9, "completed"], ["admission", 3, "completed"], ["admission", 1, "no_answer"], ["absence", 5, "completed"], ["ptm", 6, "completed"]];
    let n = 0;
    for (const [agent, count, status] of extra)
      for (let i = 0; i < count; i++, n++)
        await mkConv({ key: `${agent}/${status}/${i}`, agent, contactIdx: 26 + ((n * 3) % 14), status: status as "completed" | "no_answer", direction: agent === "admission" && i % 3 === 0 && status === "completed" ? "inbound" : "outbound", daysAgo: n % 7, seed: `${agent}${status}${i}` });

    // Wallet: a top-up covering the usage above so the balance lands on Rs 5,000.00 (500000 paise).
    const hasTopup = await one("select 1 from wallet_transactions where tenant_id=$1 and kind='topup' and ref_type='seed'", [tenantId]);
    if (!hasTopup) {
      const used = Number((await one<{ s: string }>("select coalesce(sum(-amount_paise),0) s from wallet_transactions where tenant_id=$1 and kind='usage'", [tenantId]))!.s);
      await c.query("insert into wallet_transactions(id,tenant_id,amount_paise,kind,ref_type,ref_id,created_at) values ($1,$2,$3,'topup','seed','demo-initial-topup',$4) on conflict do nothing", [uid("wtx/topup"), tenantId, 500000 + used, iso(new Date(now.getTime() - 8 * 86400000))]);
      await c.query("update wallets set balance_paise=500000 where tenant_id=$1", [tenantId]);
    }
    await c.query("commit");
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }

  // Home dashboard from the school category default (skipped when the tenant already has one).
  if (!(await pool.query("select 1 from dashboards where tenant_id=$1 and is_home", [tenantId])).rowCount)
    await createDefaultDashboard(pool, tenantId, { ownerId: opts.userId ?? null, name: "Home" });

  const count = async (t: string) => Number((await pool.query(`select count(*)::int n from ${t} where tenant_id=$1`, [tenantId])).rows[0].n);
  const summary = { branches: await count("branches"), agents: await count("agents"), contacts: await count("contacts"), campaigns: await count("campaigns"), conversations: await count("conversations"), results: await count("extracted_results"), dashboards: await count("dashboards"), widgets: await count("dashboard_widgets") };
  return { tenantId, created: !existed, summary };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { pool, info } = makePool();
  try {
    requireConfirmation(info, "CONFIRM_SEED_DEMO", "seed:demo");
    const res = await seedDemo(pool, { reset: process.argv.includes("--reset"), userId: process.env.DEMO_USER_ID });
    console.log(res.created ? "Demo tenant created." : "Demo tenant already present (nothing duplicated).", res.summary);
    console.log(`\nPoint the app at it:\n  DEMO_TENANT_ID=${res.tenantId}\n  DEMO_USER_ID=${process.env.DEMO_USER_ID ?? "(optional) a real auth user id to make a tenant_admin member"}`);
  } finally { await pool.end(); }
}
