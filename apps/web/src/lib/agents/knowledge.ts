/** Client-safe knowledge budgeting. Sarvam's `knowledge` variable holds at most 12000 characters (see packages/channels sarvam-agents.ts). */
export const KNOWLEDGE_CHAR_LIMIT = 12_000;
const SEP = "\n\n";

export interface KnowledgeSource { id?: string; title: string; content: string; source: string | null }
export interface KnowledgeBudgetItem { title: string; chars: number; kept: number; status: "full" | "partial" | "dropped" }
export interface KnowledgeBudget { parts: string[]; totalChars: number; usedChars: number; truncated: boolean; items: KnowledgeBudgetItem[] }

/**
 * Prioritised assembly: the pasted text ("typed") comes first because it is the owner's hand-written core facts, then uploads in the order added.
 * Documents are kept whole while they fit; the first one that does not fit is cut (on a line/sentence boundary if possible) and later ones are dropped.
 * parts.join("\n\n") is always <= limit, so the voice provider's own slice never cuts mid-document.
 */
export function assembleKnowledge(docs: KnowledgeSource[], limit = KNOWLEDGE_CHAR_LIMIT): KnowledgeBudget {
  const ordered = [...docs.filter(d => d.source === "typed"), ...docs.filter(d => d.source !== "typed")].filter(d => d.content.trim());
  const parts: string[] = [], items: KnowledgeBudgetItem[] = [];
  let used = 0, total = 0, cutOff = false;
  for (const d of ordered) {
    const content = d.content.trim(); total += content.length;
    const sep = parts.length ? SEP.length : 0, room = limit - used - sep;
    if (cutOff || room <= 0) { items.push({ title: d.title, chars: content.length, kept: 0, status: "dropped" }); continue; }
    if (content.length <= room) { parts.push(content); used += sep + content.length; items.push({ title: d.title, chars: content.length, kept: content.length, status: "full" }); continue; }
    let cut = content.slice(0, room);
    const b = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". ") + 1);
    if (b > room * 0.6) cut = cut.slice(0, b);
    cut = cut.trimEnd();
    cutOff = true; parts.push(cut); used += sep + cut.length; items.push({ title: d.title, chars: content.length, kept: cut.length, status: "partial" });
  }
  return { parts, totalChars: total, usedChars: used, truncated: items.some(i => i.status !== "full"), items };
}
