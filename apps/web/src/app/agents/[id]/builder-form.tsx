"use client";
import { useRef, useState, useTransition } from "react";
import { FIELD_TYPES, FIELD_TYPE_LABELS, LANGUAGES, MAX_DURATION_MAX, MAX_DURATION_MIN, VOICEMAIL_LABELS, VOICEMAIL_MODES, columnVarsIn, fillPlaceholders, slugifyKey, type FieldType, type VoicemailMode } from "@/lib/agents/constants";
import { saveAgentAction, voiceSampleAction, type SaveResult } from "../actions";
import LibraryPicker from "./voice-library";
import { familyVars } from "@botbricks/core/src/family";

/** Said for languages the opening line is not written in. */
const SAMPLE: Record<string, string> = {
  en: "Hello! There is a free scholarship test on Sunday. Which class is your child in?",
  hi: "Namaste जी! Sunday को free scholarship test है। आपका बच्चा किस class में है?",
  te: "నమస్కారం అండీ! Sunday న free scholarship test ఉంది. మీ పిల్లలు ఏ class చదువుతున్నారు?",
  kn: "ನಮಸ್ಕಾರ! Sunday ದಿನ free scholarship test ಇದೆ. ನಿಮ್ಮ ಮಗು ಯಾವ class ಓದುತ್ತಿದೆ?",
  ta: "வணக்கம்! Sunday அன்று free scholarship test இருக்கிறது. உங்கள் குழந்தை எந்த class படிக்கிறார்?",
};

export interface FieldRow { key: string; label: string; type: FieldType; options?: string[]; required: boolean; keyTouched?: boolean }
type Sliders = { pace?: number; volume?: number; pitch?: number; expressiveness?: number };
type Tuning = Sliders & { /** Live voice: the whole reply is spoken as one piece. */ streaming?: boolean; /** Waits through pauses and ignores "hmm" while the agent talks. */ smartTurns?: boolean };
export interface BuilderInitial {
  name: string; job: string; description: string; voiceId: string; languages: string[]; openingLine: string; instructions: string; overview: string; style: string; rules: string; knowledgeText: string;
  voiceTuning: Tuning;
  languageVoices: Record<string, string>;
  /** Standard 1 (Plivo) or Standard 2 (Sarvam); unset follows the business's setting. */
  voiceEngine?: "plivo" | "sarvam";
  details: Detail[]; resultRules: Record<string, Rule>;
  fields: FieldRow[]; outcomes: string[]; transferNumber: string; voicemail: VoicemailMode; maxDurationSec: number;
  /** What this page was opened on; saving is refused once the agent has changed since. */
  baseStamp?: string;
}
export interface Detail { key: string; label: string; example: string }
export interface Rule { group: "act" | "closed"; when: string; notWhen: string; proof: boolean }
const NEW_RULE: Rule = { group: "act", when: "", notWhen: "", proof: true };
export interface VoiceOption { id: string; name: string; languages: string[]; sampleUrl?: string }
export interface LanguageVoiceOption { id: string; name: string; gender: "female" | "male"; style?: string }

const input = "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand disabled:bg-slate-100";
const label = "block text-sm font-medium text-slate-700";
const card = "rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5";

/** One voice setting. Left alone it is not sent, so the voice keeps its own sound. */
function Slider({ id, title, low, high, min, max, normal, value, disabled, onChange }:
  { id: string; title: string; low: string; high: string; min: number; max: number; normal: number; value: number | undefined; disabled?: boolean; onChange: (n: number | undefined) => void }) {
  return (
    <div>
      <div className="flex justify-between text-sm"><label className="font-medium text-slate-700" htmlFor={id}>{title}</label><span className="text-slate-500">{disabled ? "Not available" : value === undefined ? "Normal" : value}</span></div>
      <input id={id} type="range" className="mt-1 w-full accent-brand disabled:opacity-40" min={min} max={max} step={0.05} disabled={disabled} value={Math.min(max, Math.max(min, value ?? normal))}
        onChange={e => { const n = Number(e.target.value); onChange(Math.abs(n - normal) < 0.001 ? undefined : n); }} />
      <div className="flex justify-between text-xs text-slate-500"><span>{low}</span><span>{high}</span></div>
    </div>
  );
}

/** Buttons that drop a {{placeholder}} into a text box at the cursor. */
function InsertBar({ details, columns, onPick }: { details: Detail[]; columns: string[]; onPick: (key: string) => void }) {
  const others = columns.filter(k => !details.some(d => d.key === k));
  const chip = "rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-50";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-slate-500">Insert:</span>
      <button type="button" className={chip} onClick={() => onPick("contact_name")}>Contact name</button>
      <button type="button" className={chip} onClick={() => onPick("business_name")}>Business name</button>
      {details.filter(d => d.key).map(d => <button key={d.key} type="button" className={chip} onClick={() => onPick(d.key)}>{d.label}</button>)}
      {others.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-brand">From your other sheets</summary>
          <div className="mt-1 flex flex-wrap gap-1.5">{others.map(k => <button key={k} type="button" className={chip} onClick={() => onPick(k)}>{k.replaceAll("_", " ")}</button>)}</div>
        </details>)}
    </div>
  );
}

