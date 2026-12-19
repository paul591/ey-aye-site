// "Can AI read your website?" Six plain checks on the visitor's home page and robots.txt.
// No AI involved: each check is a rule, with the reason and the fix written out.
import { norm, type Business } from './prompts';

export interface SiteCheck {
  id: string;
  ok: boolean;
  title: string;
  /** Why it passed or failed, in a sentence. */
  detail: string;
}

/**
 * The crawlers the AI tools use to look things up when someone asks. Blocking these keeps you out
 * of their answers. (Google's and Bing's own crawlers too: Gemini and Google's AI answers lean on
 * Google's index, and ChatGPT's search leans on Bing's.)
 */
const SEARCH_BOTS = ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Googlebot', 'Bingbot'];
/** Crawlers that only collect training data. Blocking these is a fair choice and doesn't hide you. */
const TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot'];

/**
 * Only public web addresses: no IP addresses, no ports, no internal names. (The site runs on Wix's
 * worker runtime, whose outbound requests can't reach private networks anyway; this is belt and braces.)
 */
function safeUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /\.(local|internal|lan|localhost|home|corp)$/.test(host)) return null;
  return u;
}

/** GET with a size cap and redirects followed by hand, each hop checked. */
async function get(url: string, maxBytes = 1_500_000): Promise<{ url: string; status: number; body: string } | null> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const safe = safeUrl(current);
    if (!safe) return null;
    let res: Response;
    try {
      res = await fetch(safe, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EyAyeAICheck/1.0; +https://ey-aye.co.uk/ai-check)', Accept: 'text/html,text/plain;q=0.9,*/*;q=0.5' },
      });
    } catch {
      return null;
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, safe).toString();
      continue;
    }
    const reader = res.body?.getReader();
    let body = '';
    if (reader) {
      const dec = new TextDecoder();
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        body += dec.decode(value, { stream: true });
        if (size > maxBytes) {
          await reader.cancel();
          break;
        }
      }
    }
    return { url: safe.toString(), status: res.status, body };
  }
  return null;
}

/** Which of these crawlers robots.txt shuts out of the whole site. */
export function blockedBots(robots: string, bots: string[] = [...SEARCH_BOTS, ...TRAINING_BOTS]): string[] {
  const groups: { agents: string[]; disallowAll: boolean }[] = [];
  let cur: { agents: string[]; disallowAll: boolean } | null = null;
  let lastWasAgent = false;
  for (const line of robots.split(/\r?\n/)) {
    const l = line.replace(/#.*/, '').trim();
    const m = l.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, field, value] = m;
    if (/^user-agent$/i.test(field)) {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], disallowAll: false };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && /^disallow$/i.test(field) && value.trim() === '/') cur.disallowAll = true;
      if (cur && /^allow$/i.test(field) && value.trim() === '/') cur.disallowAll = false;
    }
  }
  const star = groups.find((g) => g.agents.includes('*'));
  return bots.filter((bot) => {
    const own = groups.find((g) => g.agents.includes(bot.toLowerCase()));
    return own ? own.disallowAll : !!star?.disallowAll;
  });
}

const text = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

const SCHEMA_TYPES = /"@type"\s*:\s*\[?\s*"[^"]*(LocalBusiness|Organization|Store|Service|ProfessionalService|HomeAndConstructionBusiness|HealthAndBeautyBusiness|FoodEstablishment|MedicalBusiness|AutomotiveBusiness|LegalService|AccountingService|Plumber|Electrician|Dentist|Restaurant|Cafe)"/i;

