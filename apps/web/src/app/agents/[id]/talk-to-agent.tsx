"use client";
import { useEffect, useRef, useState } from "react";
import { calledPersonDetail } from "@/lib/agents/constants";
import { browserTalkAction } from "../actions";

const input = "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const label = "block text-sm font-medium text-slate-700";
const RATE = 16000;

/** Turns the microphone into 20 ms frames of 16-bit, 16 kHz samples, whatever rate the computer records at. */
const MIC_WORKLET = `class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / ${RATE}; this.at = 0; this.out = new Int16Array(320); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
    for (; this.at < ch.length; this.at += this.step) {
      const v = Math.max(-1, Math.min(1, ch[Math.floor(this.at)]));
      this.out[this.n++] = v < 0 ? v * 32768 : v * 32767;
      if (this.n === 320) { this.port.postMessage(this.out.buffer, [this.out.buffer]); this.out = new Int16Array(320); this.n = 0; }
    }
    this.at -= ch.length; return true;
  }
}
registerProcessor("mic", Mic);`;

type Turn = { role: string; text: string };
type State = "idle" | "starting" | "live" | "ended";

/** Talk to the saved agent from this page: the same voice, listening and AI as a phone call, with no phone. */
export default function TalkToAgent({ agentId, columns, sample }: { agentId: string; columns: string[]; sample: Record<string, string> }) {
  const person = calledPersonDetail(columns.map(key => ({ key })))?.key;
  const [state, setState] = useState<State>("idle");
  const [err, setErr] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [secs, setSecs] = useState(0);
  const [limit, setLimit] = useState(300);
  const stopRef = useRef<() => void>(() => undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => () => stopRef.current(), []);
  useEffect(() => {
    if (state !== "live") return;
    const t = setInterval(() => setSecs(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  async function start() {
    setErr(""); setTurns([]); setSecs(0); setState("starting");
    let mic: MediaStream | undefined, ctx: AudioContext | undefined, ws: WebSocket | undefined;
    const playing = new Set<AudioBufferSourceNode>();
    let next = 0;
    const stopAudio = () => { for (const s of playing) { try { s.stop(); } catch { /* already stopped */ } } playing.clear(); next = 0; };
    const stop = () => {
      stopAudio();
      mic?.getTracks().forEach(t => t.stop());
      if (ws && ws.readyState <= WebSocket.OPEN) { try { ws.send(JSON.stringify({ type: "stop" })); } catch { /* closing */ } ws.close(); }
      void ctx?.close().catch(() => undefined);
      stopRef.current = () => undefined;
      setState(s => (s === "idle" ? s : "ended"));
    };
    stopRef.current = stop;
    try {
      // Ask for the microphone first: without it there is nothing to start.
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      const name = (e as { name?: string }).name;
      setErr(name === "NotFoundError" ? "No microphone was found. Plug one in (or connect your headset), then try again."
        : name === "NotReadableError" ? "Another app is using the microphone. Close it (a call or a meeting), then try again."
        : "The microphone is blocked. Click the icon at the left of the address bar, allow the microphone for this site, then try again.");
      setState("idle"); stopRef.current = () => undefined; return;
    }
    const f = new FormData(formRef.current ?? undefined);
    const vars: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (typeof v === "string" && v.trim()) vars[k] = v.trim();
    if (person && vars[person]) { vars.name = vars[person]!; vars.contact_name = vars[person]!; }
    const r = await browserTalkAction(agentId, vars);
    if (!r.ok) { mic.getTracks().forEach(t => t.stop()); setErr(r.message); setState("idle"); stopRef.current = () => undefined; return; }
    setLimit(r.seconds);
    try {
      ctx = new AudioContext();
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([MIC_WORKLET], { type: "application/javascript" })));
      const node = new AudioWorkletNode(ctx, "mic");
      const silent = ctx.createGain(); silent.gain.value = 0;
      ctx.createMediaStreamSource(mic).connect(node).connect(silent).connect(ctx.destination);
      ws = new WebSocket(r.url);
      ws.binaryType = "arraybuffer";
      const sock = ws, audio = ctx;
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => { if (sock.readyState === WebSocket.OPEN) sock.send(e.data); };
      sock.onopen = () => setState("live");
      sock.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
        if (typeof e.data === "string") {
          const m = JSON.parse(e.data) as { type: string; turns?: Turn[] };
          if (m.type === "clear") stopAudio();
          else if (m.type === "transcript" && m.turns) setTurns(m.turns);
          return;
        }
        const pcm = new DataView(e.data), n = pcm.byteLength >> 1;
        if (!n) return;
        const buf = audio.createBuffer(1, n, RATE), out = buf.getChannelData(0);
        for (let i = 0; i < n; i++) out[i] = pcm.getInt16(i * 2, true) / 32768;
        const src = audio.createBufferSource(); src.buffer = buf; src.connect(audio.destination);
        const at = Math.max(audio.currentTime + 0.04, next);
        src.start(at); next = at + buf.duration;
        playing.add(src); src.onended = () => playing.delete(src);
      };
      sock.onclose = () => { // Let the last words play out before the microphone goes.
        const left = Math.max(0, next - audio.currentTime);
        setTimeout(stop, left * 1000 + 200);
      };
      sock.onerror = () => setErr("The connection to the voice server dropped.");
    } catch (e) {
      console.error(e); setErr("This browser could not start the talk. Try Chrome or Edge."); stop(); setState("idle");
    }
  }

  const live = state === "live" || state === "starting";
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="talk-h">
      <h2 id="talk-h" className="text-lg font-medium">Talk to the agent</h2>
      <p className="mt-1 text-sm text-slate-600">Talk to your last saved agent here, with your computer&apos;s microphone. It uses the same voice, listening and AI as a phone call, but no phone. Nothing is saved and the business is not charged. Use headphones so the agent does not hear itself.</p>
      <form ref={formRef} className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={e => e.preventDefault()}>
        {columns.map(k => (
          <div key={k}><label className={label} htmlFor={`talk-${k}`}>{k === person ? "Name the agent should use" : <code>{`{{${k}}}`}</code>}</label>
            <input id={`talk-${k}`} name={k} maxLength={200} disabled={live} className={input} defaultValue={sample[k] ?? ""} placeholder={k === person ? "e.g. Mrs. Rao" : "Sample value for this talk"} /></div>
        ))}
      </form>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {!live
          ? <button type="button" onClick={start} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{state === "ended" ? "Talk again" : "Start talking"}</button>
          : <button type="button" onClick={() => stopRef.current()} className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700">End</button>}
        {state === "starting" && <span className="text-sm text-slate-500">Connecting…</span>}
        {state === "live" && <span className="flex items-center gap-2 text-sm text-slate-700"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-red-600" aria-hidden />Live · {mmss(secs)} of {mmss(limit)}</span>}
        {state === "ended" && <span className="text-sm text-slate-500">Ended after {mmss(secs)}.</span>}
      </div>
      {err && <div role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{err}</div>}
      {turns.length > 0 && (
        <div className="mt-4 max-h-96 space-y-2 overflow-y-auto" aria-live="polite">
          {turns.map((t, i) => (
            <div key={i} className={`flex ${t.role === "agent" ? "justify-start" : "justify-end"}`}>
              <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${t.role === "agent" ? "bg-blue-50 text-slate-900" : "bg-slate-100 text-slate-900"}`}>
                <div className="mb-0.5 text-xs text-slate-500">{t.role === "agent" ? "Agent" : "You"}</div>{t.text}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
