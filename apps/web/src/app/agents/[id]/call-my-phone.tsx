import { formatInr } from "@botbricks/core";
import { calledPersonDetail } from "@/lib/agents/constants";
import { testCallAction } from "../actions";

const input = "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const label = "block text-sm font-medium text-slate-700";

/** A real call to your own phone with this agent's saved settings, so you hear it before any customer does. */
export default function CallMyPhone({ agentId, columns, sample, ratePaise, anyHour }: { agentId: string; columns: string[]; sample: Record<string, string>; ratePaise: number; anyHour?: boolean }) {
  const person = calledPersonDetail(columns.map(key => ({ key })))?.key;
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="call-h">
      <h2 id="call-h" className="text-lg font-medium">Call my phone</h2>
      <p className="mt-1 text-sm text-slate-600">A real call using your last saved settings. It is billed like any other call ({formatInr(ratePaise)} per started minute, excl. GST) and its transcript and result are saved. {anyHour ? "As super admin you can test at any hour, so only call your own number late at night. Campaigns still run 9 AM to 9 PM IST." : "Calls are placed between 9 AM and 9 PM IST."}</p>
      <form action={testCallAction} className="mt-3">
        <input type="hidden" name="agentId" value={agentId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={label} htmlFor="test-phone">Your phone number</label><input id="test-phone" name="phone" inputMode="tel" autoComplete="tel" required className={input} placeholder="98765 43210" /></div>
          <div><label className={label} htmlFor="test-name">{person ? <code>{`{{${person}}}`}</code> : "Name the agent should use"}</label><input id="test-name" name="name" required maxLength={80} className={input} defaultValue={person ? sample[person] ?? "" : ""} placeholder="e.g. Mrs. Rao" />{person && <input type="hidden" name="nameVar" value={person} />}</div>
          {columns.filter(k => k !== person).map(k => (
            <div key={k}><label className={label} htmlFor={`test-${k}`}><code>{`{{${k}}}`}</code></label>
              <input id={`test-${k}`} name={`var_${k}`} maxLength={200} className={input} defaultValue={sample[k] ?? ""} placeholder="Sample value for this test" /></div>
          ))}
        </div>
        <button className="mt-3 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Call me now</button>
      </form>
    </section>
  );
}
