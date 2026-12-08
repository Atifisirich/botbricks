"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { btn, card, input, label } from "@/lib/campaigns/ui";
import { signupAction } from "./actions";
import { parseSignupMessage } from "./signup-message";

/**
 * "Connect WhatsApp": Meta Embedded Signup (v4) in a popup. Meta answers twice, in either order: a message event with the
 * account and number ids, and the login callback with a one-time code. When both are in, the server finishes the job.
 */
interface FacebookSdk {
  init(o: Record<string, unknown>): void;
  login(cb: (r: { authResponse?: { code?: string } | null }) => void, o: Record<string, unknown>): void;
}
declare global { interface Window { FB?: FacebookSdk; fbAsyncInit?: () => void } }

export default function ConnectWithMeta({ appId, configId, graphVersion, agents, agentId }: {
  appId: string; configId: string; graphVersion: string; agents: { id: string; name: string }[]; agentId: string;
}) {
  const router = useRouter();
  const [agent, setAgent] = useState(agentId);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const got = useRef<{ code?: string; wabaId?: string; phoneNumberId?: string; sent?: boolean }>({});
  const agentRef = useRef(agent);
  agentRef.current = agent;

  const finish = useCallback(async () => {
    const g = got.current;
    if (g.sent || !g.code || !g.wabaId || !g.phoneNumberId) return;
    g.sent = true;
    setBusy(true); setMsg({});
    const r = await signupAction({ code: g.code, wabaId: g.wabaId, phoneNumberId: g.phoneNumberId, agentId: agentRef.current })
      .catch(() => ({ error: "Something went wrong. Please try again.", ok: undefined }));
    setBusy(false); setMsg(r);
    if (r.ok) router.refresh();
  }, [router]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = parseSignupMessage(e.origin, e.data);
      if (!m) return;
      if (m.kind === "cancel") { setBusy(false); setMsg({ error: m.message }); return; }
      got.current.wabaId = m.wabaId; got.current.phoneNumberId = m.phoneNumberId;
      void finish();
    };
    window.addEventListener("message", onMessage);
    const init = () => { window.FB!.init({ appId, autoLogAppEvents: false, xfbml: false, version: graphVersion }); setReady(true); };
    if (window.FB) init();
    else {
      window.fbAsyncInit = init;
      if (!document.getElementById("facebook-jssdk")) {
        const s = document.createElement("script");
        s.id = "facebook-jssdk"; s.src = "https://connect.facebook.net/en_US/sdk.js"; s.async = true; s.defer = true; s.crossOrigin = "anonymous";
        s.onerror = () => { s.remove(); setMsg({ error: "Meta's sign-in script did not load. Turn off ad blockers for this page and reload." }); };
        document.body.appendChild(s);
      }
    }
    return () => window.removeEventListener("message", onMessage);
  }, [appId, graphVersion, finish]);

  const start = () => {
    if (!agentRef.current) { setMsg({ error: "Choose the agent that answers this number first." }); return; }
    got.current = {}; setMsg({});
    // Called straight from the click so the browser allows the popup. The SDK refuses async callbacks.
    window.FB!.login(response => {
      const code = response.authResponse?.code;
      if (!code) { setMsg(m => m.error ? m : { error: "The connection was not finished. Press the button again and click Finish in the Meta window." }); return; }
      got.current.code = code;
      void finish();
    }, { config_id: configId, response_type: "code", override_default_response_type: true, extras: { setup: {} } });
  };

  return (
    <div className={`${card} grid gap-3`}>
      <h3 className="font-medium">Connect with Meta</h3>
      <p className="text-sm text-slate-600">Sign in with Facebook, pick your business and verify your number. Use a number that is not on the WhatsApp or WhatsApp Business app on any phone.</p>
      <div className="sm:max-w-sm"><label htmlFor="wa-signup-agent" className={label}>Agent that answers</label>
        <select id="wa-signup-agent" value={agent} onChange={e => setAgent(e.target.value)} className={input}>
          <option value="" disabled>Choose an agent</option>
          {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></div>
      <div><button type="button" onClick={start} disabled={!ready || busy} className={btn}>{busy ? "Connecting…" : "Connect WhatsApp"}</button></div>
      {msg.error && <p role="alert" className="text-sm text-red-700">{msg.error}</p>}
      {msg.ok && <p role="status" className="text-sm text-green-700">{msg.ok}</p>}
      <p className="text-xs text-slate-500">Meta charges you for messages directly: add a payment method in <a className="text-brand underline" href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noreferrer">WhatsApp Manager</a> before sending.</p>
    </div>
  );
}
