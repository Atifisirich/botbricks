import { missingDetails } from "../../src/lib/agents/contact-vars";
import { applyFilter, correctResult, inBucket, loadPeople, peopleCsv, readFilter } from "../../src/lib/dashboards/buckets";
import { updateFollowUp } from "../../src/lib/results/queries";
import { afterAll, describe, expect, it } from "vitest";
import { checkConcurrency, clampCampaignWindow, estimateCost, validateWindow } from "../../src/lib/campaigns/rules";
import {
  attachInboundNumber, createCampaign, createOnDemandCall, getProgress, getTenantRate, listCampaignAgents, listCampaigns, listPhoneNumbers, nextStatus, previewCost,
  setCampaignConcurrency, setCampaignStatus, validateCampaignInput,
} from "../../src/lib/campaigns/service";
import { mkCall, mkList, mkTenant, phone, pool, type Tenant } from "./helpers";
import { campaignDashboard } from "../../src/lib/dashboards/campaign";

afterAll(async () => { await pool.end(); });

const base = (s: Tenant, listId: string, over: Record<string, unknown> = {}) => ({
  name: "Fees round 1", agentId: s.agent, listId, windowStart: 9, windowEnd: 21, days: [1, 2, 3, 4, 5, 6], startsOn: null, endsOn: null,
  maxAttempts: 2, retryGapMinutes: 120, retryOutcomes: ["no_answer", "busy"], concurrency: 2, ...over,
});

describe("calling window", () => {
  it("accepts narrowing, rejects widening, and validates days", () => {
    expect(validateWindow({ startHour: 10, endHour: 18, days: [1, 2] })).toEqual([]);
    expect(validateWindow({ startHour: 9, endHour: 21, days: [0] })).toEqual([]);
    expect(validateWindow({ startHour: 8, endHour: 21, days: [1] })[0]).toMatch(/narrow this window but not widen/);
    expect(validateWindow({ startHour: 9, endHour: 22, days: [1] })[0]).toMatch(/narrow/);
    expect(validateWindow({ startHour: 15, endHour: 15, days: [1] })[0]).toMatch(/end after/);
    expect(validateWindow({ startHour: 10, endHour: 12, days: [] })[0]).toMatch(/at least one day/);
    expect(validateWindow({ startHour: 10, endHour: 12, days: [7] })[0]).toMatch(/invalid/);
  });
  it("clamps as a safety net", () => {
    expect(clampCampaignWindow({ startHour: 6, endHour: 23, days: [3, 1, 1] })).toEqual({ startHour: 9, endHour: 21, days: [1, 3] });
    expect(clampCampaignWindow({ startHour: 22, endHour: 23, days: [1] })).toMatchObject({ startHour: 9, endHour: 21 });
  });
  it("is enforced by createCampaign and by the database CHECK", async () => {
    const s = await mkTenant(); const list = await mkList(s.t, [{ phone: phone(1) }]);
    await expect(createCampaign(pool, s.admin, base(s, list, { windowStart: 7 }))).rejects.toThrow(/not widen/);
    await expect(pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,window_start,window_end) values ($1,$2,1,$3,'x',7,21)", [s.t, s.agent, list])).rejects.toThrow(/check/);
  });
});

describe("concurrency cap", () => {
  it("never exceeds the pack limit", async () => {
    expect(checkConcurrency(3, 3)).toEqual({ ok: true, value: 3 });
    expect(checkConcurrency(4, 3)).toMatchObject({ ok: false, value: 3 });
    expect(checkConcurrency(0, 3).ok).toBe(false);
    const s = await mkTenant({ maxConcurrent: 3 }); const list = await mkList(s.t, [{ phone: phone(2) }]);
    await expect(createCampaign(pool, s.admin, base(s, list, { concurrency: 4 }))).rejects.toThrow(/at most 3 calls/);
    const ok = await createCampaign(pool, s.admin, base(s, list, { concurrency: 3 }));
    expect((await pool.query("select concurrency from campaigns where id=$1", [ok.id])).rows[0].concurrency).toBe(3);
  });
});