/** Runs the six checks. If the site can't be reached at all, says so as the first (and only) check. */
export async function checkSite(website: string, b: Business): Promise<SiteCheck[]> {
  const home = await get(website);
  if (!home || home.status >= 400 || !home.body) {
    return [
      {
        id: 'reachable',
        ok: false,
        title: 'We couldn’t open your website',
        detail: home ? `It answered with error ${home.status}. If we can’t open it, the AI tools may not be able to either.` : 'It didn’t answer in time, or the address isn’t a public website. Check the address and try again.',
      },
    ];
  }
  const html = home.body;
  const words = norm(text(html));
  const robots = await get(new URL('/robots.txt', home.url).toString(), 200_000);
  const readable = robots && robots.status < 400 ? robots.body : '';
  const blocked = blockedBots(readable, SEARCH_BOTS);
  const trainingOnly = blockedBots(readable, TRAINING_BOTS);

  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? '';
  const description = html.match(/<meta[^>]+name=["']description["'][^>]*>/i)?.[0]?.match(/content=["']([^"']*)["']/i)?.[1]?.trim() ?? '';
  const hasSchema = /<script[^>]+application\/ld\+json[^>]*>[\s\S]*?<\/script>/i.test(html) && SCHEMA_TYPES.test(html);
  const town = norm(b.town);
  const tradeWords = norm(b.trade).split(' ').filter((w) => w.length >= 3);
  const saysTown = town.length >= 3 && ` ${words} `.includes(` ${town} `);
  // "joinery" for "joiner", "groomer" for "dog groomer": the first five letters of any word is enough.
  const saysTrade = tradeWords.length > 0 && tradeWords.some((w) => words.includes(w.slice(0, Math.min(w.length, 5))));
  const hasPhone = /(?:\+44\s?|\b0)(?:\d[\s-]?){9,10}\b/.test(text(html)) || /href=["']tel:/i.test(html);

  return [
    {
      id: 'https',
      ok: home.url.startsWith('https://'),
      title: 'Secure address (https)',
      detail: home.url.startsWith('https://') ? 'Your site loads securely.' : 'Your site doesn’t load over https. AI tools and browsers trust secure sites more. Most hosts switch it on for free.',
    },
    {
      id: 'bots',
      ok: blocked.length === 0,
      title: 'AI tools are allowed in',
      detail:
        blocked.length > 0
          ? `Your robots.txt blocks ${blocked.join(', ')}. Those are the crawlers AI tools use to look you up, so they can’t recommend you from your own site.`
          : trainingOnly.length > 0
            ? `The AI tools can look you up. You block ${trainingOnly.join(', ')}, which only collect training data: a fair choice, and it doesn’t hide you.`
            : 'Your robots.txt lets the AI tools’ crawlers in, so they can read your pages.',
    },
    {
      id: 'says-what-where',
      ok: saysTown && saysTrade,
      title: 'Says what you do and where',
      detail:
        saysTown && saysTrade
          ? `Your home page mentions ${b.town} and what you do. That’s what AI matches a local question against.`
          : !saysTown && !saysTrade
            ? `We couldn’t find “${b.town}” or “${b.trade}” on your home page. Someone asking for a ${b.trade} in ${b.town} needs to find both words there.`
            : !saysTown
              ? `Your home page doesn’t mention ${b.town}. Say where you work in plain words, near the top.`
              : `Your home page doesn’t clearly say you’re a ${b.trade}. Use the words a customer would type.`,
    },
    {
      id: 'schema',
      ok: hasSchema,
      title: 'Business details in a form machines read',
      detail: hasSchema
        ? 'Your site has business details marked up for search engines and AI (schema.org).'
        : 'There’s no business markup (schema.org) on your home page: name, address, phone, opening hours, in a form AI reads without guessing. Most site builders have a setting for it.',
    },
    {
      id: 'title',
      ok: title.length >= 10 && description.length >= 50,
      title: 'Page title and description',
      detail:
        title.length >= 10 && description.length >= 50
          ? 'Your home page has a proper title and description.'
          : !description
            ? 'Your home page has no description. It’s the summary search engines and AI show for you, so write one that says what you do and where.'
            : 'Your page title or description is very short. Say what you do and where, in a sentence.',
    },
    {
      id: 'phone',
      ok: hasPhone,
      title: 'A phone number on the page',
      detail: hasPhone ? 'There’s a phone number on your home page.' : 'We couldn’t find a phone number on your home page. AI tools like to give people a way to get in touch.',
    },
  ];
}
