import { createServer } from "node:http";
import { HttpPlivoApi, plivoEnv } from "@botbricks/channels";
import { GeminiChat, PlivoTts, SarvamChat, SarvamStt, SarvamTts } from "@botbricks/voice-engine";
import { createVoiceServer } from "./server";
import { SarvamSttStream } from "./sarvam-stt-stream";
import { SarvamTtsStream } from "./sarvam-stream";
import { ElevenLabsTts, ElevenLabsTtsStream } from "./elevenlabs";
import { PlivoTtsStream } from "./plivo-stream";
import { routedTts, routedTtsStream } from "./tts";
import { loadSpeechModel } from "./voice-gate";
import { KrispVoiceIsolation } from "./krisp";

// One call's stray failure must never take down the server and every other call on it.
process.on("unhandledRejection", (e) => console.error("unhandled rejection", e instanceof Error ? e.stack : e));

const env = process.env;
const port = Number(env.PORT) || 8080;
const REQUIRED = ["SARVAM_API_KEY", "WEBHOOK_SIGNING_SECRET", "VOICE_SERVER_PUBLIC_URL", "RESULT_WEBHOOK_URL"];
const missing = REQUIRED.filter((k) => !env[k]);
const stopOn = (close: () => Promise<unknown>) => { for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => void close().then(() => process.exit(0))); };

