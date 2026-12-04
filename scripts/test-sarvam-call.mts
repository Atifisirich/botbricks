/**
 * One real test call through the Sarvam adapter.  Usage:
 *   set -a; . ./.env; set +a; SARVAM_API_KEY=proxy-injected TEST_TO=+91XXXXXXXXXX npx tsx scripts/test-sarvam-call.mts
 * (The key is injected by the sandbox proxy; locally put your real key in SARVAM_API_KEY.)
 * Result webhook goes to APP_BASE_URL, so until the app is deployed read the transcript in the Sarvam dashboard.
 */
import { SarvamAgentsProvider, sarvamAgentsEnv } from "../packages/channels/src/index";

const to = process.env.TEST_TO ?? "";
if (!/^\+91[6-9]\d{9}$/.test(to)) throw new Error("Set TEST_TO to an Indian mobile in E.164, e.g. +919876543210");
const env = sarvamAgentsEnv({ ...process.env, APP_BASE_URL: process.env.APP_BASE_URL ?? "https://botbricks.example.com", WEBHOOK_SIGNING_SECRET: process.env.WEBHOOK_SIGNING_SECRET ?? "test-only-secret" });
if (!env) throw new Error("Missing SARVAM_* settings (see .env)");
const p = new SarvamAgentsProvider(env, () => "Sloka Demo School");
const { providerRef } = await p.start({
  tenantId: "test", conversationId: crypto.randomUUID(), to,
  agent: { agentId: "test", version: 1, name: "Asha", languages: ["en", "hi"], maxDurationSec: 180, outcomes: ["Promised to pay", "Call back later", "Not interested"], knowledge: ["Fee due date is the 10th of every month.", "Fees can be paid at the school office or online."], voicemail: "hangup",
    openingLine: "Hello, this is an automated assistant calling on behalf of Sloka Demo School. This call may be recorded.",
    instructions: "This is a TEST call. Politely remind {{parent_name}} that the fee of {{fee_due}} for {{student_name}} is due, and ask on which date they will pay.",
    fields: [{ key: "promise_date", label: "Date they will pay", type: "date" }] },
  vars: { parent_name: "Parent", student_name: "Riya", fee_due: "Rs 12,000" },
});
console.log("Call accepted. Sarvam attempt id:", providerRef);
