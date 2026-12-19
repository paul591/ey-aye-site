// POST /api/ai-check/ask: asks one AI tool one of the check's questions.
//
// Body: { token, engine, index }. The token comes from /api/ai-check/start and says which business,
// which tools and for how long; anything outside it is refused. One tool and one question per
// request keeps each well inside Wix's 60-second limit, and lets the page fill in the grid as
// answers arrive.
import type { APIRoute } from 'astro';
import { ask } from '../../../lib/aicheck/engines';
import { buildPrompts, judge, type AskResult } from '../../../lib/aicheck/prompts';
import { verify } from '../../../lib/aicheck/token';
import type { EngineId } from '../../../lib/aicheck/config';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// Each ticket may ask each tool each question once (per copy of the site), so a ticket can't be replayed for free AI.
const asked = new Map<string, number>();

export const POST: APIRoute = async ({ request }) => {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const ticket = await verify(body.token);
  if (!ticket) return json({ error: 'This check has expired. Start it again.' }, 401);

  const engine = body.engine as EngineId;
  const index = Number(body.index);
  const prompts = buildPrompts(ticket.b);
  if (!ticket.engines.includes(engine) || !Number.isInteger(index) || index < 0 || index >= prompts.length) {
    return json({ error: 'bad request' }, 400);
  }

  const once = `${ticket.id}:${engine}:${index}`;
  if (asked.has(once)) return json({ error: 'Already asked.' }, 409);
  asked.set(once, Date.now());
  if (asked.size > 20000) for (const [k, t] of asked) if (Date.now() - t > 30 * 60 * 1000) asked.delete(k);

  const prompt = prompts[index];
  try {
    const raw = await ask(engine, prompt.text, ticket.b.town);
    return json(judge(engine, index, prompt, raw.text, raw.sources, ticket.b));
  } catch (err) {
    console.error(`ai-check ask ${ticket.id} ${engine} #${index} failed`, err);
    const timedOut = err instanceof Error && /abort|timeout|timed out/i.test(`${err.name} ${err.message}`);
    const result: AskResult = {
      engine,
      index,
      verdict: 'error',
      others: [],
      answer: '',
      sources: [],
      error: timedOut ? 'Didn’t answer in time' : 'Couldn’t ask just now',
    };
    return json(result);
  }
};
