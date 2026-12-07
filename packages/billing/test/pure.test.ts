import { describe, it, expect } from "vitest";
import { chargeUsage, deductWallet, prorateUpgrade, computeGst, financialYear } from "@botbricks/core";
import { RazorpayProvider, razorpayFromEnv, hmacMatches } from "../src/razorpay";
import { accessState, dueReminder, financialYearIst, formatInr, gstFor, numberAllowance, numbersPricePaise, paiseToDecimal, planChange, planPricePaise, RENEWAL_WINDOW_DAYS } from "../src/pure";
import { planExtrasLabel } from "../src/orders";
import { groupFinance, perUnitMargin, pct, toCsv, totalsOf, financeCsv, type FinanceRow } from "../src/finance";
import { storedGst } from "../src/settle";
import { FakeRazorpay, KEY_ID, KEY_SECRET, WEBHOOK_SECRET, checkoutSig, sign } from "./fake-razorpay";

const D = (s: string) => new Date(s);
const DAY = 86_400_000;

describe("signature verification", () => {
  const rz = new FakeRazorpay().provider();
  it("accepts a good checkout signature and rejects tampering", () => {
    expect(rz.verifyCheckoutSignature("order_1", "pay_1", checkoutSig("order_1", "pay_1"))).toBe(true);
    expect(rz.verifyCheckoutSignature("order_1", "pay_2", checkoutSig("order_1", "pay_1"))).toBe(false);
    expect(rz.verifyCheckoutSignature("order_2", "pay_1", checkoutSig("order_1", "pay_1"))).toBe(false);
    expect(rz.verifyCheckoutSignature("order_1", "pay_1", "")).toBe(false);
    expect(rz.verifyCheckoutSignature("order_1", "pay_1", "short")).toBe(false);
    expect(rz.verifyCheckoutSignature("order_1", "pay_1", checkoutSig("order_1", "pay_1").toUpperCase())).toBe(false);
  });
  it("verifies webhook signature over the exact raw body", () => {
    const raw = '{"event":"payment.captured"}';
    expect(rz.verifyWebhookSignature(raw, sign(WEBHOOK_SECRET, raw))).toBe(true);
    expect(rz.verifyWebhookSignature(raw + " ", sign(WEBHOOK_SECRET, raw))).toBe(false); // re-serialised body must fail
    expect(rz.verifyWebhookSignature(raw, sign("other", raw))).toBe(false);
    expect(rz.verifyWebhookSignature(raw, "")).toBe(false);
  });
  it("webhook verification is off without a webhook secret", () => {
    const p = new RazorpayProvider({ keyId: KEY_ID, keySecret: KEY_SECRET, webhookSecret: null });
    expect(p.verifyWebhookSignature("{}", sign("", "{}"))).toBe(false);
    expect(hmacMatches("", "x", sign("", "x"))).toBe(false);
  });
});

describe("razorpayFromEnv", () => {
  it("returns null without keys", () => expect(razorpayFromEnv({})).toBeNull());
  it("refuses test keys in production unless explicitly allowed", () => {
    const env = { RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "s", NODE_ENV: "production" };
    expect(razorpayFromEnv(env)).toBeNull();
    expect(razorpayFromEnv({ ...env, RAZORPAY_ALLOW_TEST: "1" })?.isTest).toBe(true);
    expect(razorpayFromEnv({ ...env, NODE_ENV: "development" })?.isTest).toBe(true);
    expect(razorpayFromEnv({ ...env, RAZORPAY_KEY_ID: "rzp_live_abc" })?.isTest).toBe(false);
  });
});

describe("RazorpayProvider over injected fetch", () => {
  it("creates orders with basic auth in paise and fetches/captures payments", async () => {
    const fake = new FakeRazorpay(); const rz = fake.provider();
    const o = await rz.createOrder({ amountPaise: 59000, receipt: "r1", notes: { a: "b" } });
    const p = fake.pay(o.id, "authorized");
    expect((await rz.fetchPayment(p.id)).status).toBe("authorized");
    expect((await rz.capture(p.id, 59000)).status).toBe("captured");
    expect(fake.calls[0]).toMatchObject({ method: "POST", url: "https://api.razorpay.com/v1/orders", body: { amount: 59000, currency: "INR", receipt: "r1" } });
    expect(fake.calls[0]!.auth).toBe(`Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString("base64")}`);
    await expect(rz.fetchPayment("pay_nope")).rejects.toThrow(/Razorpay 404/);
  });
});

