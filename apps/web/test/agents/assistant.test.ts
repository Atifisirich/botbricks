import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { pool } from "../../src/lib/db";
import { assistantDraft, assistantQuestions, parseJson, toAgentInput, type Ask } from "../../src/lib/agents/assistant";
import { contactVars } from "../../src/lib/agents/contact-vars";
import { columnVarsIn, fillPlaceholders } from "../../src/lib/agents/constants";
import { getAgent, type Ctx } from "../../src/lib/agents/store";

let tenant: string;
const ctx = (role: Ctx["role"] = "tenant_admin"): Ctx => ({ tenantId: tenant, userId: randomUUID(), role });
const brief = { description: "Call parents about our campus visit on Saturday.", languages: ["te", "en"] };
const reply = (o: unknown): Ask => async () => "```json\n" + JSON.stringify(o) + "\n```";

beforeAll(async () => {
  tenant = (await pool.query("insert into tenants(name) values ('Assistant School') returning id")).rows[0].id;
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'Parents') returning id", [tenant])).rows[0].id;
  await pool.query(`insert into contacts(tenant_id,list_id,name,phone,custom) values ($1,$2,'Mrs. Rao','+919000011111','{"student_name":"Anu"}')`, [tenant, list]);
});
afterAll(async () => { await pool.end(); });

describe("placeholders", () => {
  it("finds columns to fill and previews like a real call", () => {
    expect(columnVarsIn("Hi {{contact_name}}, about {{ student_name }}", "{{fee_due}} {{student_name}}")).toEqual(["student_name", "fee_due"]);
    expect(fillPlaceholders("Hi {{contact_name}} {{missing}}.", { contact_name: "Rao" })).toBe("Hi Rao .");
  });
  it("lists the business's own contact columns", async () => {
    expect(await contactVars(tenant)).toEqual({ columns: ["student_name"], sample: { name: "Mrs. Rao", custom: { student_name: "Anu" } } });
  });
});

describe("agent assistant", () => {
  it("asks at most three questions", async () => {
    expect(await assistantQuestions(ctx(), brief, reply({ questions: ["a?", "b?", "c?", "d?", 5] }))).toEqual(["a?", "b?", "c?"]);
  });
  it("shapes loose model output into valid fields", () => {
    const n = toAgentInput({ instructions: "x", fields: [{ label: "Will visit", type: "yes_no" }, { label: "Will visit", type: "nonsense" }, { label: "Day", type: "choice", options: ["Sat"] }, {}] }, ["en"]);
    expect(n.fields).toMatchObject([{ key: "will_visit", type: "yes_no" }, { key: "will_visit_2", type: "text" }, { key: "day", type: "text" }]);
    expect(n.outcomes!.length).toBeGreaterThan(0);
  });
  it("saves an inactive draft with the AI disclosure, in the ticked language order", async () => {
    const id = await assistantDraft(ctx(), brief, undefined, reply({ name: "Visit invite", openingLine: "Hello {{contact_name}}, is this a good time?", instructions: "Invite them.", knowledge: "Visit is on Saturday.", outcomes: ["Coming", "Not coming"] }));
    const a = (await getAgent(tenant, id))!;
    expect(a.status).toBe("draft");
    expect(a.name).toBe("Visit invite");
    expect(a.config.languages).toEqual(["te", "en"]);
    expect(a.config.openingLine).toMatch(/automated assistant/i);
    expect(a.knowledgeText).toBe("Visit is on Saturday.");
  });
  it("creates nothing when the reply is unusable, the brief is empty or the user is a viewer", async () => {
    const count = async () => (await pool.query("select count(*)::int n from agents where tenant_id=$1", [tenant])).rows[0].n;
    const before = await count();
    await expect(assistantDraft(ctx(), brief, undefined, async () => "sorry")).rejects.toThrow(/could not write/);
    await expect(assistantDraft(ctx(), { ...brief, description: "hi" }, undefined, reply({}))).rejects.toThrow(/Describe the call/);
    await expect(assistantDraft(ctx("viewer"), brief, undefined, reply({}))).rejects.toThrow(/read-only/);
    expect(await count()).toBe(before);
    expect(() => parseJson("{bad")).toThrow(/could not write/);
  });
});
