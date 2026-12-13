/**
 * Google Gemini as the agent's brain, through Google's OpenAI-compatible chat endpoint (same streaming format as Sarvam's):
 *   https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
 * Hearing (speech to text) and the voice stay with their own providers; only the replies are written by Gemini.
 */
import { estimateTokens, type ChatDelta, type ChatMessage, type ChatProvider } from './providers';

const URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

export interface GeminiConfig {
  apiKey: string; model?: string; temperature?: number; maxTokens?: number; timeoutMs?: number;
  /** How much the model thinks first: 'none' (default), 'minimal', 'low'. Full Flash cannot go below 'low' (13 Dec: 6-12 s a reply). */
  effort?: 'none' | 'minimal' | 'low';
  /** Test hook. */
  fetchImpl?: typeof fetch;
}

export class GeminiError extends Error {}

export class GeminiChat implements ChatProvider {
  readonly model: string;
  /** The least thinking each model accepted ('' = the model's own default), learned once and kept for every later call. */
  static readonly efforts = new Map<string, string>();
  constructor(private readonly cfg: GeminiConfig) {
    this.model = cfg.model ?? 'gemini-flash-latest';
  }

  async *stream(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<ChatDelta> {
    const doFetch = this.cfg.fetchImpl ?? fetch;
    const body: Record<string, unknown> = {
      model: this.model, messages, stream: true, stream_options: { include_usage: true },
      temperature: this.cfg.temperature ?? 0.5,
      // A phone reply is a sentence or two. The cap only stops a runaway answer.
      max_tokens: this.cfg.maxTokens ?? 400,
      // Flash models think before answering unless told not to: that is seconds of silence on a phone line.
      reasoning_effort: this.cfg.effort ?? 'none',
    };
    const timeout = AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000);
    const send = (b: Record<string, unknown>) => doFetch(URL, {
      method: 'POST', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.cfg.apiKey}` }, body: JSON.stringify(b),
    });
    // Newer Flash models cannot switch thinking off and refuse "none"; their full thinking is seconds of silence on a phone line
    // (13 Dec: every reply timed out). Ask for the least thinking each model accepts, and remember it for the next turn.
    const known = GeminiChat.efforts.get(this.model);
    if (known !== undefined) { if (known) body.reasoning_effort = known; else delete body.reasoning_effort; }
    let res = await send(body);
    for (const next of ['minimal', 'low', ''] as const) {
      if (res.status !== 400) break;
      const text = await res.text().catch(() => '');
      if (!/reasoning|thinking|budget|effort|invalid argument/i.test(text)) throw new GeminiError(`Gemini refused the request (400): ${text.slice(0, 200)}`);
      if (next) body.reasoning_effort = next; else delete body.reasoning_effort;
      res = await send(body);
    }
    if (res.ok) GeminiChat.efforts.set(this.model, typeof body.reasoning_effort === 'string' ? body.reasoning_effort : '');
    if (!res.ok) throw new GeminiError(`Gemini chat failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    if (!res.body) throw new GeminiError('Gemini chat returned no stream');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', written = '';
    let reported: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | undefined;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let chunk: { choices?: { delta?: { content?: string | null } }[]; usage?: typeof reported };
          try { chunk = JSON.parse(data); } catch { continue; }
          if (chunk.usage) reported = chunk.usage;
          for (const choice of chunk.choices ?? []) {
            const text = choice.delta?.content;
            if (text) { written += text; yield { text }; }
          }
        }
      }
    } finally {
      reader.cancel().catch(() => undefined);
    }
    if (reported && typeof reported.prompt_tokens === 'number') {
      yield { usage: { input: reported.prompt_tokens, // Thinking is billed as output but may be left out of completion_tokens; the total has it.
        output: Math.max(reported.completion_tokens ?? 0, (reported.total_tokens ?? 0) - reported.prompt_tokens), cached: reported.prompt_tokens_details?.cached_tokens } };
    } else {
      yield { usage: { input: estimateTokens(messages.map((m) => m.content).join('\n')), output: estimateTokens(written), estimated: true } };
    }
  }
}

/**
 * Asks `first`; if it has written nothing within `waitMs` (or fails before writing), asks `then` instead.
 * For after-call notes: Gemini reads the call, and Sarvam takes over when Gemini refuses (daily limit) or stalls.
 */
export class FallbackChat implements ChatProvider {
  constructor(private readonly first: ChatProvider, private readonly then: ChatProvider, private readonly waitMs: number) {}
  private fellBack = false;
  /** The model that answered the last request, so it is priced at its own rate. */
  get model() { return (this.fellBack ? this.then : this.first).model; }
  async *stream(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<ChatDelta> {
    const giveUp = new AbortController();
    const timer = setTimeout(() => giveUp.abort(), this.waitMs);
    let wrote = false;
    this.fellBack = false;
    try {
      for await (const d of this.first.stream(messages, signal ? AbortSignal.any([signal, giveUp.signal]) : giveUp.signal)) {
        if (d.text && !wrote) { wrote = true; clearTimeout(timer); }
        yield d;
      }
      return;
    } catch (e) {
      if (wrote || signal?.aborted) throw e;
    } finally { clearTimeout(timer); }
    this.fellBack = true;
    yield* this.then.stream(messages, signal);
  }
}