type Plans = { withTelugu: Record<string, Record<string, string>>; without: Record<string, Record<string, string>> } | null;
export default function BuilderForm({ agentId, initial, voices, providerLanguages, readOnly, isLive, businessName, voicePlans, voiceEngine, femaleTelugu, voiceOptions, contactColumns, sampleContact }:
  { agentId: string; initial: BuilderInitial; voices: VoiceOption[]; providerLanguages: string[]; readOnly: boolean; isLive: boolean; businessName: string;
    voicePlans: { plivo: Plans; sarvam: Plans }; voiceEngine?: "plivo" | "sarvam"; femaleTelugu?: boolean; voiceOptions?: Record<string, LanguageVoiceOption[]> | null; contactColumns: string[]; sampleContact: { name: string; custom: Record<string, string> } | null }) {
  const [v, setV] = useState<BuilderInitial>(initial);
  const [res, setRes] = useState<SaveResult | null>(null);
  const [pending, start] = useTransition();
  const audio = useRef<HTMLAudioElement>(null);
  const set = <K extends keyof BuilderInitial>(k: K, val: BuilderInitial[K]) => { setV(p => ({ ...p, [k]: val })); setRes(null); };
  const voice = voices.find(x => x.id === v.voiceId);
  // Standard 1 is Plivo, Standard 2 Sarvam: the agent's own choice, else the business's setting.
  const standard: "plivo" | "sarvam" = v.voiceEngine ?? voiceEngine ?? "plivo";
  const plan = voicePlans[standard]?.[v.languages.includes("te") ? "withTelugu" : "without"][v.voiceId];
  const sarvamVoice = standard === "sarvam" || v.voiceId.startsWith("multi:") || v.voiceId.startsWith("set:");
  const tune = (k: keyof Sliders) => (n: number | undefined) => set("voiceTuning", { ...v.voiceTuning, [k]: n });
  const [hearLang, setHearLang] = useState(""), [onPhone, setOnPhone] = useState(false), [hearing, setHearing] = useState(""), [hearError, setHearError] = useState("");
  const heard = v.languages.includes(hearLang) ? hearLang : v.languages[0] ?? "en";
  const mixed = new Set(v.languages.map(l => voiceOptions?.[l]?.find(o => o.id === v.languageVoices[l])?.gender).filter(Boolean)).size > 1;
  // Standard 1 (Plivo), Standard 2 (Sarvam), then Premium 1 (ElevenLabs), 2 (Cartesia) and 3 (Inworld), as far as the
  // platform owner has given this business each premium. Voices are never mixed across companies, except that Plivo has
  // no female Telugu voice, so Sarvam's fills that one gap where the business has that permission.
  type Premium = "eleven" | "cartesia" | "inworld";
  type Provider = "sarvam" | "plivo" | Premium;
  const PREMIUM_TABS: [Premium, string][] = [["eleven", "Premium 1"], ["cartesia", "Premium 2"], ["inworld", "Premium 3"]];
  const companyOf = (id?: string): Premium | undefined => PREMIUM_TABS.find(([c]) => id?.startsWith(`${c}:`))?.[0];
  const isPrem = (id?: string) => !!companyOf(id);
  const isEleven = (id?: string) => companyOf(id) === "eleven";
  const isKoyal = (id?: string) => !!id?.startsWith("koyal:");
  const isPremTab = (p: Provider): p is Premium => p !== "sarvam" && p !== "plivo";
  const STANDARD_TABS: ["plivo" | "sarvam", string][] = [["plivo", "Standard 1"], ["sarvam", "Standard 2"]];
  // Only the premiums this business has are offered.
  const premiumTabs = PREMIUM_TABS.filter(([c]) => Object.values(voiceOptions ?? {}).some(opts => opts.some(o => companyOf(o.id) === c)));
  // A Cartesia or Inworld main voice decides the tab too: it can be chosen with no per-language voice at all.
  const savedCompany = [initial.voiceId, ...Object.values(initial.languageVoices)].map(companyOf).find(Boolean);
  const isLibraryMain = (id: string) => /^(cartesia|inworld):/.test(id);
  const [provider, setProvider] = useState<Provider>(savedCompany && premiumTabs.some(([c]) => c === savedCompany) ? savedCompany : standard);
  // ElevenLabs voices each speak every language, so one is chosen for all; Cartesia and Inworld have a voice per language.
  const oneForAll = provider === "eleven";
  const fits = (p: Provider, l: string, o: LanguageVoiceOption) =>
    isPremTab(p) ? companyOf(o.id) === p
      // Plivo has no female Telugu voice: there, a Sarvam one or a Plivo voice reading Telugu, only with the permission.
      : p === "plivo" ? (l === "te" && o.gender === "female" ? !!femaleTelugu && !isPrem(o.id) : isKoyal(o.id))
      : !isPrem(o.id) && !isKoyal(o.id);
  const elevenChoices = (voiceOptions?.[v.languages[0] ?? "en"] ?? []).filter(o => isEleven(o.id) && v.languages.every(l => voiceOptions?.[l]?.some(x => x.id === o.id)));
  const elevenPicked = v.languages.map(l => v.languageVoices[l]).find(isEleven);
  const elevenMissing = oneForAll && elevenPicked ? v.languages.filter(l => v.languageVoices[l] !== elevenPicked) : [];
  const chooseProvider = (p: Provider) => {
    setProvider(p);
    if (p === "plivo" || p === "sarvam") set("voiceEngine", p);
    // A Cartesia or Inworld main voice belongs to its tab: leaving it for another company or Standard drops it.
    // "sarvam-default" is the automatic voice (same gender in every language), so the agent is never left without one.
    if (isLibraryMain(v.voiceId) && companyOf(v.voiceId) !== p) set("voiceId", "sarvam-default");
    // ElevenLabs: nothing changes until a voice is chosen, so switching back loses nothing.
    if (p === "eleven") return;
    // Cartesia and Inworld: voices are chosen from the company's library, language by language; nothing is picked for you.
    if (p === "cartesia" || p === "inworld") { set("languageVoices", Object.fromEntries(Object.entries(v.languageVoices).filter(([, id]) => companyOf(id) === p))); return; }
    if (p === "sarvam") { set("languageVoices", Object.fromEntries(Object.entries(v.languageVoices).filter(([l, id]) => voiceOptions?.[l]?.some(o => o.id === id && fits("sarvam", l, o))))); return; }
    // Plivo, Cartesia or Inworld: a voice of the same gender in every language, so nothing is left to the business-wide default.
    const first = v.languages[0] ?? "en";
    const gender = voiceOptions?.[first]?.find(o => o.id === v.languageVoices[first])?.gender ?? "female";
    set("languageVoices", Object.fromEntries(v.languages.flatMap(l => {
      const opts = (voiceOptions?.[l] ?? []).filter(o => fits(p, l, o));
      const keep = opts.find(o => o.id === v.languageVoices[l]);
      const pickd = keep ?? opts.find(o => o.gender === gender) ?? opts[0];
      return pickd ? [[l, pickd.id]] : [];
    })));
  };
  // Standard tabs: a main voice is a person who can speak every chosen language (Plivo: the same voice; Sarvam: the same name
  // in each language). Choosing one sets it for each language; any language can still be given its own voice below.
  const person = (o: LanguageVoiceOption) => o.name.replace(/\s*\([^)]*voice\)$/, "");
  const fitting = (l: string) => (voiceOptions?.[l] ?? []).filter(o => fits(provider, l, o));
  const voiceFor = (name: string, l: string, prefer?: string) => {
    const opts = fitting(l).filter(o => person(o) === name);
    return opts.find(o => o.id === prefer) ?? opts.find(o => /conversation/i.test(o.style ?? "")) ?? opts[0];
  };
  const mainChoices = isPremTab(provider) || !v.languages.length ? [] : [...new Map(fitting(v.languages[0]!).map(o => [person(o), o])).values()]
    .filter(o => v.languages.every(l => voiceFor(person(o), l)));
  const mainPicked = mainChoices.find(o => v.languages.every(l => { const id = v.languageVoices[l]; return !!id && fitting(l).some(x => x.id === id && person(x) === person(o)); }));
  const pickMain = (name: string) => set("languageVoices", name
    ? { ...v.languageVoices, ...Object.fromEntries(v.languages.map(l => [l, voiceFor(name, l, v.languageVoices[l])!.id])) }
    : Object.fromEntries(Object.entries(v.languageVoices).filter(([l]) => !v.languages.includes(l))));
  const pickEleven = (id: string) => set("languageVoices", id ? Object.fromEntries(v.languages.map(l => [l, id])) : Object.fromEntries(Object.entries(v.languageVoices).filter(([, x]) => !isEleven(x))));
  const hear = async (heard: string) => {
    setHearing(heard); setHearError("");
    const text = heard === v.languages[0] && v.openingLine.trim() ? fillPlaceholders(v.openingLine, previewVars) : SAMPLE[heard] ?? SAMPLE.en!;
    const r = await voiceSampleAction({ voiceId: v.voiceId, languageVoices: v.languageVoices, languages: v.languages, language: heard, text, tune: v.voiceTuning, phone: onPhone, voiceEngine: standard }).catch(() => ({ ok: false as const, message: "We could not make that sample just now. Please try again." }));
    setHearing("");
    if (!r.ok) { setHearError(r.message); return; }
    if (audio.current) { audio.current.src = r.audio; void audio.current.play().catch(() => setHearError("Your browser blocked the sound. Press Hear it again.")); }
  };
  // "on a recorded line" in the steps means the agent gives the notice when it introduces itself.
  const disclosed = /record/i.test(v.openingLine) || /\bon a recorded line\b/i.test(v.instructions);

  const openRef = useRef<HTMLTextAreaElement>(null), insRef = useRef<HTMLTextAreaElement>(null);
  const insert = (k: "openingLine" | "instructions", ref: React.RefObject<HTMLTextAreaElement | null>, key: string) => {
    const el = ref.current, text = v[k], at = el?.selectionStart ?? text.length, end = el?.selectionEnd ?? at;
    const token = `{{${key}}}`;
    set(k, (text.slice(0, at) + token + text.slice(end)).slice(0, k === "openingLine" ? 500 : 12000));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  };
  const missing = columnVarsIn(v.openingLine, v.instructions, v.overview, v.style, v.rules).filter(k => !v.details.some(d => d.key === k));
  const examples = Object.fromEntries(v.details.filter(d => d.key && d.example).map(d => [d.key, d.example]));
  const setDetail = (i: number, patch: Partial<Detail>) => set("details", v.details.map((d, j) => j === i ? { ...d, ...patch } : d));
  // A result's rule follows it when it is renamed.
  const renameResult = (i: number, name: string) => {
    const old = v.outcomes[i]!, rules = { ...v.resultRules };
    const rule = rules[old]; delete rules[old];
    if (name && rule) rules[name] = rule;
    setV(p => ({ ...p, outcomes: p.outcomes.map((o, j) => j === i ? name : o), resultRules: rules })); setRes(null);
  };
  const setRule = (name: string, patch: Partial<Rule>) => set("resultRules", { ...v.resultRules, [name]: { ...(v.resultRules[name] ?? NEW_RULE), ...patch } });
  const previewVars = { ...(sampleContact?.custom ?? {}), ...examples, ...familyVars({ ...(sampleContact?.custom ?? {}), ...examples }), contact_name: sampleContact?.name ?? "Mrs. Rao", name: sampleContact?.name ?? "Mrs. Rao", business_name: businessName };

  const setField = (i: number, patch: Partial<FieldRow>) => set("fields", v.fields.map((f, j) => j === i ? { ...f, ...patch } : f));
  const save = () => start(async () => {
    const r = await saveAgentAction(agentId, {
      name: v.name, job: v.job, description: v.description, voiceId: v.voiceId, languages: v.languages as never, openingLine: v.openingLine, instructions: v.instructions,
      overview: v.overview, style: v.style, rules: v.rules, voiceTuning: v.voiceTuning, languageVoices: v.languageVoices, voiceEngine: v.voiceEngine, knowledgeText: v.knowledgeText, outcomes: v.outcomes.map(o => o.trim()).filter(Boolean), details: v.details.filter(d => d.label.trim()), resultRules: v.resultRules, transferNumber: v.transferNumber, voicemail: v.voicemail, maxDurationSec: v.maxDurationSec, baseStamp: v.baseStamp,
      fields: v.fields.map(f => ({ key: f.key, label: f.label, type: f.type, options: f.type === "choice" ? (f.options ?? []).filter(o => o.trim()) : undefined, required: f.required })),
    });
    setRes(r);
    if (r.ok) setV(p => ({ ...p, ...(r.openingLine ? { openingLine: r.openingLine } : {}), baseStamp: r.stamp }));
  });

  return (
    <form data-no-pending onSubmit={e => { e.preventDefault(); if (!readOnly) save(); }} className="space-y-6">
      <fieldset disabled={readOnly || pending} className="space-y-6">
        <section className={card} data-pane="script">
          <h2 className="text-lg font-medium">Basics</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div><label className={label} htmlFor="name">Agent name</label><input id="name" className={input} value={v.name} onChange={e => set("name", e.target.value)} maxLength={120} required /></div>
            <div><label className={label} htmlFor="job">Job</label><input id="job" className={input} value={v.job} onChange={e => set("job", e.target.value)} placeholder="e.g. Fee reminder calls" maxLength={200} /></div>
          </div>
          <div className="mt-4"><label className={label} htmlFor="desc">Description</label><textarea id="desc" className={input} rows={2} value={v.description} onChange={e => set("description", e.target.value)} maxLength={1000} /></div>
        </section>

        <section className={card} data-pane="script">
          <h2 className="text-lg font-medium">Voice and languages</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {voiceOptions ? (
              <div className="space-y-3">
                <fieldset>
                  <legend className={label}>Voice type</legend>
                  <div className="mt-1 inline-flex rounded-md border border-slate-300 p-0.5" role="radiogroup">
                    {([...STANDARD_TABS, ...premiumTabs] as [Provider, string][]).map(([k, t]) => (
                      <button key={k} type="button" role="radio" aria-checked={provider === k} onClick={() => chooseProvider(k)}
                        className={`rounded px-3 py-1.5 text-sm ${provider === k ? "bg-brand text-white" : "text-slate-700 hover:bg-slate-50"}`}>{t}</button>
                    ))}
                  </div>
                  {!isPremTab(provider) && <p className="mt-1 text-xs text-slate-500">{provider === "plivo" ? "Standard 1: Plivo voices, one per language. The lowest cost." : "Standard 2: Sarvam voices, including female Telugu. Costs a little more than Standard 1."}</p>}
                </fieldset>
                {oneForAll ? (
                  <div>
                    <label className={label} htmlFor="voice-eleven">Premium voice</label>
                    <select id="voice-eleven" className={input} value={elevenPicked ?? ""} onChange={e => pickEleven(e.target.value)}>
                      <option value="">Choose a voice…</option>
                      {(["female", "male"] as const).filter(g => elevenChoices.some(o => o.gender === g)).map(g => (
                        <optgroup key={g} label={g === "female" ? "Female" : "Male"}>
                          {elevenChoices.filter(o => o.gender === g).map(o => <option key={o.id} value={o.id}>{o.name.replace(" (premium)", "")}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-slate-500">One voice speaks {v.languages.map(l => LANGUAGES.find(x => x.code === l)?.label).join(", ")}. Costs more than Standard. If it cannot be reached on a call, a Standard voice of the same gender takes over.</p>
                    {!elevenPicked && <p className="mt-1 text-xs text-amber-700">Choose a voice. Until you do, saving keeps the voices chosen before.</p>}
                    {elevenMissing.length > 0 && <p className="mt-1 text-xs text-amber-700">Not set for {elevenMissing.map(l => LANGUAGES.find(x => x.code === l)?.label).join(", ")}: choose the voice again.</p>}
                    {elevenPicked && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {v.languages.map(l => <button key={l} type="button" disabled={hearing !== ""} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" onClick={() => void hear(l)}>{hearing === l ? "Making…" : `Hear it in ${LANGUAGES.find(x => x.code === l)?.label}`}</button>)}
                      </div>
                    )}
                  </div>
                ) : provider === "cartesia" || provider === "inworld" ? (() => {
                  const main = companyOf(v.voiceId) === provider ? v.voiceId : "";
                  const nameOf = (id: string) => id.split("/").length >= 3 ? id.split("/")[1] : "the voice chosen before";
                  const first = v.languages[0] ?? "en", firstName = LANGUAGES.find(x => x.code === first)?.label ?? first;
                  const sampleFor = (l: string) => l === first && v.openingLine.trim() ? fillPlaceholders(v.openingLine, previewVars).slice(0, 300) : SAMPLE[l] ?? SAMPLE.en!;
                  return (
                    <div className="space-y-4">
                      <div>
                        <LibraryPicker company={provider} language={first} languageLabel={firstName} title="Main voice" value={main || undefined}
                          emptyText="Choose the voice that speaks every language"
                          onChoose={id => set("voiceId", id ?? "")} sample={sampleFor(first)}
                          tune={v.voiceTuning} phone={onPhone} agent={{ voiceId: v.voiceId, languageVoices: v.languageVoices, languages: v.languages }} inputCls={input} labelCls={label} />
                        <p className="mt-1 text-xs text-slate-500">The main voice speaks {v.languages.map(l => LANGUAGES.find(x => x.code === l)?.label).join(", ")}, except any language given its own voice below. Play speaks the line in {firstName}.</p>
                      </div>
                      <fieldset className="space-y-3">
                        <legend className={label}>A different voice for a language (optional)</legend>
                        {v.languages.map(l => {
                          const name = LANGUAGES.find(x => x.code === l)?.label ?? l;
                          const own = companyOf(v.languageVoices[l]) === provider ? v.languageVoices[l] : undefined;
                          const pickLib = (id: string | undefined) => { const rest = { ...v.languageVoices }; delete rest[l]; set("languageVoices", id ? { ...rest, [l]: id } : rest); };
                          return (
                            <div key={`${provider}-${l}`}>
                              <LibraryPicker company={provider} language={l} languageLabel={name} title={`${name}`} value={own} onChoose={pickLib}
                                emptyText={main ? `Uses the main voice (${nameOf(main)})` : "Uses the main voice, once one is chosen"}
                                sample={sampleFor(l)} tune={v.voiceTuning} phone={onPhone} agent={{ voiceId: v.voiceId, languageVoices: v.languageVoices, languages: v.languages }} inputCls={input} labelCls={label} />
                              {(own || main) && <button type="button" disabled={hearing !== ""} className="mt-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" onClick={() => void hear(l)}>{hearing === l ? "Making…" : `Hear the agent in ${name}`}</button>}
                            </div>
                          );
                        })}
                      </fieldset>
                      {!main && !v.languages.some(l => companyOf(v.languageVoices[l]) === provider) && <p className="text-xs text-amber-700">Choose a main voice. Until you do, calls use a Standard voice.</p>}
                      <p className="text-xs text-slate-500">Costs more than Standard. If the voice cannot be reached on a call, a Standard voice of the same gender takes over.</p>
                    </div>
                  );
                })() : [
                  <div key="main">
                    <label className={label} htmlFor="voice-main">Main voice</label>
                    <select id="voice-main" className={input} value={mainPicked ? person(mainPicked) : ""} onChange={e => pickMain(e.target.value)}>
                      <option value="">{v.languages.some(l => v.languageVoices[l]) ? "Different voices per language (see below)" : "Automatic (same gender in every language)"}</option>
                      {(["female", "male"] as const).filter(g => mainChoices.some(o => o.gender === g)).map(g => (
                        <optgroup key={g} label={g === "female" ? "Female" : "Male"}>
                          {mainChoices.filter(o => o.gender === g).sort((x, y) => person(x).localeCompare(person(y))).map(o => <option key={person(o)} value={person(o)}>{person(o)}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-slate-500">{mainChoices.length
                      ? `One voice for ${v.languages.map(l => LANGUAGES.find(x => x.code === l)?.label).join(", ")}. Choose a different voice for any language below.`
                      : `No ${provider === "plivo" ? "Standard 1" : "Standard 2"} voice speaks all of ${v.languages.map(l => LANGUAGES.find(x => x.code === l)?.label).join(", ")}: choose a voice for each language below.`}</p>
                  </div>,
                  ...v.languages.map(l => {
                  const opts = (voiceOptions[l] ?? []).filter(o => fits(provider, l, o)), name = LANGUAGES.find(x => x.code === l)?.label;
                  const picked = opts.find(o => o.id === v.languageVoices[l]);
                  // One voice can have several speaking styles: choose the person first, then the style.
                  const styles = picked ? opts.filter(o => o.name === picked.name) : [];
                  const pick = (id: string | undefined) => { const rest = { ...v.languageVoices }; delete rest[l]; set("languageVoices", id ? { ...rest, [l]: id } : rest); };
                  return (
                    <div key={l}>
                      <label className={label} htmlFor={`voice-${l}`}>{name} voice</label>
                      <div className="flex gap-2">
                        <select id={`voice-${l}`} className={input} value={picked?.name ?? ""} onChange={e => pick(opts.find(o => o.name === e.target.value)?.id)}>
                          <option value="">Automatic{plan?.[l] ? `: ${plan[l]}` : ""}</option>
                          {(["female", "male"] as const).filter(g => opts.some(o => o.gender === g)).map(g => (
                            <optgroup key={g} label={g === "female" ? "Female" : "Male"}>
                              {[...new Set(opts.filter(o => o.gender === g).map(o => o.name))].sort().map(n => <option key={n} value={n}>{isPremTab(provider) ? n.replace(" (premium)", "") : n}</option>)}
                            </optgroup>
                          ))}
                        </select>
                        <button type="button" disabled={hearing !== ""} className="mt-1 shrink-0 rounded-md border border-slate-300 px-3 text-sm hover:bg-slate-50 disabled:opacity-60" onClick={() => void hear(l)}>{hearing === l ? "Making…" : "Hear it"}</button>
                      </div>
                      {(l === "te" || l === "en") && opts.some(o => / voice\)$/.test(o.name)) && <p className="mt-1 text-xs text-slate-500">Voices marked "English voice" or "Hindi voice" read {name} text in their own accent: press Hear it first.</p>}
                      {picked?.style && !isPremTab(provider) && (
                        <label className="mt-1 flex items-center gap-2 text-xs text-slate-600">Style
                          <select aria-label={`${name} speaking style`} className={input} value={picked.id} disabled={styles.length < 2} onChange={e => pick(e.target.value)}>
                            {styles.map(o => <option key={o.id} value={o.id}>{o.style}</option>)}
                          </select>
                        </label>
                      )}
                    </div>
                  );
                })]}
                {mixed && <p className="text-xs text-amber-700">These voices are not all the same gender, so a parent may hear a woman, then a man.</p>}
                <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={onPhone} onChange={e => setOnPhone(e.target.checked)} />Preview on a phone line</label>
                <p className="text-xs text-slate-500">Hear it plays that language in full quality, with the settings below. Tick the box to hear how a normal phone call carries it. No need to save first.</p>
                {hearError && <p role="alert" className="text-xs text-red-700">{hearError}</p>}
                <audio ref={audio} className="hidden" />
              </div>
            ) : (
            <div>
              <label className={label} htmlFor="voice">Voice</label>
              <div className="flex gap-2">
                <select id="voice" className={input} value={v.voiceId} onChange={e => set("voiceId", e.target.value)}>
                  <option value="">Choose a voice…</option>
                  {voices.filter(x => voiceEngine !== "sarvam" || x.id === v.voiceId || x.id === "sarvam-default" || x.id.startsWith("set:")).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                {voice?.sampleUrl && <button type="button" className="mt-1 shrink-0 rounded-md border border-slate-300 px-3 text-sm hover:bg-slate-50" onClick={() => { if (audio.current) { audio.current.src = voice.sampleUrl!; void audio.current.play(); } }}>Play sample</button>}
              </div>
              {voiceEngine && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <select aria-label="Language to hear" className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" value={heard} onChange={e => setHearLang(e.target.value)}>
                    {v.languages.map(l => <option key={l} value={l}>{LANGUAGES.find(x => x.code === l)?.label}</option>)}
                  </select>
                  <button type="button" disabled={hearing !== ""} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" onClick={() => void hear(heard)}>{hearing ? "Making sample…" : "Hear it"}</button>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={onPhone} onChange={e => setOnPhone(e.target.checked)} />As heard on a phone</label>
                  <p className="w-full text-xs text-slate-500">Full quality with this voice and the settings below. Tick the box to hear how a phone call carries it. No need to save first.</p>
                  {hearError && <p role="alert" className="w-full text-xs text-red-700">{hearError}</p>}
                </div>
              )}
              <audio ref={audio} className="hidden" />
              {plan && v.languages.length > 0 && (
                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <p className="font-medium">Who speaks each language</p>
                  <ul className="mt-1 space-y-0.5">{v.languages.filter(l => plan[l]).map(l => <li key={l} className="flex justify-between gap-3"><span>{LANGUAGES.find(x => x.code === l)?.label}</span><span>{plan[l]}</span></li>)}</ul>
                  {voiceEngine === "sarvam" ? <p className="mt-1 text-slate-500">Each set has one voice per language, all the same gender. Use Hear it to compare.</p>
                    : v.languages.length > 1 && <p className="mt-1 text-slate-500">The gender stays the same in every language. Use Hear it to compare.</p>}
                </div>
              )}
            </div>
            )}
            <div>
              <span className={label}>Languages</span>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                {LANGUAGES.map(l => {
                  const supported = providerLanguages.includes(l.code) || l.code !== "ur";
                  return (
                    <label key={l.code} className={`flex items-center gap-1.5 text-sm ${supported ? "" : "text-slate-400"}`} title={supported ? undefined : "Not supported by the current voice provider"}>
                      <input type="checkbox" disabled={!supported} checked={v.languages.includes(l.code)} onChange={e => set("languages", e.target.checked ? [...v.languages, l.code] : v.languages.filter(x => x !== l.code))} />
                      {l.label}{!supported && " (unavailable)"}
                    </label>
                  );
                })}
              </div>
              {v.languages.length > 1 && <p className="mt-2 text-xs text-slate-500">The call opens in {LANGUAGES.find(l => l.code === v.languages[0])?.label}, then follows whichever of these the person speaks. Write the opening line in {LANGUAGES.find(l => l.code === v.languages[0])?.label}. A contact column called "language" sets a person's language in advance.</p>}
            </div>
          </div>
        </section>

        <section className={card} data-pane="script">
          <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-medium">How the voice sounds</h2>
            <button type="button" className="text-sm text-brand hover:underline" onClick={() => set("voiceTuning", { streaming: v.voiceTuning.streaming, smartTurns: v.voiceTuning.smartTurns })}>Reset to normal</button></div>
          <p className="mt-1 text-sm text-slate-600">Move a setting, then press Hear it above.</p>
          <div className="mt-3 grid gap-5 sm:grid-cols-2">
            <Slider id="pace" title="Speed" low="Slower" high="Faster" min={sarvamVoice ? 0.5 : 0.7} max={sarvamVoice ? 2 : 1.2} normal={1} value={v.voiceTuning.pace} onChange={tune("pace")} />
            <Slider id="volume" title="Loudness" low="Softer" high="Louder" min={0.5} max={2} normal={1} value={v.voiceTuning.volume} onChange={tune("volume")} />
            <Slider id="pitch" title="Pitch" low="Deeper" high="Higher" min={-0.5} max={0.5} normal={0} value={v.voiceTuning.pitch} disabled={!sarvamVoice} onChange={tune("pitch")} />
            <Slider id="expr" title="Expressiveness" low="Steady" high="Lively" min={0.1} max={1} normal={0.6} value={v.voiceTuning.expressiveness} disabled={!sarvamVoice} onChange={tune("expressiveness")} />
          </div>
          {!sarvamVoice && <p className="mt-3 text-xs text-slate-500">This voice can change speed and loudness only.</p>}
          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="text-sm font-medium">Natural conversation (new, try on test calls first)</h3>
            <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!v.voiceTuning.streaming} onChange={e => set("voiceTuning", { ...v.voiceTuning, streaming: e.target.checked })} />
              <span>Live conversation: listen while the person talks, speak in one flowing voice<span className="block text-xs text-slate-500">She hears the words as they are said, so she answers sooner, and each reply is spoken as one piece with a connected tone. If anything goes wrong on a call she carries on the normal way. Works with the voices on our own voice engine; others carry on as before.</span></span></label>
            <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!v.voiceTuning.smartTurns} onChange={e => set("voiceTuning", { ...v.voiceTuning, smartTurns: e.target.checked })} />
              <span>Wait for the person to finish<span className="block text-xs text-slate-500">Waits a moment longer when someone sounds mid-sentence, and keeps talking through a small &quot;hmm&quot; instead of stopping.</span></span></label>
          </div>
        </section>

        <section className={card} id="details" data-pane="details">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-medium">Details this agent needs</h2>
            <button type="button" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => set("details", [...v.details, { key: "", label: "", example: "" }])}>Add a detail</button></div>
          <p className="mt-1 text-sm text-slate-600">What you know about each person that the agent should say, for example student name or class. The person&apos;s name and your business name are always filled in.</p>
          {v.details.length > 0 && (
            <ul className="mt-3 space-y-2">
              {v.details.map((d, i) => (
                <li key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <div><label className="text-xs text-slate-600">Detail</label><input className={input} value={d.label} maxLength={60} placeholder="Student name" aria-label={`Detail ${i + 1} name`}
                    onChange={e => setDetail(i, { label: e.target.value, ...(initial.details.some(x => x.key === d.key && d.key) ? {} : { key: slugifyKey(e.target.value) }) })} /></div>
                  <div><label className="text-xs text-slate-600">An example</label><input className={input} value={d.example} maxLength={120} placeholder="Abdur" aria-label={`Detail ${i + 1} example`} onChange={e => setDetail(i, { example: e.target.value })} /></div>
                  <button type="button" className="pb-2 text-sm text-red-700 hover:underline" onClick={() => set("details", v.details.filter((_, j) => j !== i))}>Remove</button>
                </li>))}
            </ul>)}
          <p className="mt-3 text-sm"><a className="text-brand" href={`/agents/${agentId}/sample-sheet`}>Download a sample contact sheet</a> <span className="text-slate-500">(save the agent first, so the sheet has your latest details)</span></p>
        </section>

        <section className={card} id="script" data-pane="script">
          <h2 className="text-lg font-medium">What the agent says</h2>
          <div className="mt-3">
            <label className={label} htmlFor="open">Opening line</label>
            <InsertBar details={v.details} columns={contactColumns} onPick={k => insert("openingLine", openRef, k)} />
            <textarea ref={openRef} id="open" className={input} rows={3} value={v.openingLine} onChange={e => set("openingLine", e.target.value)} maxLength={500} />
            <p className="mt-1 text-xs text-slate-500">If someone asks whether they are talking to a person, the agent always says honestly that it is an AI assistant.{disclosed ? "" : " A note that the call is recorded is added when you save."}</p>
          </div>
          {v.openingLine.includes("{{") && (
            <p className="mt-2 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <span className="font-medium">{sampleContact ? `For ${sampleContact.name} the agent will say: ` : "For a contact named Mrs. Rao the agent will say: "}</span>{fillPlaceholders(v.openingLine, previewVars)}
            </p>
          )}
          <div className="mt-4">
            <label className={label} htmlFor="overview">About this call</label>
            <textarea id="overview" className={input} rows={3} value={v.overview} onChange={e => set("overview", e.target.value)} maxLength={2000} placeholder="Who is being called, why, and what a good call achieves." />
          </div>
          <div className="mt-4">
            <label className={label} htmlFor="ins">Conversation steps</label>
            <InsertBar details={v.details} columns={contactColumns} onPick={k => insert("instructions", insRef, k)} />
            <textarea ref={insRef} id="ins" className={input} rows={8} value={v.instructions} onChange={e => set("instructions", e.target.value)} maxLength={12000} placeholder="Describe the goal, what to ask, how to handle common answers. Use the Insert buttons to add contact details." />
            <p className="mt-1 text-xs text-slate-500">{v.instructions.length}/12000</p>
          </div>
          <div className="mt-4">
            <label className={label} htmlFor="style">How it should sound</label>
            <textarea id="style" className={input} rows={3} value={v.style} onChange={e => set("style", e.target.value)} maxLength={2500} placeholder="e.g. Warm and cheerful, call parents sir or madam, keep it brief." />
            <p className="mt-1 text-xs text-slate-500">This shapes the words the agent chooses, not the speed or pitch of the voice. In Hindi or Telugu it already mixes in everyday English such as "free scholarship test".</p>
          </div>
          <div className="mt-4">
            <label className={label} htmlFor="rules">Always and never</label>
            <textarea id="rules" className={input} rows={4} value={v.rules} onChange={e => set("rules", e.target.value)} maxLength={3000} placeholder={"One per line, e.g.\nAlways repeat the test date before ending.\nNever promise a scholarship."} />
          </div>
          {missing.length > 0 && (
            <p role="status" className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              The script uses {missing.map(k => `{{${k}}}`).join(", ")}, which is not in your details yet.{" "}
              <button type="button" className="font-medium underline" onClick={() => set("details", [...v.details, ...missing.map(k => ({ key: k, label: k.replaceAll("_", " "), example: "" }))])}>Add to details</button>
            </p>
          )}
        </section>

        <section className={card} data-pane="script">
          <h2 className="text-lg font-medium">Knowledge base</h2>
          <p className="mt-1 text-sm text-slate-600">Paste facts the agent may use (fees, timings, FAQs). To upload a PDF or Word file, use the upload box under the form.</p>
          <textarea className={input + " mt-3"} rows={6} value={v.knowledgeText} onChange={e => set("knowledgeText", e.target.value)} aria-label="Knowledge base text" maxLength={200000} />
          <p className={`mt-1 text-xs ${v.knowledgeText.length > 12000 ? "text-amber-800" : "text-slate-500"}`}>{v.knowledgeText.length.toLocaleString()} / 12,000 characters the agent can use{v.knowledgeText.length > 12000 ? ". The rest of this text will be ignored." : "."} Uploaded documents share the same limit.</p>
        </section>

        <section className={card} data-pane="details">
          <div className="flex items-center justify-between"><h2 className="text-lg font-medium">Answers to note on each call</h2>
            <button type="button" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => set("fields", [...v.fields, { key: "", label: "", type: "text", required: false }])}>Add field</button></div>
          <p className="mt-1 text-sm text-slate-600">After each call the agent fills these in. They appear in your dashboards and exports.</p>
          {v.fields.length === 0 && <p className="mt-3 text-sm text-slate-500">No fields yet.</p>}
          <ul className="mt-3 space-y-3">
            {v.fields.map((f, i) => (
              <li key={i} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="grid gap-3 sm:grid-cols-[1.4fr_1.2fr_1fr_auto]">
                  <div><label className="text-xs text-slate-600">Label</label><input className={input} value={f.label} onChange={e => setField(i, { label: e.target.value, ...(f.keyTouched || f.key && initial.fields.some(x => x.key === f.key) ? {} : { key: slugifyKey(e.target.value) }) })} placeholder="Preferred visit date" aria-label={`Field ${i + 1} label`} /></div>
                  <div><label className="text-xs text-slate-600">Key</label><input className={input + " font-mono"} value={f.key} onChange={e => setField(i, { key: e.target.value, keyTouched: true })} aria-label={`Field ${i + 1} key`} /></div>
                  <div><label className="text-xs text-slate-600">Type</label>
                    <select className={input} value={f.type} onChange={e => setField(i, { type: e.target.value as FieldType })} aria-label={`Field ${i + 1} type`}>{FIELD_TYPES.map(t => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}</select></div>
                  <div className="flex items-end gap-3 pb-2"><label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={f.required} onChange={e => setField(i, { required: e.target.checked })} />Required</label>
                    <button type="button" className="text-sm text-red-700 hover:underline" onClick={() => set("fields", v.fields.filter((_, j) => j !== i))}>Remove</button></div>
                </div>
                {f.type === "choice" && <div className="mt-2"><label className="text-xs text-slate-600">Options (one per line, at least two)</label>
                  <textarea className={input} rows={3} value={(f.options ?? []).join("\n")} onChange={e => setField(i, { options: e.target.value.split("\n") })} /></div>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Keys use lowercase letters, numbers and underscores, and must start with a letter or underscore.</p>
        </section>

        <section className={card} id="results" data-pane="results">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-medium">Call results and their rules</h2>
            <button type="button" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => set("outcomes", [...v.outcomes, ""])}>Add a result</button></div>
          <p className="mt-1 text-sm text-slate-600">Each call gets one result, and only when its rule is met. Otherwise it shows as &ldquo;Unclear&rdquo; for you to check. Rule changes apply from the next call.</p>
          <ul className="mt-3 space-y-2">
            {v.outcomes.map((o, i) => {
              const r = v.resultRules[o] ?? NEW_RULE;
              return (
                <li key={i} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <div><label className="text-xs text-slate-600">Result</label><input className={input} value={o} maxLength={60} placeholder="Callback" aria-label={`Result ${i + 1} name`} onChange={e => renameResult(i, e.target.value)} /></div>
                    <div><label className="text-xs text-slate-600">On the dashboard</label>
                      <select className={input} value={r.group} disabled={!o} aria-label={`Result ${i + 1} group`} onChange={e => setRule(o, { group: e.target.value as Rule["group"] })}>
                        <option value="act">We have something to do</option><option value="closed">Closed, nothing to do</option>
                      </select></div>
                    <button type="button" className="pb-2 text-sm text-red-700 hover:underline" onClick={() => set("outcomes", v.outcomes.filter((_, j) => j !== i))}>Remove</button>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm text-brand">Rule: <span className="text-slate-700">{r.when || "standard rule"}</span></summary>
                    <label className="mt-2 block text-xs text-slate-600">Choose this only when</label>
                    <textarea className={input} rows={2} maxLength={300} value={r.when} disabled={!o} aria-label={`Result ${i + 1}: choose only when`} onChange={e => setRule(o, { when: e.target.value })} />
                    <label className="mt-2 block text-xs text-slate-600">Do not choose it when</label>
                    <textarea className={input} rows={2} maxLength={300} value={r.notWhen} disabled={!o} aria-label={`Result ${i + 1}: do not choose when`} onChange={e => setRule(o, { notWhen: e.target.value })} />
                    <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={r.proof} disabled={!o} onChange={e => setRule(o, { proof: e.target.checked })} />Only with the person&apos;s own words as proof</label>
                  </details>
                </li>);
            })}
          </ul>
        </section>

        <section className={card} data-pane="script">
          <h2 className="text-lg font-medium">Call handling</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <div><label className={label} htmlFor="xfer">Transfer to a human</label><input id="xfer" className={input} inputMode="tel" value={v.transferNumber} onChange={e => set("transferNumber", e.target.value)} placeholder="+91 98765 43210" />
              <p className="mt-1 text-xs text-slate-500">Optional. Indian mobile number.</p></div>
            <div><label className={label} htmlFor="vm">If voicemail answers</label>
              <select id="vm" className={input} value={v.voicemail} onChange={e => set("voicemail", e.target.value as VoicemailMode)}>{VOICEMAIL_MODES.map(m => <option key={m} value={m}>{VOICEMAIL_LABELS[m]}</option>)}</select></div>
            <div><label className={label} htmlFor="dur">Max call length (seconds)</label><input id="dur" type="number" className={input} min={MAX_DURATION_MIN} max={MAX_DURATION_MAX} value={v.maxDurationSec} onChange={e => set("maxDurationSec", Number(e.target.value))} /></div>
          </div>
        </section>
      </fieldset>

      <div data-pane="script details results" className="sticky bottom-0 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
        {res && !res.ok && <div role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{res.message}{res.details && res.details.length > 1 && <ul className="mt-1 list-disc pl-5">{res.details.slice(1).map((d, i) => <li key={i}>{d}</li>)}</ul>}</div>}
        {res?.ok && <div role="status" className="mb-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{res.message}</div>}
        {readOnly ? <p className="text-sm text-slate-600">You have read-only access to this agent.</p> : (
          <div className="flex items-center gap-3">
            <button disabled={pending} className="rounded-md bg-brand px-5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">{pending ? "Saving…" : isLive ? "Save as new version" : "Save"}</button>
            {isLive && <span className="text-xs text-slate-500">This agent is live. Saving creates a new version; running campaigns keep the version they started with.</span>}
          </div>
        )}
      </div>
    </form>
  );
}