describe("GST", () => {
  it("intra-state (Telangana 36) splits CGST+SGST; inter-state is IGST", () => {
    expect(gstFor(3_000_000, "36", "36")).toMatchObject({ cgstPaise: 270_000, sgstPaise: 270_000, igstPaise: 0, totalPaise: 3_540_000 });
    expect(gstFor(3_000_000, "36", "29")).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 540_000, totalPaise: 3_540_000 });
  });
  it("unknown buyer state defaults to seller state (intra)", () => {
    expect(gstFor(10_000, "36", null).igstPaise).toBe(0);
  });
  it("odd paise: CGST+SGST always sum to the total tax", () => {
    const g = gstFor(10_005, "36", "36"); // tax = 1800.9 -> 1801
    expect(g.cgstPaise + g.sgstPaise).toBe(1801); expect(g.totalPaise).toBe(10_005 + 1801);
  });
  it("storedGst reproduces computeGst from the stored tax", () => {
    for (const base of [100, 9_999, 3_000_000, 123_457]) {
      for (const buyer of ["36", "29"]) {
        const g = computeGst(base, "36", buyer);
        expect(storedGst(base, g.totalPaise - base, buyer === "36")).toEqual(g);
      }
    }
  });
  it("financial year in IST", () => {
    expect(financialYear(D("2026-04-01T00:00:00Z"))).toBe("2026-27");
    expect(financialYearIst(D("2026-03-31T19:00:00Z"))).toBe("2026-27"); // 00:30 IST on 1 April
    expect(financialYearIst(D("2026-03-31T17:00:00Z"))).toBe("2025-26");
  });
  it("formats INR with Indian grouping", () => {
    expect(formatInr(1234567)).toBe("₹12,345.67");
    expect(formatInr(5, false)).toBe("0.05");
    expect(formatInr(12345678900, false)).toBe("12,34,56,789.00");
    expect(paiseToDecimal(-1505)).toBe("-15.05");
  });
});

describe("pro-rating and plan changes", () => {
  const start = D("2026-01-01T00:00:00Z"), end = D("2027-01-01T00:00:00Z");
  const single = { packId: "single", extraAgents: 0, pricePaise: 3_000_000, startsAt: start, endsAt: end };
  const team = { packId: "team", extraAgents: 0, pricePaise: 5_500_000 };
  it("upgrade is pro-rated by remaining term", () => {
    const mid = new Date(start.getTime() + (end.getTime() - start.getTime()) / 2);
    expect(planChange(single, team, mid)).toEqual({ kind: "upgrade", payPaise: prorateUpgrade(3_000_000, 5_500_000, mid, start, end) });
    expect(prorateUpgrade(3_000_000, 5_500_000, mid, start, end)).toBe(1_250_000);
    expect(planChange(single, team, D("2026-01-01T00:00:00Z"))).toEqual({ kind: "upgrade", payPaise: 2_500_000 });
  });
  it("downgrade has nothing to pay and waits for renewal", () => {
    expect(planChange({ ...single, packId: "team", pricePaise: 5_500_000 }, { packId: "single", extraAgents: 0, pricePaise: 3_000_000 }, D("2026-06-01"))).toEqual({ kind: "downgrade", payPaise: 0 });
  });
  it("same plan: renewal only inside the window; after expiry it is a new term", () => {
    const same = { packId: "single", extraAgents: 0, pricePaise: 3_000_000 };
    expect(planChange(single, same, D("2026-06-01")).kind).toBe("none");
    expect(planChange(single, same, new Date(end.getTime() - (RENEWAL_WINDOW_DAYS - 1) * DAY))).toEqual({ kind: "renew", payPaise: 3_000_000 });
    expect(planChange(single, same, new Date(end.getTime() + DAY))).toEqual({ kind: "new", payPaise: 3_000_000 });
    expect(planChange(null, same, D("2026-06-01"))).toEqual({ kind: "new", payPaise: 3_000_000 });
  });
  it("extra agents add-on is part of the plan price", () => {
    expect(planPricePaise({ packPricePaise: 3_000_000, extraAgents: 2, addonPricePaise: 1_000_000 })).toBe(5_000_000);
    const upExtra = planChange(single, { packId: "single", extraAgents: 1, pricePaise: 4_000_000 }, D("2026-07-02T00:00:00Z"));
    expect(upExtra.kind).toBe("upgrade");
  });
});

