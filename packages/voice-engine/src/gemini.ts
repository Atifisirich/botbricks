/**
 * Google Gemini as the agent's brain, through Google's OpenAI-compatible chat endpoint (same streaming format as Sarvam's):
 *   https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
 * Hearing (speech to text) and the voice stay with their own providers; only the replies are written by Gemini.
 */
import { estimateTokens, type ChatDelta, type ChatMessage, type ChatProvider } from './providers';

const URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

export interface GeminiConfig {
  apiKey: string; model?: string; temperature?: number; maxTokens?: number; timeoutMs?: number;
  /** Test hook. */
  fetchImpl?: typeof fetch;
}

export class GeminiError extends Error {}

export class GeminiChat implements ChatProvider {
  readonly model: string;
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
      reasoning_effort: 'none',
    };
    const timeout = AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000);
    const send = (b: Record<string, unknown>) => doFetch(URL, {
      method: 'POST', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.cfg.apiKey}` }, body: JSON.stringify(b),
    });
    let res = await send(body);
    // A model that cannot switch thinking off refuses the setting: ask again without it.
    if (res.status === 400) {
      const text = await res.text().catch(() => '');
      if (/reasoning|thinking/i.test(text)) { delete body.reasoning_effort; res = await send(body); }
      else throw new GeminiError(`Gemini refused the request (400): ${text.slice(0, 200)}`);
    }
    if (!res.ok) throw new GeminiError(`Gemini chat failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    if (!res.body) throw new GeminiError('Gemini chat returned no stream');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', written = '';
    let reported: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | undefined;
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
      yield { usage: { input: reported.prompt_tokens, output: reported.completion_tokens ?? 0, cached: reported.prompt_tokens_details?.cached_tokens } };
    } else {
      yield { usage: { input: estimateTokens(messages.map((m) => m.content).join('\n')), output: estimateTokens(written), estimated: true } };
    }
  }
}