describe("cost estimate", () => {
  it("is contacts x minutes x rate, pulse-rounded, GST excluded, versus the wallet", () => {
    const e = estimateCost({ contacts: 100, expectedMinutes: 2, ratePaise: 700, balancePaise: 200_000 });
    expect(e).toMatchObject({ totalPaise: 140_000, gstPaise: 25_200, totalInclGstPaise: 165_200, balanceAfterPaise: 60_000, sufficient: true, shortfallPaise: 0 });
    // 1.5 expected minutes bills as 2 (60s pulses)
    expect(estimateCost({ contacts: 10, expectedMinutes: 1.5, ratePaise: 700, balancePaise: 0 }).totalPaise).toBe(14_000);
    const short = estimateCost({ contacts: 100, expectedMinutes: 2, ratePaise: 700, balancePaise: 100_000 });
    expect(short).toMatchObject({ sufficient: false, shortfallPaise: 40_000 });
    expect(estimateCost({ contacts: 0, expectedMinutes: 2, ratePaise: 700, balancePaise: 5 }).totalPaise).toBe(0);
  });
  it("uses the tenant rate card, then platform, then 700 paise; previewCost skips DNC contacts", async () => {
    const s = await mkTenant({ balance: 50_000 });
    expect(await getTenantRate(pool, s.t)).toMatchObject({ ratePaise: 700, source: "default" });
    await pool.query("insert into rate_cards(tenant_id,product_id,rate_paise) values ($1,$2,900)", [s.t, s.productId]);
    expect(await getTenantRate(pool, s.t)).toMatchObject({ ratePaise: 900, source: "tenant" });
    const list = await mkList(s.t, [{ phone: phone(10), tags: ["a"] }, { phone: phone(11), tags: ["a"] }, { phone: phone(12) }]);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,$2)", [s.t, phone(11)]);
    const p = await previewCost(pool, s.t, { listId: list, expectedMinutes: 2 });
    expect(p).toMatchObject({ contacts: 2, blockedByDnc: 1, totalPaise: 2 * 2 * 900, balancePaise: 50_000, sufficient: true, rateSource: "tenant" });
    expect((await previewCost(pool, s.t, { listId: list, tag: "a", expectedMinutes: 2 })).contacts).toBe(1);
  });
});