describe("renewal windows and expiry behaviour", () => {
  const ends = D("2027-01-01T00:00:00Z");
  it("sends 30, then 15, then 7 once each", () => {
    expect(dueReminder(ends, new Date(ends.getTime() - 31 * DAY), [])).toEqual({ send: null, skipped: [] });
    expect(dueReminder(ends, new Date(ends.getTime() - 30 * DAY), [])).toEqual({ send: 30, skipped: [] });
    expect(dueReminder(ends, new Date(ends.getTime() - 29 * DAY), [30])).toEqual({ send: null, skipped: [] });
    expect(dueReminder(ends, new Date(ends.getTime() - 15 * DAY), [30])).toEqual({ send: 15, skipped: [] });
    expect(dueReminder(ends, new Date(ends.getTime() - 7 * DAY), [30, 15])).toEqual({ send: 7, skipped: [] });
    expect(dueReminder(ends, new Date(ends.getTime() - 3 * DAY), [30, 15, 7])).toEqual({ send: null, skipped: [] });
  });
  it("after downtime only the most urgent window fires; missed larger ones are skipped", () => {
    expect(dueReminder(ends, new Date(ends.getTime() - 6 * DAY), [])).toEqual({ send: 7, skipped: [30, 15] });
  });
  it("no reminder once expired", () => expect(dueReminder(ends, new Date(ends.getTime() + 1), [])).toEqual({ send: null, skipped: [] }));
  it("access: active, then read-only grace, then locked", () => {
    expect(accessState(ends, new Date(ends.getTime() - 1), 15)).toBe("active");
    expect(accessState(ends, ends, 15)).toBe("grace");
    expect(accessState(ends, new Date(ends.getTime() + 14 * DAY), 15)).toBe("grace");
    expect(accessState(ends, new Date(ends.getTime() + 15 * DAY), 15)).toBe("locked");
  });
});

describe("bundled minutes then wallet", () => {
  it("bundled minutes are consumed first, the remainder is charged to the wallet", () => {
    const c = chargeUsage(5, 3, 700);
    expect(c).toMatchObject({ bundledUsed: 3, chargedMinutes: 2, amountPaise: 1400 });
    expect(deductWallet({ balancePaise: 10_000, creditLimitPaise: 0 }, c.amountPaise).balancePaise).toBe(8_600);
    expect(chargeUsage(2, 3, 700)).toMatchObject({ bundledUsed: 2, amountPaise: 0 });
    expect(chargeUsage(2, 0, 700).amountPaise).toBe(1400);
  });
});

describe("margin math", () => {
  const row = (o: Partial<FinanceRow>): FinanceRow => ({ month: "2026-12", tenantId: "t1", tenantName: "Acme", productId: "p1", productSlug: "calling", productName: "Calling Agents",
    packRevenuePaise: 0, usageRevenuePaise: 0, providerCostPaise: 0, minutes: 0, units: 0, ...o });
  it("gross margin in paise and %", () => {
    const t = totalsOf([row({ packRevenuePaise: 3_000_000, usageRevenuePaise: 70_000, providerCostPaise: 35_500, minutes: 100, units: 100 })]);
    expect(t).toMatchObject({ revenuePaise: 3_070_000, grossMarginPaise: 3_034_500, usageMarginPaise: 34_500, minutes: 100 });
    expect(t.usageMarginPct).toBe(49.29);
    expect(t.grossMarginPct).toBe(98.84);
  });
  it("no revenue => margin % is null, margin is negative cost", () => {
    const t = totalsOf([row({ providerCostPaise: 500 })]);
    expect(t.grossMarginPct).toBeNull(); expect(t.grossMarginPaise).toBe(-500);
    expect(pct(1, 0)).toBeNull();
  });
  it("per-minute margin at the default rate over Sarvam cost reference", () => {
    expect(perUnitMargin(700, 355)).toEqual({ marginPaise: 345, marginPct: 49.29 });
  });
  it("groups by tenant, product and month; totals are consistent", () => {
    const rows = [row({ usageRevenuePaise: 100 }), row({ tenantId: "t2", tenantName: "Zed", usageRevenuePaise: 300, providerCostPaise: 100 }), row({ month: "2027-01", usageRevenuePaise: 50 })];
    const byTenant = groupFinance(rows, "tenant"); expect(byTenant.map(g => g.label)).toEqual(["Zed", "Acme"]); expect(byTenant[1]!.revenuePaise).toBe(150);
    expect(groupFinance(rows, "month").map(g => g.key)).toEqual(["2026-12", "2027-01"]);
    expect(groupFinance(rows, "product")[0]!.revenuePaise).toBe(450);
    expect(groupFinance(rows, "tenant").reduce((a, g) => a + g.revenuePaise, 0)).toBe(totalsOf(rows).revenuePaise);
  });
  it("CSV escapes quotes/commas and guards against formula injection", () => {
    expect(toCsv(["a", "b"], [['x,"y"', "=cmd()"], ["-5.00", "ok"]])).toBe('a,b\r\n"x,""y""",\'=cmd()\r\n-5.00,ok\r\n');
    const csv = financeCsv(groupFinance([row({ usageRevenuePaise: 1234, providerCostPaise: 234 })], "tenant"), "tenant");
    expect(csv).toContain("Acme,0.00,12.34,12.34,2.34,10.00,81.04,0,GST excluded");
  });
});

