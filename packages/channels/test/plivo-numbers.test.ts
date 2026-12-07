import { describe, expect, it } from "vitest";
import { listPlivoNumbers } from "../src/voice/plivo-pipeline";

const env = { authId: "id", authToken: "token", apiBase: "https://api.plivo.test", fromNumber: "" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("listPlivoNumbers", () => {
  it("reads every page and tells landlines from mobiles", async () => {
    const asked: string[] = [];
    const fake = (async (url: string) => {
      asked.push(url);
      return asked.length === 1
        ? reply({ meta: { next: "/more" }, objects: [{ number: "918031278379", type: "fixed", region: "Bangalore" }] })
        : reply({ meta: { next: null }, objects: [{ number: "919876543210", type: "mobile", alias: "Sales" }] });
    }) as unknown as typeof fetch;
    expect(await listPlivoNumbers(env, fake)).toEqual([
      { e164: "+918031278379", numberType: "landline", region: "Bangalore", alias: "" },
      { e164: "+919876543210", numberType: "mobile", region: "", alias: "Sales" },
    ]);
    expect(asked[1]).toContain("offset=20");
  });
  it("says plainly when the keys are wrong", async () => {
    await expect(listPlivoNumbers(env, (async () => reply({}, 401)) as unknown as typeof fetch)).rejects.toThrow(/Auth ID or Auth Token/);
  });
});
