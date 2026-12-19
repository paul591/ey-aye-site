// POST /api/ai-check/start: the first step of the free AI check on /ai-check.
//
// Takes the business name, town, trade and (optional) website. Checks them, applies the limits,
// runs the website checks, and hands back a signed ticket plus the questions and AI tools to ask.
// The page then asks each tool each question through /api/ai-check/ask, one request at a time.
//
// Every check is also saved to the "AiChecks" collection in the Wix CMS (if it exists), so Paul
// can see which local businesses ran it, even the ones who didn't leave an email.
import type { APIRoute } from 'astro';
import { items } from '@wix/data';
import { auth } from '@wix/essentials';
import { ENGINES, enabledEngines, setting } from '../../../lib/aicheck/config';
import { buildPrompts, type Business } from '../../../lib/aicheck/prompts';
import { checkSite } from '../../../lib/aicheck/sitecheck';
import { sign } from '../../../lib/aicheck/token';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Limits, held in memory. Wix may run a few copies of the site, so they're approximate; the real
// backstop is the monthly spend limit set on each AI tool's account.
const perIp = new Map<string, number[]>();
let day = '';
let today = 0;

function ipOf(request: Request): string {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
}

function underLimits(ip: string, daily: number): 'ok' | 'ip' | 'day' {
  const now = Date.now();
  const d = new Date().toISOString().slice(0, 10);
  if (d !== day) {
    day = d;
    today = 0;
  }
  if (today >= daily) return 'day';
  const recent = (perIp.get(ip) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= 4) return 'ip';
  recent.push(now);
  perIp.set(ip, recent);
  if (perIp.size > 5000) perIp.clear();
  today += 1;
  return 'ok';
}

function normaliseWebsite(raw: string): string | undefined {
  if (!raw) return undefined;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    if (!u.hostname.includes('.')) return undefined;
    return `${u.protocol}//${u.hostname}${u.pathname === '/' ? '/' : u.pathname}`;
  } catch {
    return undefined;
  }
}

export const POST: APIRoute = async ({ request }) => {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'That didn’t come through properly. Try again.' }, 400);
  }
  // The hidden "botcheck" box is only ever filled in by bots.
  if (body.botcheck) return json({ error: 'Something went wrong. Try again.' }, 400);

  const b: Business = {
    name: clean(body.name, 80),
    town: clean(body.town, 50),
    trade: clean(body.trade, 50),
    website: normaliseWebsite(clean(body.website, 200)),
  };
  if (b.name.length < 2 || b.town.length < 2 || b.trade.length < 2) {
    return json({ error: 'We need your business name, your town and what you do.' }, 400);
  }
  if (clean(body.website, 200) && !b.website) {
    return json({ error: 'That website address doesn’t look right. Leave it blank if you’re not sure.' }, 400);
  }

  const engines = await enabledEngines();
  if (!engines.length) return json({ error: 'The AI check isn’t switched on just yet. Please try again later.' }, 503);

  const daily = Number(await setting('AI_CHECK_DAILY_LIMIT')) || 60;
  const limit = underLimits(ipOf(request), daily);
  if (limit === 'ip') return json({ error: 'You’ve run a few checks already. Give it an hour and try again.' }, 429);
  if (limit === 'day') return json({ error: 'We’ve run all today’s free checks. Try again tomorrow, or book a free look-round instead.' }, 429);

  const id = crypto.randomUUID();
  const site = b.website ? await checkSite(b.website, b).catch(() => null) : null;
  const token = await sign({ b, engines, id });

  console.log(`ai-check start ${id}: ${b.name}, ${b.town} (${b.trade}) ${b.website ?? ''}`);
  try {
    await auth.elevate(items.insert)('AiChecks', {
      checkId: id,
      business: b.name,
      town: b.town,
      trade: b.trade,
      website: b.website ?? '',
      siteChecks: site ? `${site.filter((c) => c.ok).length} of ${site.length}` : '',
      landingPage: clean(body.landing, 200),
      tracking: clean(body.tracking, 300),
    });
  } catch {
    // No "AiChecks" collection yet: the check still runs, it just isn't logged.
  }

  return json({
    token,
    engines: ENGINES.filter((e) => engines.includes(e.id)).map(({ id, label }) => ({ id, label })),
    prompts: buildPrompts(b),
    site,
  });
};

export const GET: APIRoute = () => new Response(null, { status: 303, headers: { Location: '/ai-check' } });
