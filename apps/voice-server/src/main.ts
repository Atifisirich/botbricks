import { VoiceLibrary } from "./voice-library";
import { createServer } from "node:http";
import { HttpPlivoApi, plivoEnv } from "@botbricks/channels";
import { FallbackChat, GeminiChat, PlivoTts, SarvamChat, SarvamStt, SarvamTts } from "@botbricks/voice-engine";
import { createVoiceServer } from "./server";
import { SarvamSttStream } from "./sarvam-stt-stream";
import { SarvamTtsStream } from "./sarvam-stream";
import { ElevenLabsTts, ElevenLabsTtsStream } from "./elevenlabs";
import { CartesiaTts, CartesiaTtsStream } from "./cartesia";
import { InworldTts, InworldTtsStream } from "./inworld";
import { PlivoTtsStream } from "./plivo-stream";
import { routedTts, routedTtsStream } from "./tts";
import { loadSpeechModel } from "./voice-gate";
import { KrispVoiceIsolation } from "./krisp";

// One call's stray failure must never take down the server and every other call on it.
process.on("unhandledRejection", (e) => console.error("unhandled rejection", e instanceof Error ? e.stack : e));

const env = process.env;
/** Gemini models, measured 13 Dec from this server: full Flash always thinks first (6-12 s a reply), Flash-Lite answers in about 0.5 s.
 *  So both use Flash-Lite. On 25 reviewed Sloka calls it read 23 fully correctly, at about 7 paise and 1.3 s a call. */