describe("phone numbers on a plan", () => {
  const prices = { landlinePaise: 900_000, mobilePaise: 1_800_000 };
  it("the included landline is free; extras and mobiles are priced, a mobile first replacing an included landline", () => {
    expect(numbersPricePaise({ included: 1, extraLandlines: 0, mobiles: 0 }, prices)).toBe(0);
    expect(numbersPricePaise({ included: 1, extraLandlines: 1, mobiles: 0 }, prices)).toBe(900_000);
    expect(numbersPricePaise({ included: 1, extraLandlines: 0, mobiles: 1 }, prices)).toBe(900_000);       // upgrade: 18,000 - 9,000
    expect(numbersPricePaise({ included: 1, extraLandlines: 1, mobiles: 1 }, prices)).toBe(1_800_000);
    expect(numbersPricePaise({ included: 1, extraLandlines: 0, mobiles: 2 }, prices)).toBe(2_700_000);
    expect(numbersPricePaise({ included: 0, extraLandlines: 0, mobiles: 1 }, prices)).toBe(1_800_000);
  });
  it("allowance counts the included landlines a mobile did not replace", () => {
    expect(numberAllowance({ included: 1, extraLandlines: 0, mobiles: 0 })).toEqual({ landlines: 1, mobiles: 0 });
    expect(numberAllowance({ included: 1, extraLandlines: 0, mobiles: 1 })).toEqual({ landlines: 0, mobiles: 1 });
    expect(numberAllowance({ included: 1, extraLandlines: 2, mobiles: 3 })).toEqual({ landlines: 2, mobiles: 3 });
  });
  it("plan price adds numbers to pack and agents", () => {
    expect(planPricePaise({ packPricePaise: 3_000_000, extraAgents: 1, addonPricePaise: 1_000_000, numbers: { included: 1, extraLandlines: 1, mobiles: 0 }, numberPrices: prices })).toBe(4_900_000);
    expect(planPricePaise({ packPricePaise: 3_000_000, extraAgents: 0, addonPricePaise: 0 })).toBe(3_000_000);
  });
  it("adding a number mid-term is a pro-rated upgrade; removing one waits for renewal; same numbers is not a change", () => {
    const now = D("2026-07-01T00:00:00Z");
    const cur = { packId: "p", extraAgents: 0, extraLandlines: 0, mobileNumbers: 0, pricePaise: 3_000_000, startsAt: D("2026-01-01T00:00:00Z"), endsAt: D("2027-01-01T00:00:00Z") };
    const add = planChange(cur, { packId: "p", extraAgents: 0, extraLandlines: 1, mobileNumbers: 0, pricePaise: 3_900_000 }, now);
    expect(add.kind).toBe("upgrade");
    expect(add.kind === "upgrade" && add.payPaise > 0 && add.payPaise < 900_000).toBe(true);
    expect(planChange({ ...cur, extraLandlines: 1, pricePaise: 3_900_000 }, { packId: "p", extraAgents: 0, extraLandlines: 0, mobileNumbers: 0, pricePaise: 3_000_000 }, now).kind).toBe("downgrade");
    expect(planChange(cur, { packId: "p", extraAgents: 0, extraLandlines: 0, mobileNumbers: 0, pricePaise: 3_000_000 }, now).kind).toBe("none");
  });
  it("labels the extras on orders and invoices", () => {
    expect(planExtrasLabel(0, 0, 0)).toBe("");
    expect(planExtrasLabel(1, 2, 1)).toBe(" + 1 extra agent(s) + 2 extra landline(s) + 1 mobile number(s)");
  });
});
