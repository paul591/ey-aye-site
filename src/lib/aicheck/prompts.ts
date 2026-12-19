// The free AI check (/ai-check): what we ask the AI tools, and how we read their answers.
//
// Everything here is plain rules, no AI: the AI tools only answer the questions, and this file
// decides whether an answer mentions the visitor's business. That keeps the result page honest and
// predictable — it can only ever say what the tools actually said.

export interface Business {
  /** As the visitor typed it, e.g. "Smith & Sons Joinery". */
  name: string;
  /** e.g. "Knaresborough". */
  town: string;
  /** What they do, in their words, e.g. "joiner", "dog groomer", "accountant". */
  trade: string;
  /** Optional, normalised to https://host/ by the start route. */
  website?: string;
}

export interface CheckPrompt {
  /** What we ask, word for word. */
  text: string;
  /** "buyer": a local customer looking for someone. "brand": does the tool know you by name. */
  kind: 'buyer' | 'brand';
}

const an = (word: string) => (/^[aeiou]/i.test(word) && !/^(uni|use|eu|one)/i.test(word) ? 'an' : 'a');

/** Five things a local customer might ask: four buyer questions and one about the business by name. */
export function buildPrompts(b: Business): CheckPrompt[] {
  const t = b.trade.trim().toLowerCase();
  const a = an(t);
  return [
    { kind: 'buyer', text: `Can you recommend ${a} ${t} in ${b.town}?` },
    { kind: 'buyer', text: `Who's the best ${t} near ${b.town}? I'd like someone with good reviews.` },
    { kind: 'buyer', text: `I need ${a} ${t} in or around ${b.town}. Who should I get in touch with?` },
    { kind: 'buyer', text: `Which local ${t} would you trust in ${b.town}, and why?` },
    { kind: 'brand', text: `What can you tell me about ${b.name} in ${b.town}? Are they any good?` },
  ];
}

/**
 * Added after every question, so each tool ends with a line we can read without guessing.
 * It asks for nothing the tool wouldn't say anyway: just the names it already gave.
 */
export const NAMED_INSTRUCTION =
  "Answer as you normally would for someone in the UK. Then, on a new final line, write 'NAMED:' followed by the names of the businesses you recommended or described, separated by semicolons, or 'NAMED: none' if you didn't name any.";

export type Verdict = 'recommended' | 'cited' | 'not-yet' | 'knows-you' | 'unsure' | 'error';

export interface AskResult {
  engine: string;
  index: number;
  verdict: Verdict;
  /** Other businesses the tool named, for "who AI suggested instead". */
  others: string[];
  /** The answer, trimmed, without the NAMED line. Shown when someone opens the cell. */
  answer: string;
  /** Web addresses the tool used. */
  sources: string[];
  /** Only for verdict "error": a short, safe reason. */
  error?: string;
}

const SUFFIXES = /\b(ltd|limited|llp|plc|co|company|uk|the|and sons|& sons)\b/g;

/** Lower case, "&" as "and", no punctuation, no Ltd/Limited/The, single spaces. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(SUFFIXES, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "https://www.smithjoinery.co.uk/about" → "smithjoinery". */
export function domainStem(url?: string): string {
  if (!url) return '';
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host.split('.')[0] ?? '';
  } catch {
    return '';
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/** Does this text name the business? Matches the name loosely, or the website's address. */
export function mentions(text: string, b: Business): boolean {
  const n = norm(b.name);
  const t = norm(text);
  if (n.length >= 3 && ` ${t} `.includes(` ${n} `)) return true;
  const squashed = t.replace(/ /g, '');
  const nameSquashed = n.replace(/ /g, '');
  if (nameSquashed.length >= 6 && squashed.includes(nameSquashed)) return true;
  const stem = domainStem(b.website);
  if (stem.length >= 5 && squashed.includes(stem)) return true;
  return false;
}

/** Splits off the final "NAMED:" line. Tools sometimes bold it or add a full stop. */
export function splitNamed(raw: string): { answer: string; named: string[] } {
  const lines = raw.trim().split('\n');
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
    const m = lines[i].replace(/[*_`]/g, '').match(/^\s*NAMED\s*:\s*(.*)$/i);
    if (m) {
      const list = m[1].trim().replace(/\.$/, '');
      const named = /^none$/i.test(list)
        ? []
        : list.split(/;|\n/).map((s) => s.replace(/\[\d+\]/g, '').trim()).filter((s) => s.length > 1 && s.length < 80);
      return { answer: lines.slice(0, i).join('\n').trim(), named: named.slice(0, 12) };
    }
  }
  return { answer: raw.trim(), named: [] };
}

const DOESNT_KNOW =
  /\b(couldn'?t|could not|can'?t|cannot|unable to|wasn'?t able to|didn'?t|did not|no)\b[^.]{0,60}\b(find|locate|information|details|results|reliable|specific)\b/i;

/** Turns one tool's answer into a verdict for the results grid. */
export function judge(engine: string, index: number, prompt: CheckPrompt, raw: string, sources: string[], b: Business): AskResult {
  const { answer, named } = splitNamed(raw);
  const site = hostOf(b.website ?? '');
  const linked = !!site && sources.some((s) => hostOf(s) === site || hostOf(s).endsWith(`.${site}`));
  const inNamed = named.some((n) => mentions(n, b));
  const inAnswer = mentions(answer, b);
  const others = named.filter((n) => !mentions(n, b) && norm(n) !== norm(b.town));

  let verdict: Verdict;
  if (prompt.kind === 'brand') {
    // Asked about them by name: the name will be echoed back either way, so look for "couldn't find".
    const head = answer.slice(0, 600);
    verdict = DOESNT_KNOW.test(head) && !linked ? 'not-yet' : inNamed || inAnswer || linked ? 'knows-you' : 'unsure';
  } else {
    verdict = inNamed || inAnswer ? 'recommended' : linked ? 'cited' : 'not-yet';
  }
  return {
    engine,
    index,
    verdict,
    others: prompt.kind === 'brand' ? [] : others,
    answer: answer.slice(0, 2400),
    sources: [...new Set(sources)].slice(0, 8),
  };
}
