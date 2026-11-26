// POST /api/guide: the "Get the guide" form on /guide.
//
// Saves the request as a submission of the same "Enquiry" form in Wix Forms that the contact form
// uses (see enquiry.ts), then sends the visitor to /guide/thanks, where the download is. In the
// dashboard it appears under Forms & Submissions with a message that starts "Guide request", and
// creates or updates a contact, so a guide request and a real enquiry are easy to tell apart.
//
// The page tells everyone Paul will follow up by email, so every request can have a personal
// follow-up. The message also records whether they ticked the box for the regular emails: only
// add the people whose message says "Mailing list: yes" to a list.
import type { APIRoute } from 'astro';
import { submissions } from '@wix/forms';

/** The "Enquiry" form in Wix Forms (Dashboard → Forms & Submissions). */
const FORM_ID = '90b8361e-c889-486f-b661-a4e66dc045f4';
const GUIDE = 'Is your business ready for AI?';

const TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const CLICK_IDS = ['fbclid', 'gclid', 'msclkid'];

function clean(v: FormDataEntryValue | null, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** utm tags as "source=facebook · medium=social", plus which ad platform (not the click ID itself). */
function tracking(form: FormData): string {
  const parts = TAGS.map((k) => [k.slice(4), clean(form.get(k), 100)]).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`);
  const click = CLICK_IDS.find((k) => clean(form.get(k), 300));
  if (click) parts.push(`click=${click}`);
  return parts.join(' · ');
}

function page(title: string, text: string, status: number): Response {
  return new Response(
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} — Ey-aye</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600&family=Archivo+Black&display=swap"><link rel="stylesheet" href="/style.css"></head><body><main><section class="wrap hero"><div class="hero-copy"><h1>${title}.</h1><p class="lead">${text}</p><div class="hero-actions"><a href="javascript:history.back()" class="btn btn-outline">Go back</a></div></div></section></main></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

// Relative, because behind Wix's proxy the request URL is an internal address, not the public one.
const thanks = () => new Response(null, { status: 303, headers: { Location: '/guide/thanks' } });

export const POST: APIRoute = async ({ request }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return page('That didn’t send', 'Something went wrong reading the form. Please try again.', 400);
  }
  // The hidden "botcheck" box is only ever ticked by bots: send them on and save nothing.
  if (form.get('botcheck')) return thanks();

  const name = clean(form.get('name'), 120);
  const email = clean(form.get('email'), 200);
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return page('Nearly', 'We need your name and a working email address. Go back and check those two.', 400);
  }

  // Keyed by the Wix form's field targets. Empty values are left out (an optional field can be blank).
  const values: Record<string, string> = {
    name,
    email,
    message: `Guide request: ${GUIDE}\nMailing list: ${form.get('emails') === 'yes' ? 'yes' : 'no'}`,
    landing_page: clean(form.get('landing'), 200),
    tracking: tracking(form),
  };
  for (const k of Object.keys(values)) if (!values[k]) delete values[k];

  try {
    // Any resolved status (CONFIRMED, PENDING) means the submission exists: on to the download either way.
    await submissions.createSubmission({ formId: FORM_ID, submissions: values });
  } catch (err) {
    // They asked for a free guide: don't keep it from them because the form is down.
    console.error('guide request failed', err);
  }
  return thanks();
};

export const GET: APIRoute = () => new Response(null, { status: 303, headers: { Location: '/guide' } });
