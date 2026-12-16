"use client";
/**
 * Choosing a Cartesia (Premium 2) or Inworld (Premium 3) voice the way their own sites do: the company's whole library,
 * filtered by language, region, gender and name, each voice played with a line you write. Used for one language of the
 * agent at a time; any voice can be chosen for any language (one made for another language speaks it in its accent).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { LibraryVoiceInfo } from "@botbricks/channels";
import { voiceLibraryAction, voiceSampleAction } from "../actions";

type Company = "cartesia" | "inworld";
const PREFIX: Record<Company, string> = { cartesia: "cartesia:", inworld: "inworld:" };
/** Same format as libraryVoiceId in @botbricks/channels: "cartesia:f/Meera/<id>". */
const voiceIdOf = (c: Company, v: LibraryVoiceInfo) =>
  `${PREFIX[c]}${v.gender[0]}/${v.name.replace(/[/\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "Voice"}/${v.id}`;
/** The company's own id inside a saved voice id (library format or the older short one). */
const ownId = (saved: string) => saved.slice(saved.indexOf(":") + 1).split("/").at(-1)!;

const loaded = new Map<Company, Promise<{ ok: true; voices: LibraryVoiceInfo[] } | { ok: false; message: string }>>();
function loadLibrary(c: Company) {
  let p = loaded.get(c);
  if (!p) {
    p = voiceLibraryAction(c).catch(() => ({ ok: false as const, message: "We could not load the voices just now. Please try again." }));
    p.then(r => { if (!r.ok) loaded.delete(c); });
    loaded.set(c, p);
  }
  return p;
}

const names = typeof Intl !== "undefined" && "DisplayNames" in Intl ? { lang: new Intl.DisplayNames(["en"], { type: "language" }), region: new Intl.DisplayNames(["en"], { type: "region" }) } : null;
const langName = (code: string) => { try { return names?.lang.of(code) ?? code; } catch { return code; } };
const regionName = (code?: string) => { if (!code) return ""; try { return names?.region.of(code) ?? code; } catch { return code; } };
const GENDER = { female: "Female", male: "Male", neutral: "Neutral" } as const;

export interface LibraryPickerProps {
  company: Company;
  /** The agent language this voice will speak. */
  language: string; languageLabel: string;
  /** Heading of the box; "<language> voice" when not given. */
  title?: string;
  /** Shown when no voice is chosen. */
  emptyText?: string;
  value?: string; onChoose: (voiceId: string | undefined) => void;
  /** First text in the sample box. */
  sample: string;
  tune?: Record<string, number | boolean | undefined>; phone: boolean;
  agent: { voiceId: string; languageVoices: Record<string, string>; languages: string[] };
  inputCls: string; labelCls: string;
}

