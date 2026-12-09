"use client";
import { useState, type ReactNode } from "react";

import { AGENT_TABS, type AgentTab } from "./agent-tab-list";

/**
 * One page, five tabs. Everything stays on the page (so unsaved edits are kept when you change tab);
 * the parts that do not belong to the open tab are hidden. A part says where it belongs with data-pane="script details".
 */
export default function AgentTabs({ initial, children }: { initial: AgentTab; children: ReactNode }) {
  const [tab, setTab] = useState<AgentTab>(initial);
  const choose = (t: AgentTab) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t); url.searchParams.delete("ok"); url.searchParams.delete("error"); url.searchParams.delete("msg");
    window.history.replaceState(null, "", url);
  };
  const css = AGENT_TABS.map(([t]) => `[data-tab="${t}"] [data-pane]:not([data-pane~="${t}"]){display:none}`).join("");
  return (
    <div data-tab={tab} className="min-w-0 space-y-5">
      <style>{css}</style>
      <div role="tablist" aria-label="Parts of this agent" className="sticky top-0 z-20 -mx-4 overflow-x-auto border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:mx-0 sm:px-0">
        <div className="flex min-w-max gap-1">
          {AGENT_TABS.map(([t, label]) => (
            <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} onClick={() => choose(t)}
              className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold ${tab === t ? "border-brand text-brand" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{label}</button>))}
        </div>
      </div>
      <div role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-w-0 space-y-6">{children}</div>
    </div>
  );
}
