import { HttpVobizApi, vobizEnv } from "@botbricks/channels";
import { SarvamChat, SarvamStt, SarvamTts } from "@botbricks/voice-engine";
import { createVoiceServer } from "./server";

const env = process.env;
const need = (k: string) => { const v = env[k]; if (!v) { console.error(`Missing env ${k}`); process.exit(1); } return v; };
const apiKey = need("SARVAM_API_KEY");
const secret = need("WEBHOOK_SIGNING_SECRET");
const publicUrl = need("VOICE_SERVER_PUBLIC_URL");
const resultWebhookUrl = need("RESULT_WEBHOOK_URL"); // e.g. https://app.botbricks.in/api/webhooks/voice/vobiz
const vb = vobizEnv(env);

const srv = createVoiceServer({
  secret, publicUrl, resultWebhookUrl,
  vobiz: vb ? new HttpVobizApi(vb) : undefined,
  log: (m, x) => console.log(m, x ?? ""),
  providersFor: () => ({
    stt: new SarvamStt({ apiKey, model: env.VOICE_STT_MODEL || "saarika:v2.5", mode: env.VOICE_STT_MODE, timeoutMs: 20_000 }),
    tts: new SarvamTts({ apiKey, model: env.VOICE_TTS_MODEL || "bulbul:v4-flash", pace: Number(env.VOICE_TTS_PACE) || undefined, timeoutMs: 20_000 }),
    chat: new SarvamChat({ apiKey, model: env.VOICE_LLM_MODEL || "sarvam-105b", temperature: 0.4, maxTokens: 300, timeoutMs: 20_000 }),
  }),
});
const port = await srv.listen(Number(env.PORT) || 8080);
console.log(`voice-server listening on ${port}`);
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => void srv.close().then(() => process.exit(0)));