export default function LibraryPicker(p: LibraryPickerProps) {
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<LibraryVoiceInfo[] | null>(null), [loadError, setLoadError] = useState("");
  const [lang, setLang] = useState(p.language), [region, setRegion] = useState(""), [gender, setGender] = useState(""), [search, setSearch] = useState("");
  const [accented, setAccented] = useState(false);
  const [sample, setSample] = useState(p.sample);
  const [playing, setPlaying] = useState(""), [playError, setPlayError] = useState("");
  const audio = useRef<HTMLAudioElement>(null);

  const [attempt, setAttempt] = useState(0);
  // The library is loaded when the browser is first opened, once per company for the whole page.
  useEffect(() => {
    if (voices || !open) return;
    let live = true;
    void loadLibrary(p.company).then(r => { if (!live) return; if (r.ok) { setVoices(r.voices); setLoadError(""); } else setLoadError(r.message); });
    return () => { live = false; };
  }, [open, p.company, voices, attempt]);

  const chosen = p.value && p.value.startsWith(PREFIX[p.company]) ? voices?.find(v => v.id === ownId(p.value!)) : undefined;
  const savedName = p.value?.startsWith(PREFIX[p.company]) ? (p.value.split("/").length >= 3 ? p.value.split("/")[1] : chosen?.name) : undefined;

  const languages = useMemo(() => {
    const n = new Map<string, number>();
    for (const v of voices ?? []) n.set(v.language, (n.get(v.language) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => langName(a[0]).localeCompare(langName(b[0])));
  }, [voices]);
  const inLanguage = useMemo(() => (voices ?? []).filter(v => !lang || v.language === lang || (accented && v.alsoSpeaks?.includes(lang))), [voices, lang, accented]);
  const regions = useMemo(() => [...new Set(inLanguage.map(v => v.region).filter(Boolean) as string[])].sort(), [inLanguage]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inLanguage.filter(v => (!region || v.region === region) && (!gender || v.gender === gender)
      && (!q || `${v.name} ${v.tagline ?? ""} ${v.description}`.toLowerCase().includes(q)))
      // The voice's own language first, then those that speak it with an accent.
      .sort((a, b) => Number(b.language === lang) - Number(a.language === lang) || a.name.localeCompare(b.name));
  }, [inLanguage, region, gender, search, lang]);

  const play = async (v: LibraryVoiceInfo) => {
    setPlaying(v.id); setPlayError("");
    const text = sample.trim() || p.sample;
    const r = await voiceSampleAction({ ...p.agent, language: p.language, text, tune: p.tune as never, phone: p.phone, speaker: voiceIdOf(p.company, v) })
      .catch(() => ({ ok: false as const, message: "We could not make that sample just now. Please try again." }));
    setPlaying("");
    if (!r.ok) { setPlayError(r.message); return; }
    if (audio.current) { audio.current.src = r.audio; void audio.current.play().catch(() => setPlayError("Your browser blocked the sound. Press Play again.")); }
  };

  const meta = (v: LibraryVoiceInfo) => [GENDER[v.gender], `${langName(v.language)}${v.region ? ` (${regionName(v.region)})` : ""}`, v.tagline].filter(Boolean).join(" · ");

  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className={p.labelCls}>{p.title ?? `${p.languageLabel} voice`}</p>
          <p className="text-sm">{savedName ? <><span className="font-medium">{savedName}</span>{chosen && <span className="text-slate-500"> · {meta(chosen)}</span>}</> : <span className="text-slate-500">{p.emptyText ?? "Not chosen yet"}</span>}</p>
        </div>
        <div className="flex gap-2">
          {p.value && <button type="button" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => p.onChoose(undefined)}>Clear</button>}
          <button type="button" aria-expanded={open} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => setOpen(o => !o)}>{open ? "Close voices" : "Browse voices"}</button>
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-3">
          <div>
            <label className={p.labelCls} htmlFor={`sample-${p.company}-${p.language}`}>Line to hear</label>
            <textarea id={`sample-${p.company}-${p.language}`} rows={2} maxLength={300} className={p.inputCls} value={sample} onChange={e => setSample(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">Each Play speaks this line in {p.languageLabel}, as a call would.</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-4">
            <div>
              <label className={p.labelCls} htmlFor={`lang-${p.company}-${p.language}`}>Language</label>
              <select id={`lang-${p.company}-${p.language}`} className={p.inputCls} value={lang} onChange={e => { setLang(e.target.value); setRegion(""); }}>
                <option value="">All languages</option>
                {languages.map(([code, n]) => <option key={code} value={code}>{langName(code)} ({n})</option>)}
              </select>
            </div>
            <div>
              <label className={p.labelCls} htmlFor={`region-${p.company}-${p.language}`}>Accent / region</label>
              <select id={`region-${p.company}-${p.language}`} className={p.inputCls} value={region} onChange={e => setRegion(e.target.value)}>
                <option value="">All</option>
                {regions.map(r => <option key={r} value={r}>{regionName(r)}</option>)}
              </select>
            </div>
            <div>
              <label className={p.labelCls} htmlFor={`gender-${p.company}-${p.language}`}>Gender</label>
              <select id={`gender-${p.company}-${p.language}`} className={p.inputCls} value={gender} onChange={e => setGender(e.target.value)}>
                <option value="">All</option><option value="female">Female</option><option value="male">Male</option><option value="neutral">Neutral</option>
              </select>
            </div>
            <div>
              <label className={p.labelCls} htmlFor={`search-${p.company}-${p.language}`}>Search</label>
              <input id={`search-${p.company}-${p.language}`} type="search" className={p.inputCls} placeholder="Name or style" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>
          {p.company === "cartesia" && lang && (
            <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={accented} onChange={e => setAccented(e.target.checked)} /> Also show voices that speak {langName(lang)} with an accent</label>
          )}

          {loadError ? <p className="text-sm text-red-700">{loadError} <button type="button" className="underline" onClick={() => { setLoadError(""); setAttempt(a => a + 1); }}>Try again</button></p>
            : !voices ? <p className="text-sm text-slate-500">Loading the voices…</p>
            : (
              <>
                <p className="text-xs text-slate-500">{shown.length} voice{shown.length === 1 ? "" : "s"}{lang && lang !== p.language ? `. These are ${langName(lang)} voices: in ${p.languageLabel} they speak with that accent.` : ""}</p>
                {playError && <p className="text-sm text-red-700" role="alert">{playError}</p>}
                <ul className="max-h-96 divide-y overflow-y-auto rounded-md border border-slate-200">
                  {shown.map(v => {
                    const isChosen = !!p.value && ownId(p.value) === v.id && p.value.startsWith(PREFIX[p.company]);
                    return (
                      <li key={v.id} className={`flex items-start justify-between gap-3 p-2.5 ${isChosen ? "bg-brand/5" : ""}`}>
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{v.name}</p>
                          <p className="text-xs text-slate-600">{meta(v)}</p>
                          {v.description && <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{v.description}</p>}
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <button type="button" disabled={playing !== ""} className="rounded-md border border-slate-300 px-2.5 py-1 text-sm hover:bg-slate-50 disabled:opacity-60" onClick={() => void play(v)}>{playing === v.id ? "Making…" : "Play"}</button>
                          <button type="button" disabled={isChosen} className="rounded-md bg-brand px-2.5 py-1 text-sm text-white disabled:opacity-60" onClick={() => p.onChoose(voiceIdOf(p.company, v))}>{isChosen ? "Chosen" : "Choose"}</button>
                        </div>
                      </li>
                    );
                  })}
                  {!shown.length && <li className="p-3 text-sm text-slate-500">No voices match. Try another language or clear the search.</li>}
                </ul>
              </>
            )}
          <audio ref={audio} className="hidden" />
        </div>
      )}
    </div>
  );
}
