// POST /api/ai-check/send: "Send me the full write-up" on the AI check's results.
//
// Saves the visitor's name and email with their whole result as a submission of the "Enquiry" form
// in Wix Forms, like the guide does (see guide.ts). It shows under Forms & Submissions with a
// message that starts "AI check", creates or updates a contact, and Wix emails Paul. The page
// tells them Paul will send the write-up himself, so every one gets a personal reply.
import type { APIRoute } from 'astro';
import { submissions } from '@wix/forms';
import { AREAS, QUESTIONS, SCALE, score } from '../../../lib/aicheck/readiness';

/** The "Enquiry" form in Wix Forms (Dashboard → Forms & Submissions). */
const FORM_ID = '90b8361e-c889-486f-b661-a4e66dc045f4';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const block = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim().slice(0, max) : '');

export const POST: APIRoute = async ({ request }) => {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'That didn’t send. Try again.' }, 400);
  }
  if (body.botcheck) return json({ ok: true });

  const name = clean(body.name, 120);
  const email = clean(body.email, 200);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'We need your name and a working email address.' }, 400);
  }

  const business = clean(body.business, 80);
  const lines = [
    `AI check: ${business}, ${clean(body.town, 50)} (${clean(body.trade, 50)})`,
    clean(body.website, 200) ? `Website: ${clean(body.website, 200)}` : 'Website: none given',
    `Mailing list: ${body.emails === 'yes' ? 'yes' : 'no'}`,
    '',
    block(body.summary, 2500),
  ];

  // The readiness answers, scored again here so what Paul reads can't drift from the guide's rules.
  const answers = Array.isArray(body.answers) ? body.answers.map(Number) : [];
  const r = score(answers);
  if (r) {
    lines.push(
      '',
      `Readiness: ${r.total}/100, ${r.band.name}${r.dropped ? ' (dropped a band: one area under 10)' : ''}${r.gateFailed ? '. Gate under 12: no clear job for it yet' : ''}`,
      `Lowest area: ${AREAS.find((a) => a.id === r.lowest)?.name} (${r.areas[r.lowest]}/20)`,
      ...QUESTIONS.map((q, i) => `- ${SCALE[answers[i] - 1]}: ${q.text}`),
    );
  }

  const values: Record<string, string> = {
    name,
    email,
    business,
    message: lines.join('\n').slice(0, 5000),
    landing_page: clean(body.landing, 200) || '/ai-check',
    tracking: clean(body.tracking, 300),
  };
  for (const k of Object.keys(values)) if (!values[k]) delete values[k];

  try {
    await submissions.createSubmission({ formId: FORM_ID, submissions: values });
  } catch (err) {
    console.error('ai-check send failed', err);
    return json({ error: 'That didn’t send. Email howdo@ey-aye.co.uk instead and we’ll sort it.' }, 502);
  }
  return json({ ok: true });
};