describe("createCampaign and controls", () => {
  it("snapshots the agent's CURRENT version, inserts campaign_contacts, records DNC as skipped", async () => {
    const s = await mkTenant();
    const list = await mkList(s.t, [{ phone: phone(20) }, { phone: phone(21) }, { phone: phone(22) }]);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,$2)", [s.t, phone(22)]);
    await pool.query("insert into dnc_entries(tenant_id,phone) values (null,$1) on conflict do nothing", [phone(21)]);
    const r = await createCampaign(pool, s.admin, base(s, list, { retryOutcomes: ["no_answer"], startsOn: "2999-01-01", endsOn: "2999-02-01" }));
    expect(r).toMatchObject({ contacts: 1, skippedDnc: 2 });
    const c = (await pool.query("select * from campaigns where id=$1", [r.id])).rows[0];
    expect(c).toMatchObject({ agent_version: 2, status: "draft", window_start: 9, window_end: 21, max_attempts: 2, retry_gap_minutes: 120, retry_outcomes: ["no_answer"], concurrency: 2 });
    const cc = (await pool.query("select status, count(*)::int n from campaign_contacts where campaign_id=$1 group by 1 order by 1", [r.id])).rows;
    expect(cc).toEqual([{ status: "pending", n: 1 }, { status: "skipped_dnc", n: 2 }]);
    // later agent version bump does not change the running campaign
    await pool.query("update agents set current_version=3 where id=$1", [s.agent]);
    expect((await pool.query("select agent_version from campaigns where id=$1", [r.id])).rows[0].agent_version).toBe(2);
    expect((await listCampaigns(pool, s.t)).map(x => [x.name, x.total, x.skipped])).toEqual([["Fees round 1", 3, 2]]);
  });
  it("segments by tag and refuses empty / all-DNC selections", async () => {
    const s = await mkTenant();
    const list = await mkList(s.t, [{ phone: phone(30), tags: ["vip"] }, { phone: phone(31) }]);
    expect((await createCampaign(pool, s.admin, base(s, list, { tag: "VIP" }))).contacts).toBe(1);
    await expect(createCampaign(pool, s.admin, base(s, list, { tag: "nobody" }))).rejects.toThrow(/no contacts/);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,$2)", [s.t, phone(30)]);
    await expect(createCampaign(pool, s.admin, base(s, list, { tag: "vip" }))).rejects.toThrow(/do-not-contact/);
  });
  it("validates schedule, retry rules, and ownership", async () => {
    const s = await mkTenant(), o = await mkTenant(); const list = await mkList(s.t, [{ phone: phone(40) }]);
    const v = (over: Record<string, unknown>) => validateCampaignInput(base(s, list, over), 5, new Date("2026-12-07T00:00:00Z")).errors[0];
    expect(v({ startsOn: "2026-12-10", endsOn: "2026-12-09" })).toMatch(/on or after/);
    expect(v({ endsOn: "2026-12-01" })).toMatch(/in the past/);
    expect(v({ maxAttempts: 9 })).toMatch(/At most 5/);
    expect(v({ retryGapMinutes: 5 })).toMatch(/15 minutes/);
    expect(v({ retryOutcomes: ["interested"] })).toBeDefined();
    expect(v({ name: "  " })).toMatch(/name/);
    expect(v({})).toBeUndefined();
    await expect(createCampaign(pool, o.admin, base(s, list))).rejects.toThrow(/not found/);        // other tenant's agent + list
    await expect(createCampaign(pool, s.viewer, base(s, list))).rejects.toThrow(/read-only/);
    await pool.query("update agents set status='archived' where id=$1", [s.agent]);
    await expect(createCampaign(pool, s.admin, base(s, list))).rejects.toThrow(/paused or archived/);
  });
  it("start/pause/resume/stop follow the state machine and respect wallet + tenant scope", async () => {
    expect(nextStatus("draft", "start")).toBe("running"); expect(nextStatus("running", "start")).toBeNull();
    expect(nextStatus("running", "pause")).toBe("paused"); expect(nextStatus("paused", "resume")).toBe("running"); expect(nextStatus("completed", "stop")).toBeNull();
    const s = await mkTenant(), o = await mkTenant(); const list = await mkList(s.t, [{ phone: phone(50) }, { phone: phone(51) }]);
    const { id } = await createCampaign(pool, s.admin, base(s, list));
    await expect(setCampaignStatus(pool, o.admin, id, "start")).rejects.toThrow(/not found/);
    await expect(setCampaignStatus(pool, s.viewer, id, "start")).rejects.toThrow(/read-only/);
    await expect(setCampaignStatus(pool, s.admin, id, "pause")).rejects.toThrow(/cannot be paused/);
    expect(await setCampaignStatus(pool, s.admin, id, "start")).toBe("running");
    expect(await setCampaignStatus(pool, s.manager, id, "pause")).toBe("paused");
    expect(await setCampaignStatus(pool, s.admin, id, "resume")).toBe("running");
    expect(await setCampaignStatus(pool, s.admin, id, "stop")).toBe("stopped");
    await expect(setCampaignStatus(pool, s.admin, id, "resume")).rejects.toThrow(/cannot be resumed/);
    // empty wallet blocks start
    const poor = await mkTenant({ balance: 0 }); const pl = await mkList(poor.t, [{ phone: phone(52) }]);
    const pc = await createCampaign(pool, poor.admin, base(poor, pl));
    await expect(setCampaignStatus(pool, poor.admin, pc.id, "start")).rejects.toThrow(/wallet balance is too low/);
    // a credit limit allows it
    await pool.query("update wallets set credit_limit_paise=1000 where tenant_id=$1", [poor.t]);
    expect(await setCampaignStatus(pool, poor.admin, pc.id, "start")).toBe("running");
  });
  it("reports live progress and marks a finished campaign completed", async () => {
    const s = await mkTenant(); const list = await mkList(s.t, [{ phone: phone(60) }, { phone: phone(61) }]);
    const { id } = await createCampaign(pool, s.admin, base(s, list));
    await setCampaignStatus(pool, s.admin, id, "start");
    expect(await getProgress(pool, s.t, id)).toMatchObject({ status: "running", total: 2, pending: 2, percent: 0, callsPlaced: 0 });
    const ccs = (await pool.query("select id, contact_id from campaign_contacts where campaign_id=$1", [id])).rows;
    const conv = await mkCall(s, { campaign: id, cc: ccs[0].id, contact: ccs[0].contact_id });
    await pool.query("insert into usage_records(tenant_id,product_id,conversation_id,unit,billed_units,amount_paise) values ($1,$2,$3,'minute',2,1400)", [s.t, s.productId, conv]);
    await pool.query("update campaign_contacts set status='done' where id=$1", [ccs[0].id]);
    await pool.query("update campaign_contacts set status='dialing' where id=$1", [ccs[1].id]);
    expect(await getProgress(pool, s.t, id)).toMatchObject({ status: "running", done: 1, dialing: 1, percent: 50, callsPlaced: 1, answered: 1, spentPaise: 1400 });
    await pool.query("update campaign_contacts set status='done' where id=$1", [ccs[1].id]);
    expect(await getProgress(pool, s.t, id)).toMatchObject({ status: "completed", percent: 100 });
    expect(await getProgress(pool, (await mkTenant()).t, id)).toBeNull();      // other tenants see nothing
  });
});

