// Asks one AI tool one question, with its web search switched on and the searcher placed in the
// visitor's town, the way the tool's own app looks things up. Returns the raw answer and the web
// addresses it used; prompts.ts decides what the answer means.
//
// Each call is its own request from the page, so no single request comes near Wix's 60-second limit.
import Anthropic from '@anthropic-ai/sdk';
import { setting, model, type EngineId } from './config';
import { NAMED_INSTRUCTION } from './prompts';

export interface RawAnswer {
  text: string;
  sources: string[];
}

/** Every call gives up after this long, well inside Wix's 60 seconds. */
const TIME_LIMIT = 48_000;

const question = (q: string) => `${q}\n\n${NAMED_INSTRUCTION}`;

async function claude(q: string, town: string): Promise<RawAnswer> {
  const client = new Anthropic({ apiKey: await setting('ANTHROPIC_API_KEY'), timeout: TIME_LIMIT, maxRetries: 0 });
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: question(q) }];
  const tools: Anthropic.Beta.Messages.BetaToolUnion[] = [
    {
      type: 'web_search_20260318',
      name: 'web_search',
      max_uses: 3,
      user_location: { type: 'approximate', city: town, country: 'GB', timezone: 'Europe/London' },
    },
  ];
  const started = Date.now();
  let res: Anthropic.Beta.Messages.BetaMessage | undefined;
  for (let turn = 0; turn < 4; turn++) {
    res = await client.beta.messages.create({
      model: await model('claude'),
      max_tokens: 4000,
      // Low effort: a quick, ordinary answer, like the app gives, at a fraction of the cost.
      output_config: { effort: 'low' },
      // If a safety check ever declines, the API retries on a suitable model instead of failing.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      tools,
      messages,
    } as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);
    // A long search can pause the turn: send it back unchanged and the server carries on.
    if (res.stop_reason !== 'pause_turn' || Date.now() - started > TIME_LIMIT - 8000) break;
    messages.push({ role: 'assistant', content: res.content });
  }
  if (!res) throw new Error('no answer');
  if (res.stop_reason === 'refusal') return { text: 'NAMED: none', sources: [] };

  let text = '';
  const sources: string[] = [];
  for (const block of res.content) {
    if (block.type === 'text') {
      text += block.text;
      for (const c of block.citations ?? []) if ('url' in c && typeof c.url === 'string') sources.push(c.url);
    } else if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
      for (const r of block.content) if (r.type === 'web_search_result') sources.push(r.url);
    }
  }
  return { text, sources };
}

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIME_LIMIT),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function chatgpt(q: string, town: string): Promise<RawAnswer> {
  const data = await postJson(
    'https://api.openai.com/v1/responses',
    { Authorization: `Bearer ${await setting('OPENAI_API_KEY')}` },
    {
      model: await model('chatgpt'),
      tools: [{ type: 'web_search', user_location: { type: 'approximate', country: 'GB', city: town, timezone: 'Europe/London' } }],
      input: question(q),
    },
  );
  let text = '';
  const sources: string[] = [];
  for (const item of data.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (part.type !== 'output_text') continue;
      text += part.text ?? '';
      for (const a of part.annotations ?? []) if (a.type === 'url_citation' && a.url) sources.push(a.url);
    }
  }
  return { text, sources };
}

async function gemini(q: string, town: string): Promise<RawAnswer> {
  const m = await model('gemini');
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
    { 'x-goog-api-key': await setting('GEMINI_API_KEY') },
    {
      // Gemini's search has no location setting, so the town goes in the question's context instead.
      systemInstruction: { parts: [{ text: `The user is in ${town}, United Kingdom.` }] },
      contents: [{ role: 'user', parts: [{ text: question(q) }] }],
      tools: [{ google_search: {} }],
    },
  );
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  // Gemini's links are redirects; the title holds the real site's domain, e.g. "smithjoinery.co.uk".
  const sources = (cand?.groundingMetadata?.groundingChunks ?? [])
    .map((c: any) => c.web?.title)
    .filter((t: unknown): t is string => typeof t === 'string')
    .map((t: string) => (/^https?:/.test(t) ? t : `https://${t}`));
  return { text, sources };
}

async function perplexity(q: string, town: string): Promise<RawAnswer> {
  const data = await postJson(
    'https://api.perplexity.ai/chat/completions',
    { Authorization: `Bearer ${await setting('PERPLEXITY_API_KEY')}` },
    {
      model: await model('perplexity'),
      messages: [
        { role: 'system', content: `The user is in ${town}, United Kingdom.` },
        { role: 'user', content: question(q) },
      ],
      web_search_options: { user_location: { country: 'GB' } },
    },
  );
  const text = data.choices?.[0]?.message?.content ?? '';
  const sources: string[] = [
    ...(data.citations ?? []),
    ...(data.search_results ?? []).map((r: any) => r.url),
  ].filter((u: unknown): u is string => typeof u === 'string');
  return { text, sources };
}

export async function ask(engine: EngineId, q: string, town: string): Promise<RawAnswer> {
  switch (engine) {
    case 'claude':
      return claude(q, town);
    case 'chatgpt':
      return chatgpt(q, town);
    case 'gemini':
      return gemini(q, town);
    case 'perplexity':
      return perplexity(q, town);
  }
}
