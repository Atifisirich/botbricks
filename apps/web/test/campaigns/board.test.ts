import { afterAll, describe, expect, it } from "vitest";
import { callAgain } from "../../src/lib/campaigns/recall";
import { createCampaign } from "../../src/lib/campaigns/service";
import { loadPeople, MAX_CALLS, readFilter, setMark } from "../../src/lib/dashboards/buckets";
import { daysLeft, readBoard, splitCounts } from "../../src/lib/dashboards/board";
import { mkCall, mkList, mkTenant, phone, pool } from "./helpers";

afterAll(async () => { await pool.end(); });

/** 11 am India time, inside calling hours. */
const DAY = new Date("2026-12-09T05:30:00Z");
const NIGHT = new Date("2026-12-09T17:30:00Z");

async function setup(count: number) {
  const s = await mkTenant({ balance: 100_000 });
  const list = await mkList(s.t, Array.from({ length: count }, (_, i) => ({ name: `Person ${i}`, phone: phone(600 + i) })));
  const id = (await createCampaign(pool, s.admin, { name: "Round", agentId: s.agent, listId: list, windowStart: 9, windowEnd: 21, days: [1, 2, 3, 4, 5, 6], startsOn: null, endsOn: null, maxAttempts: 2, retryGapMinutes: 120, retryOutcomes: ["no_answer", "busy"], concurrency: 2 })).id;
  await pool.query("update agents set status='active' where id=$1", [s.agent]);
  const cc = (await pool.query("select cc.id, cc.contact_id, ct.phone from campaign_contacts cc join contacts ct on ct.id=cc.contact_id where cc.campaign_id=$1 order by ct.name", [id])).rows;
  const call = async (i: number, status: string, outcome: string | null) => {
    const conv = await mkCall(s, { campaign: id, cc: cc[i].id, contact: cc[i].contact_id, status, outcome, values: {}, at: new Date().toISOString() });
    if (outcome === null) await pool.query("update conversations set outcome=null where id=$1", [conv]);
    await pool.query("update campaign_contacts set status='done' where id=$1", [cc[i].id]);
  };
  const board = (b: unknown) => pool.query("update agents set board=$2 where id=$1", [s.agent, JSON.stringify(b)]);
  const load = () => loadPeople(pool, s.t, { id, agent_id: s.agent, status: "completed" });
  return { s, id, cc, call, board, load };
}

describe("board settings", () => {
  it("ignores shapes it does not know and counts what nobody said as Not known", () => {
    expect(readBoard(null)).toMatchObject({ marks: [], splits: [], order: [] });
    expect(readBoard({ marks: ["Sent"], closeMark: "Other", eventDate: "soon", splits: [{ key: "x" }] })).toMatchObject({ marks: ["Sent"], closeMark: undefined, eventDate: undefined, splits: [] });
    expect(splitCounts({ key: "class", label: "Class", bands: [["Class 2 to 5", 2, 5], ["Class 10", 10, 10]] }, ["3", "10", undefined, "12"]))
      .toEqual([{ value: "Class 2 to 5", count: 1 }, { value: "Class 10", count: 1 }, { value: "Other", count: 1 }, { value: "Not known", count: 1 }]);
    expect(daysLeft("2026-12-20", DAY)).toBe(11);
  });

  it("renames and orders lists, and a closing tick moves the person to its own list", async () => {
    const t = await setup(2);
    await t.board({ order: ["Wants a person", "Interested"], labels: { Interested: "Send the link", "Wants a person": "Call them" }, marks: ["Link sent", "Registered"], closeMark: "Registered" });
    await t.call(0, "completed", "Interested");
    await t.call(1, "completed", "Wants a person");
    let r = await t.load();
    expect(r.buckets.filter(b => b.group === "act" && b.count > 0).map(b => b.label)).toEqual(["Call them", "Send the link"]);
    await expect(setMark(pool, t.s.admin, t.cc[0].id, "Made up", true)).rejects.toThrow("not used here");
    await expect(setMark(pool, (await mkTenant()).admin, t.cc[0].id, "Link sent", true)).rejects.toThrow("not found");
    await setMark(pool, t.s.admin, t.cc[0].id, "Link sent", true);
    await setMark(pool, t.s.admin, t.cc[0].id, "Registered", true);
    r = await t.load();
    expect(r.people[0]).toMatchObject({ bucket: "marked", marks: ["Link sent", "Registered"] });
    expect(r.buckets.find(b => b.key === "marked")).toMatchObject({ label: "Registered", group: "no", count: 1 });
    await setMark(pool, t.s.admin, t.cc[0].id, "Registered", false);
    expect((await t.load()).people[0]!.bucket).toBe("o:Interested");
  });
});

describe("call again", () => {
  it("queues only people with no clear answer, in the same campaign, up to the limit", async () => {
    const t = await setup(5);
    await t.call(0, "no_answer", null);
    await t.call(1, "completed", null);
    await t.call(2, "completed", "Interested");
    for (let n = 0; n < MAX_CALLS; n++) await t.call(3, "busy", null);
    await t.call(4, "no_answer", null);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,$2)", [t.s.t, t.cc[4].phone]);
    await pool.query("update campaigns set status='completed' where id=$1", [t.id]);
    const filter = readFilter({ bucket: "unreached" });

    await expect(callAgain(pool, t.s.admin, t.id, { filter }, NIGHT)).rejects.toThrow("only from 9 am to 9 pm");
    await expect(callAgain(pool, t.s.admin, t.id, { filter, ids: [] }, DAY)).rejects.toThrow("Tick at least one");
    await expect(callAgain(pool, (await mkTenant()).admin, t.id, { filter }, DAY)).rejects.toThrow("not found");
    // "Everyone" still never includes people who answered, hit the limit or asked not to be called.
    expect(await callAgain(pool, t.s.admin, t.id, { filter: readFilter({}) }, DAY)).toBe(2);
    const rows = (await pool.query("select id, status from campaign_contacts where campaign_id=$1", [t.id])).rows;
    expect(rows.filter(r => r.status === "pending").map(r => r.id).sort()).toEqual([t.cc[0].id, t.cc[1].id].sort());
    expect((await pool.query("select status from campaigns where id=$1", [t.id])).rows[0].status).toBe("running");

    // While they wait they are shown as waiting and cannot be queued twice.
    const r = await loadPeople(pool, t.s.t, { id: t.id, agent_id: t.s.agent, status: "running" });
    expect(r.people[0]).toMatchObject({ bucket: "waiting", queued: true });
    await expect(callAgain(pool, t.s.admin, t.id, { filter }, DAY)).rejects.toThrow("Nobody here");
  });

  it("does not wake a paused campaign that still has people waiting", async () => {
    const t = await setup(2);
    await t.call(0, "no_answer", null);
    await pool.query("update campaigns set status='paused' where id=$1", [t.id]);
    await expect(callAgain(pool, t.s.admin, t.id, { filter: readFilter({ bucket: "unreached" }) }, DAY)).rejects.toThrow("not called yet");
  });

  it("needs money in the wallet", async () => {
    const t = await setup(1);
    await t.call(0, "no_answer", null);
    await pool.query("update campaigns set status='completed' where id=$1", [t.id]);
    await pool.query("update wallets set balance_paise=0, credit_limit_paise=0 where tenant_id=$1", [t.s.t]);
    await expect(callAgain(pool, t.s.admin, t.id, { filter: readFilter({ bucket: "unreached" }) }, DAY)).rejects.toThrow("wallet");
  });
});