describe("on-demand call and inbound numbers", () => {
  it("creates a one-contact running campaign through the normal rules", async () => {
    const s = await mkTenant();
    const r = await createOnDemandCall(pool, s.manager, { agentId: s.agent, name: "Asha", phone: "98765 43210" }, new Date("2026-12-07T05:30:00Z"));
    expect(r.startsNow).toBe(true);
    const c = (await pool.query("select status, concurrency, max_attempts, agent_version from campaigns where id=$1", [r.campaignId])).rows[0];
    expect(c).toEqual({ status: "running", concurrency: 1, max_attempts: 1, agent_version: 2 });
    expect((await pool.query("select count(*)::int n from campaign_contacts where campaign_id=$1", [r.campaignId])).rows[0].n).toBe(1);
    expect((await createOnDemandCall(pool, s.manager, { agentId: s.agent, name: "Asha", phone: "9876543210" }, new Date("2026-12-07T20:00:00Z"))).startsNow).toBe(false); // 01:30 IST
    await expect(createOnDemandCall(pool, s.manager, { agentId: s.agent, name: "x", phone: "12" })).rejects.toThrow(/valid Indian/);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919876543299')", [s.t]);
    await expect(createOnDemandCall(pool, s.manager, { agentId: s.agent, name: "x", phone: "9876543299" })).rejects.toThrow(/do-not-contact/);
    const poor = await mkTenant({ balance: 0 });
    await expect(createOnDemandCall(pool, poor.admin, { agentId: poor.agent, name: "x", phone: "9876543298" })).rejects.toThrow(/wallet/);
    await expect(createOnDemandCall(pool, (await mkTenant()).admin, { agentId: s.agent, name: "x", phone: "9876543297" })).rejects.toThrow(/not found/);
  });
  it("keeps the sample column values of a test call on its contact", async () => {
    const s = await mkTenant();
    const r = await createOnDemandCall(pool, s.admin, { agentId: s.agent, name: "Asha", phone: "9876500001", test: true, vars: { student_name: " Anu ", contact_name: "ignored", "bad key": "x", empty: "" } });
    const row = (await pool.query("select c.name, ct.custom from campaigns c join campaign_contacts cc on cc.campaign_id=c.id join contacts ct on ct.id=cc.contact_id where c.id=$1", [r.campaignId])).rows[0];
    expect(row).toEqual({ name: "Test call to Asha", custom: { student_name: "Anu" } });
  });
  it("attaches only the tenant's own numbers to the tenant's own agents", async () => {
    const a = await mkTenant(), b = await mkTenant();
    const num = (await pool.query("insert into phone_numbers(tenant_id,e164,provider,direction) values ($1,$2,'mock','both') returning id", [a.t, `+9180${Math.floor(Math.random() * 1e8)}`])).rows[0].id;
    await attachInboundNumber(pool, a.admin, num, a.agent);
    expect((await listPhoneNumbers(pool, a.t))[0]).toMatchObject({ agent_id: a.agent, agent_name: "Fees" });
    await expect(attachInboundNumber(pool, b.admin, num, b.agent)).rejects.toThrow(/not found/);
    await expect(attachInboundNumber(pool, a.admin, num, b.agent)).rejects.toThrow(/agent was not found/);
    await expect(attachInboundNumber(pool, a.viewer, num, null)).rejects.toThrow(/read-only/);
    await attachInboundNumber(pool, a.admin, num, null);
    expect((await listPhoneNumbers(pool, a.t))[0]!.agent_id).toBeNull();
    expect((await listCampaignAgents(pool, a.t)).map(x => [x.name, x.currentVersion, x.hasVersion])).toEqual([["Fees", 2, true]]);
  });
});

