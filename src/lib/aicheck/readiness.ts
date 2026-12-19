// "Are you ready to use AI?" Twelve statements from the readiness check in the free guide
// ("Is your business ready for AI?", worksheet W1): two from each of the five areas, and two from
// the gate. Scored the same way as the guide, so the online result and the PDF agree.
// Shared by the page (scoring in the browser) and the send route (writing the summary for Paul).

export const SCALE = ['Nay', 'Now and then', 'Depends who’s in', 'Mostly', 'Aye, every time'] as const;

export type AreaId = 'processes' | 'information' | 'tools' | 'people' | 'guardrails' | 'gate';

export const AREAS: { id: AreaId; name: string; ask: string; first30: string }[] = [
  {
    id: 'processes',
    name: 'Your processes',
    ask: 'Does the work happen the same way twice?',
    first30: 'Write down the steps of your most repeated job, and make a template for the thing you send most.',
  },
  {
    id: 'information',
    name: 'Your information',
    ask: 'Can you find it, and can you trust it?',
    first30: 'Get customers and enquiries into one place, and agree which price list is the current one.',
  },
  {
    id: 'tools',
    name: 'Your tools',
    ask: 'Do you know what you’ve already got?',
    first30: 'List every subscription you pay for and check which already have AI built in. You may already be paying for it.',
  },
  {
    id: 'people',
    name: 'Your people',
    ask: 'Is anyone up for it?',
    first30: 'Ask whoever does the admin what eats their week, and find one person happy to try things for an hour a week.',
  },
  {
    id: 'guardrails',
    name: 'Your guardrails',
    ask: 'Do you know where the line is?',
    first30: 'Write your never-goes-in list (customer details, health notes, bank details, passwords), and have a person check anything AI writes before it goes out.',
  },
  { id: 'gate', name: 'Your reason', ask: 'Do you know what you want it for?', first30: 'Time one repetitive job for a week, and write down what better looks like.' },
];

export const QUESTIONS: { area: AreaId; text: string }[] = [
  { area: 'processes', text: 'Our three most repeated jobs (quotes, bookings, invoicing, whatever yours are) follow roughly the same steps every time.' },
  { area: 'processes', text: 'We use templates for the things we send most, rather than starting from blank.' },
  { area: 'information', text: 'Customer details, enquiries and orders live in one or two systems, not scattered across inboxes, notebooks and phones.' },
  { area: 'information', text: 'I can pull up a customer’s full history in about a minute, without asking anyone.' },
  { area: 'tools', text: 'I know every software subscription we pay for and what each one is meant to do.' },
  { area: 'tools', text: 'Our main systems share information with each other, without anyone retyping it.' },
  { area: 'people', text: 'Someone in the business is curious about AI, or at least not dead against it.' },
  { area: 'people', text: 'The people who do the admin have been asked what eats their time.' },
  { area: 'guardrails', text: 'Everyone knows what must never be pasted into a public AI tool: customer details, health notes, bank details, passwords.' },
  { area: 'guardrails', text: 'Anything AI writes is read by a person before it reaches a customer or touches money.' },
  { area: 'gate', text: 'I can name one repetitive job that eats real time every week.' },
  { area: 'gate', text: 'I know roughly how long that job takes now.' },
];

export interface Band {
  id: 'build' | 'try' | 'tidy' | 'not-yet';
  name: string;
  verdict: 'Aye' | 'Nearly' | 'Not yet';
  text: string;
  offer: { name: string; href: string; line: string };
}

const LOOK_ROUND = { name: 'The look-round', href: '/look-round', line: 'A free hour at your place, and a one-page aye/nay list within two days.' };

export const BANDS: Band[] = [
  {
    id: 'build',
    name: 'Aye, ready to build',
    verdict: 'Aye',
    text: 'You’re in good shape. The question now is picking the right job: the one that eats the most time, built properly into the tools you already use.',
    offer: { name: 'The build', href: '/build', line: 'One job, fixed price, about four weeks, built into the tools you already use.' },
  },
  {
    id: 'try',
    name: 'Ready to try one thing',
    verdict: 'Nearly',
    text: 'Enough is in place to try something real. One job, one month, with a person checking every output. Work on your lowest area alongside it.',
    offer: { name: 'The half-day', href: '/half-day', line: 'Four hours with you and whoever does the admin, building the first thing on your own data.' },
  },
  {
    id: 'tidy',
    name: 'Tidy up first',
    verdict: 'Not yet',
    text: 'A tool right now would mostly speed up the mess. Spend a month or two on your lowest area. That work pays for itself whether or not you ever touch AI.',
    offer: LOOK_ROUND,
  },
  {
    id: 'not-yet',
    name: 'Not yet, and that’s worth knowing',
    verdict: 'Not yet',
    text: 'Don’t buy anything yet. Write down your three most repeated jobs, get your customers into one place, and come back in three months. You’ve saved yourself a year of subscriptions.',
    offer: LOOK_ROUND,
  },
];

export interface Readiness {
  /** Out of 100, from the five areas. */
  total: number;
  /** Each area out of 20, gate included. */
  areas: Record<AreaId, number>;
  lowest: AreaId;
  band: Band;
  /** True if the total's band was dropped one because an area scored under 10. */
  dropped: boolean;
  /** The gate scored under 12: no score makes up for not knowing what it's for. */
  gateFailed: boolean;
}

/** answers: twelve numbers, 1 to 5, in QUESTIONS order. */
export function score(answers: number[]): Readiness | null {
  if (answers.length !== QUESTIONS.length || answers.some((a) => !(a >= 1 && a <= 5))) return null;
  const areas = { processes: 0, information: 0, tools: 0, people: 0, guardrails: 0, gate: 0 } as Record<AreaId, number>;
  // Two statements an area, each 1–5, doubled: the same /20 per area as the guide's four statements.
  QUESTIONS.forEach((q, i) => (areas[q.area] += answers[i] * 2));
  const five: AreaId[] = ['processes', 'information', 'tools', 'people', 'guardrails'];
  const total = five.reduce((s, a) => s + areas[a], 0);
  const lowest = five.reduce((lo, a) => (areas[a] < areas[lo] ? a : lo), five[0]);
  let i = total >= 80 ? 0 : total >= 60 ? 1 : total >= 40 ? 2 : 3;
  const dropped = areas[lowest] < 10 && i < 3;
  if (dropped) i += 1;
  return { total, areas, lowest, band: BANDS[i], dropped, gateFailed: areas.gate < 12 };
}