if (missing.length) {
  // Stay up so the host can be set up first; take no calls until every key is in place.
  const waiting = createServer((req, res) => { res.writeHead(req.url === "/health" ? 200 : 503); res.end(req.url === "/health" ? "waiting for settings" : "not configured"); });
  waiting.listen(port, () => console.log(`voice-server waiting for settings: ${missing.join(", ")}`));
  stopOn(() => new Promise((r) => waiting.close(r)));
} else {
  const apiKey = env.SARVAM_API_KEY!;
  const plivo = plivoEnv(env);
  const pace = Number(env.VOICE_TTS_PACE) || undefined;
  // Plivo speaks (cheaper); VOICE_TTS_PROVIDER=sarvam turns that off.
  const koyal = plivo && env.VOICE_TTS_PROVIDER !== "sarvam" ? new PlivoTts({ authId: plivo.authId, authToken: plivo.authToken, apiBase: plivo.apiBase, pace }) : undefined;
  // ElevenLabs voices are offered to agents; without this key they are spoken by a Sarvam voice of the same gender.
  const eleven = env.ELEVENLABS_API_KEY ? { apiKey: env.ELEVENLABS_API_KEY, model: env.ELEVENLABS_MODEL || undefined, log: (m: string, x?: unknown) => console.log(m, x ?? "") } : undefined;
  // The AI speech detector (horns, fans, traffic are not a voice). Without it, loudness alone decides, as before.
  const speech = env.VOICE_AI_VAD === "off" ? undefined : await loadSpeechModel().catch((e) => { console.error("speech model not loaded", e instanceof Error ? e.message : e); return undefined; });
  console.log(`AI speech detector ${speech ? "on" : "off"}`);
  // Krisp cleans the caller's audio on businesses the super admin switched it on for; without a key it is never used.
  const krisp = env.KRISP_API_KEY ? new KrispVoiceIsolation({ apiKey: env.KRISP_API_KEY, log: (m, x) => console.log(m, x ?? "") }) : undefined;
  console.log(`Krisp voice isolation ${krisp ? "available" : "not set up (no KRISP_API_KEY)"}`);
  console.log(`Gemini ${env.GEMINI_API_KEY ? `available (${env.GEMINI_MODEL || "gemini-flash-latest"})` : "not set up (no GEMINI_API_KEY)"}`);
  // Time one short reply per Gemini model and thinking level at start-up, so the log shows which answer fast enough for a phone call.
  if (env.GEMINI_API_KEY) void (async () => {
    const models = [...new Set([env.GEMINI_MODEL || "gemini-flash-latest", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"])];
    for (const model of models) for (const effort of ["none", "minimal", "low"]) {
      const t0 = Date.now();
      try {
        const res = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
          method: "POST", signal: AbortSignal.timeout(15_000),
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.GEMINI_API_KEY}` },
          body: JSON.stringify({ model, reasoning_effort: effort, max_tokens: 200, messages: [{ role: "user", content: "Reply in one short Telugu sentence: say hello to a parent." }] }),
        });
        const headersMs = Date.now() - t0;
        const body = await res.text();
        console.log("Gemini speed check", JSON.stringify({ model, effort, status: res.status, headersMs, totalMs: Date.now() - t0, reply: body.slice(0, 160) }));
      } catch (e) { console.log("Gemini speed check", JSON.stringify({ model, effort, failedAfterMs: Date.now() - t0, error: String(e).slice(0, 160) })); }
    }
  })();
  const srv = createVoiceServer({
    speech, krisp,
    // The AI voice check and closeness check only watch (and log) unless VOICE_FILTERS=on: 11 Dec, more parents went unheard with them on.
    engineConfig: { filters: env.VOICE_FILTERS === "on" ? "on" : "shadow" },
    secret: env.WEBHOOK_SIGNING_SECRET!, publicUrl: env.VOICE_SERVER_PUBLIC_URL!,
    resultWebhookUrl: env.RESULT_WEBHOOK_URL!, // https://<app>/api/webhooks/voice/engine
    plivo: plivo ? new HttpPlivoApi(plivo) : undefined,
    log: (m, x) => console.log(m, x ?? ""),
    providersFor: (ctx) => ({
      stt: new SarvamStt({ apiKey, model: env.VOICE_STT_MODEL || "saaras:v4", mode: env.VOICE_STT_MODE, timeoutMs: 20_000 }),
      tts: routedTts(new SarvamTts({ apiKey, model: env.VOICE_TTS_MODEL || "bulbul:v4-flash", pace, timeoutMs: 20_000 }), koyal, (m, x) => console.log(m, x ?? ""), eleven ? new ElevenLabsTts({ ...eleven, timeoutMs: 8000 }) : undefined),
      // Live voice: only used by agents that have it switched on; the rest never open this connection.
      sttStream: new SarvamSttStream({ apiKey, model: env.VOICE_STT_MODEL || "saaras:v4", mode: env.VOICE_STT_MODE }),
      ttsStream: routedTtsStream(new SarvamTtsStream({ apiKey, model: env.VOICE_TTS_MODEL || "bulbul:v4-flash", pace, connectTimeoutMs: 2500 }), eleven ? new ElevenLabsTtsStream(eleven) : undefined,
        koyal && plivo ? new PlivoTtsStream({ authId: plivo.authId, authToken: plivo.authToken, apiBase: plivo.apiBase, pace, log: (m, x) => console.log(m, x ?? "") }) : undefined),
      // The business's chosen AI writes the replies: Gemini when picked and a key is set, otherwise the chosen Sarvam model.
      chat: ctx?.agent?.llm === "gemini" && env.GEMINI_API_KEY
        ? new GeminiChat({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, temperature: 0.4, maxTokens: 300, timeoutMs: 20_000 })
        : new SarvamChat({ apiKey, model: ctx?.agent?.llm && ctx.agent.llm.startsWith("sarvam-") ? ctx.agent.llm : env.VOICE_LLM_MODEL || "sarvam-105b", temperature: 0.4, maxTokens: 300, timeoutMs: 20_000 }),
      // The answers to a long questionnaire were cut off at the spoken-reply limit, and the whole call was lost.
      // The after-call notes (class, WhatsApp, campus, result) are read by the same AI the business chose for the replies.
      notes: ctx?.agent?.llm === "gemini" && env.GEMINI_API_KEY
        ? new GeminiChat({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, temperature: 0.1, maxTokens: 2000, timeoutMs: 40_000 })
        : new SarvamChat({ apiKey, model: env.VOICE_LLM_MODEL || "sarvam-105b", temperature: 0.1, maxTokens: 2000, timeoutMs: 40_000 }),
    }),
  });
  await srv.listen(port);
  console.log(`voice-server listening on ${port}`);
  stopOn(() => srv.close());
}