describe("calls at once on one campaign", () => {
  it("follows the super admin's limit for the business and can be changed after creation", async () => {
    const s = await mkTenant({ maxConcurrent: 3 }); const list = await mkList(s.t, [{ phone: phone(900) }]);
    const camp = (await createCampaign(pool, s.admin, base(s, list, { concurrency: 2 }))).id;
    await expect(setCampaignConcurrency(pool, s.admin, camp, 4)).rejects.toThrow(/at most 3 calls/);
    await expect(setCampaignConcurrency(pool, s.admin, camp, 0)).rejects.toThrow(/at least 1/);
    await expect(setCampaignConcurrency(pool, s.viewer, camp, 1)).rejects.toThrow();
    await pool.query("insert into platform_settings(key,value) values ($1,'8'::jsonb)", [`concurrency:${s.t}`]);
    expect(await setCampaignConcurrency(pool, s.admin, camp, 8)).toBe(8);
    expect((await pool.query("select concurrency from campaigns where id=$1", [camp])).rows[0].concurrency).toBe(8);
    const other = await mkTenant();
    await expect(setCampaignConcurrency(pool, other.admin, camp, 1)).rejects.toThrow(/not found/);
  });
});

describe("campaign dashboard", () => {
  it("counts only that campaign's calls", async () => {
    const s = await mkTenant(); const list = await mkList(s.t, [{ phone: phone(950) }]);
    const one = (await createCampaign(pool, s.admin, base(s, list))).id, two = (await createCampaign(pool, s.admin, base(s, list))).id;
    for (const camp of [one, two, two]) await mkCall(s, { campaign: camp });
    await mkCall(s, {}); // a call outside any campaign
    const calls = async (id: string) => {
      const c = (await pool.query("select c.id, c.agent_id, c.created_at, 'Fees' as agent_name from campaigns c where id=$1", [id])).rows[0];
      const widgets = await campaignDashboard(pool, s.t, c);
      expect(widgets.length).toBeGreaterThan(0);
      expect(widgets.every(w => !("error" in w.data))).toBe(true);
      expect(widgets.some(w => /this week/i.test(w.config.title))).toBe(false);
      const kpi = widgets.find(w => w.config.type === "kpi" && w.config.metric === "count_calls")!;
      return (kpi.data as { result: { value: number } }).result.value;
    };
    expect(await calls(one)).toBe(1);
    expect(await calls(two)).toBe(2);
  });
});