const REPLY_MODEL = env.GEMINI_REPLY_MODEL || "gemini-3.5-flash-lite";
const NOTES_MODEL = env.GEMINI_MODEL || REPLY_MODEL;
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
  // Premium 2 (Cartesia) and Premium 3 (Inworld), the same way: without the key, a Sarvam voice of the same gender speaks.
  const cartesia = env.CARTESIA_API_KEY ? { apiKey: env.CARTESIA_API_KEY, model: env.CARTESIA_MODEL || undefined, log: (m: string, x?: unknown) => console.log(m, x ?? "") } : undefined;
  const inworld = env.INWORLD_API_KEY ? { apiKey: env.INWORLD_API_KEY, model: env.INWORLD_MODEL || undefined, log: (m: string, x?: unknown) => console.log(m, x ?? "") } : undefined;
  console.log(`Premium voices: ElevenLabs ${eleven ? "on" : "off"}, Cartesia ${cartesia ? `on (${cartesia.model ?? "sonic-3.6"})` : "off"}, Inworld ${inworld ? `on (${inworld.model ?? "inworld-tts-2-flash"})` : "off"}`);
  // The AI speech detector (horns, fans, traffic are not a voice). Without it, loudness alone decides, as before.
  const speech = env.VOICE_AI_VAD === "off" ? undefined : await loadSpeechModel().catch((e) => { console.error("speech model not loaded", e instanceof Error ? e.message : e); return undefined; });
  console.log(`AI speech detector ${speech ? "on" : "off"}`);
  // Krisp cleans the caller's audio on businesses the super admin switched it on for; without a key it is never used.
  const krisp = env.KRISP_API_KEY ? new KrispVoiceIsolation({ apiKey: env.KRISP_API_KEY, log: (m, x) => console.log(m, x ?? "") }) : undefined;
  console.log(`Krisp voice isolation ${krisp ? "available" : "not set up (no KRISP_API_KEY)"}`);
  console.log(`Gemini ${env.GEMINI_API_KEY ? `available (replies ${REPLY_MODEL}, after-call notes ${NOTES_MODEL})` : "not set up (no GEMINI_API_KEY)"}`);
  // Time one short reply from each Gemini model in use at start-up, so the log shows the speed before a caller depends on it.
  if (env.GEMINI_API_KEY) void (async () => {
    for (const [use, g] of [["replies", new GeminiChat({ apiKey: env.GEMINI_API_KEY!, model: REPLY_MODEL, effort: "minimal", maxTokens: 300, timeoutMs: 20_000 })],
                            ["after-call notes", new GeminiChat({ apiKey: env.GEMINI_API_KEY!, model: NOTES_MODEL, effort: "low", maxTokens: 8000, timeoutMs: 60_000 })]] as const) {
      const t0 = Date.now(); let first = 0;
      try {
        for await (const d of g.stream([{ role: "user", content: "Reply in one short Telugu sentence: say hello to a parent." }])) if (d.text) first ||= Date.now() - t0;
        console.log("Gemini speed check", JSON.stringify({ use, model: g.model, firstWordMs: first, totalMs: Date.now() - t0 }));
      } catch (e) { console.log("Gemini speed check failed", JSON.stringify({ use, model: g.model, ms: Date.now() - t0, error: String(e).slice(0, 200) })); }
    }
  })();
  const srv = createVoiceServer({
    speech, krisp,
    library: new VoiceLibrary({ cartesia: env.CARTESIA_API_KEY, inworld: env.INWORLD_API_KEY }),
    // The AI voice check and closeness check only watch (and log) unless VOICE_FILTERS=on: 11 Dec, more parents went unheard with them on.
    engineConfig: { filters: env.VOICE_FILTERS === "on" ? "on" : "shadow" },
    secret: env.WEBHOOK_SIGNING_SECRET!, publicUrl: env.VOICE_SERVER_PUBLIC_URL!,
    resultWebhookUrl: env.RESULT_WEBHOOK_URL!, // https://<app>/api/webhooks/voice/engine
    plivo: plivo ? new HttpPlivoApi(plivo) : undefined,
    log: (m, x) => console.log(m, x ?? ""),
    providersFor: (ctx) => ({
      stt: new SarvamStt({ apiKey, model: env.VOICE_STT_MODEL || "saaras:v4", mode: env.VOICE_STT_MODE, timeoutMs: 20_000 }),
      tts: routedTts(new SarvamTts({ apiKey, model: env.VOICE_TTS_MODEL || "bulbul:v4-flash", pace, timeoutMs: 20_000 }), koyal, (m, x) => console.log(m, x ?? ""), eleven ? new ElevenLabsTts({ ...eleven, timeoutMs: 8000 }) : undefined,
        { cartesia: cartesia ? new CartesiaTts({ ...cartesia, timeoutMs: 8000 }) : undefined, inworld: inworld ? new InworldTts({ ...inworld, timeoutMs: 8000 }) : undefined }),
      // Live voice: only used by agents that have it switched on; the rest never open this connection.
      sttStream: new SarvamSttStream({ apiKey, model: env.VOICE_STT_MODEL || "saaras:v4", mode: env.VOICE_STT_MODE }),
      ttsStream: routedTtsStream(new SarvamTtsStream({ apiKey, model: env.VOICE_TTS_MODEL || "bulbul:v4-flash", pace, connectTimeoutMs: 2500 }), eleven ? new ElevenLabsTtsStream(eleven) : undefined,
        koyal && plivo ? new PlivoTtsStream({ authId: plivo.authId, authToken: plivo.authToken, apiBase: plivo.apiBase, pace, log: (m, x) => console.log(m, x ?? "") }) : undefined,
        { cartesia: cartesia ? new CartesiaTtsStream(cartesia) : undefined, inworld: inworld ? new InworldTtsStream(inworld) : undefined }),
      // The business's chosen AI writes the replies: Gemini when picked and a key is set, otherwise the chosen Sarvam model.
      chat: ctx?.agent?.llm === "gemini" && env.GEMINI_API_KEY
        ? new GeminiChat({ apiKey: env.GEMINI_API_KEY, model: REPLY_MODEL, effort: "minimal", temperature: 0.4, maxTokens: 300, timeoutMs: 20_000 })
        : new SarvamChat({ apiKey, model: ctx?.agent?.llm && ctx.agent.llm.startsWith("sarvam-") ? ctx.agent.llm : env.VOICE_LLM_MODEL || "sarvam-105b", temperature: 0.4, maxTokens: 300, timeoutMs: 20_000 }),
      // The answers to a long questionnaire were cut off at the spoken-reply limit, and the whole call was lost.
      // The after-call notes (class, WhatsApp, campus, result) are read by Gemini when the business chose it, for the replies or only for this.
      notes: (ctx?.agent?.llm === "gemini" || ctx?.agent?.llm === "gemini-notes") && env.GEMINI_API_KEY
        ? new FallbackChat(
            new GeminiChat({ apiKey: env.GEMINI_API_KEY, model: NOTES_MODEL, effort: "low", temperature: 0.1, maxTokens: 4000, timeoutMs: 25_000 }),
            new SarvamChat({ apiKey, model: env.VOICE_LLM_MODEL || "sarvam-105b", temperature: 0.1, maxTokens: 2000, timeoutMs: 30_000 }),
            15_000)
        : new SarvamChat({ apiKey, model: env.VOICE_LLM_MODEL || "sarvam-105b", temperature: 0.1, maxTokens: 2000, timeoutMs: 40_000 }),
    }),
  });
  await srv.listen(port);
  console.log(`voice-server listening on ${port}`);
  stopOn(() => srv.close());
}