describe("campaign buckets", () => {
  it("puts each person in exactly one bucket, by their best answer", async () => {
    const s = await mkTenant();
    const list = await mkList(s.t, [0, 1, 2, 3, 4, 5].map(i => ({ name: `Parent ${i}`, phone: phone(970 + i) })));
    await pool.query("update contacts set custom = jsonb_build_object('branch', case when name in ('Parent 0','Parent 1') then 'North' else 'South' end, 'class', case when name='Parent 0' then '2 and 6' else '4' end) where list_id=$1", [list]);
    const id = (await createCampaign(pool, s.admin, base(s, list))).id;
    await pool.query(`insert into campaign_contacts(tenant_id,campaign_id,contact_id)
      select $1,$2,id from contacts where list_id=$3 on conflict do nothing`, [s.t, id, list]);
    const cc = (await pool.query("select cc.id, cc.contact_id, ct.name from campaign_contacts cc join contacts ct on ct.id=cc.contact_id where cc.campaign_id=$1 order by ct.name", [id])).rows;
    const set = (i: number, status: string) => pool.query("update campaign_contacts set status=$2 where id=$1", [cc[i].id, status]);
    const call = (i: number, status: string, outcome: string | null, minutesAgo: number) =>
      mkCall(s, { campaign: id, cc: cc[i].id, contact: cc[i].contact_id, status, outcome, values: {}, at: new Date(Date.now() - minutesAgo * 60_000).toISOString() });
    // mkCall fills in a default outcome, so unanswered calls are cleared by hand.
    const quiet = async (i: number, status: string, minutesAgo: number) => pool.query("update conversations set outcome=null where id=$1", [await call(i, status, null, minutesAgo)]);
    await call(0, "completed", "Interested", 60); await quiet(0, "no_answer", 1); await set(0, "done");
    await call(1, "completed", "Not interested", 5); await set(1, "done");
    await call(2, "completed", "opted_out", 5); await set(2, "done");
    await quiet(3, "completed", 5); await set(3, "done");
    await quiet(4, "busy", 5); await set(4, "retry");

    // The script asks for a column the list has and one it does not.
    await pool.query("update agent_versions set config = config || '{\"openingLine\":\"Class {{class}}, {{student_name}}\"}' where agent_id=$1", [s.agent]);
    expect(await missingDetails(s.t, s.agent, list, null, pool)).toEqual([{ key: "student_name", missing: 6 }]);

    const c = { id, agent_id: s.agent };
    const { people, buckets, facets } = await loadPeople(pool, s.t, c);
    expect(people.map(p => p.bucket)).toEqual(["o:Interested", "o:Not interested", "dnc", "silent", "waiting", "new"]);
    expect(buckets.reduce((n, b) => n + b.count, 0)).toBe(6);
    expect(buckets.find(b => b.key === "o:Interested")!.group).toBe("act");
    expect(buckets.find(b => b.key === "o:Not interested")!.group).toBe("no");
    expect(facets.find(f => f.key === "class")!.options).toEqual(["2", "4", "6"]);

    const f = readFilter({ f_class: "6", q: "" });
    expect(applyFilter(people, f).map(p => p.name)).toEqual(["Parent 0"]);
    expect(applyFilter(people, readFilter({ f_branch: "South" }))).toHaveLength(4);
    expect(inBucket(people, buckets, "group:open").map(p => p.name)).toEqual(["Parent 3", "Parent 4", "Parent 5"]);

    // Ticking someone off shows up in the follow-up filter.
    await updateFollowUp(pool, s.admin, people[0]!.callId!, { actioned: true });
    expect(applyFilter((await loadPeople(pool, s.t, c)).people, readFilter({ follow: "done" })).map(p => p.name)).toEqual(["Parent 0"]);
    const csv = peopleCsv(inBucket(people, buckets, "o:Interested"), buckets, facets);
    expect(csv).toContain("Parent 0");
    expect(csv).not.toContain("Parent 1");
    expect((await loadPeople(pool, (await mkTenant()).t, c)).people).toHaveLength(0);

    // A person fixes a wrong result: it moves, goes back on the to-do list, and "do not call" also stops the calls.
    const wrong = people[0]!.callId!;
    await pool.query("update agent_versions set config = config || '{\"outcomes\":[\"Interested\",\"Not interested\",\"Do Not Call\"]}' where agent_id=$1", [s.agent]);
    await expect(correctResult(pool, s.admin, wrong, "Made up")).rejects.toThrow("Choose one of the results");
    await expect(correctResult(pool, (await mkTenant()).admin, wrong, "Not interested")).rejects.toThrow("not found");
    await correctResult(pool, s.admin, wrong, "Not interested");
    expect((await loadPeople(pool, s.t, c)).people[0]).toMatchObject({ bucket: "o:Not interested", actioned: false });
    await correctResult(pool, s.admin, wrong, "Do Not Call");
    expect((await loadPeople(pool, s.t, c)).people[0]).toMatchObject({ bucket: "dnc", onDncList: true });
  });
});
