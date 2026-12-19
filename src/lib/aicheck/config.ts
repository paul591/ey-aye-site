// Keys and settings for the free AI check, read on the server only.
//
// Each value is looked up in the site's environment first, then in Wix's Secrets Manager
// (Dashboard → Developer Tools → Secrets Manager), so the keys never live in the code.
// An AI tool is only asked if its key is set: start with Claude alone and add the others later.
//
//   ANTHROPIC_API_KEY    Claude            console.anthropic.com
//   OPENAI_API_KEY       ChatGPT           platform.openai.com
//   GEMINI_API_KEY       Gemini            aistudio.google.com
//   PERPLEXITY_API_KEY   Perplexity        perplexity.ai/settings/api
//   AI_CHECK_SECRET      Any long random string (16+ characters); signs each check so the ask route can't be used on its own.
//
// Optional overrides, same places: AI_CHECK_CLAUDE_MODEL, AI_CHECK_OPENAI_MODEL,
// AI_CHECK_GEMINI_MODEL, AI_CHECK_PERPLEXITY_MODEL, AI_CHECK_DAILY_LIMIT (checks a day, all visitors).
import { getSecret } from 'astro:env/server';
import { secrets } from '@wix/secrets';
import { auth } from '@wix/essentials';

const cache = new Map<string, { value: string; at: number }>();
const TTL = 10 * 60 * 1000;

export async function setting(name: string): Promise<string> {
  let env: string | undefined;
  try {
    env = getSecret(name);
  } catch {
    env = undefined;
  }
  if (env) return env;
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  let value = '';
  try {
    const res = await auth.elevate(secrets.getSecretValue)(name);
    value = res?.value ?? '';
  } catch {
    value = ''; // Not set (or not readable): treated as switched off.
  }
  cache.set(name, { value, at: Date.now() });
  return value;
}

export type EngineId = 'chatgpt' | 'gemini' | 'claude' | 'perplexity';

export const ENGINES: { id: EngineId; label: string; key: string }[] = [
  { id: 'chatgpt', label: 'ChatGPT', key: 'OPENAI_API_KEY' },
  { id: 'gemini', label: 'Gemini', key: 'GEMINI_API_KEY' },
  { id: 'claude', label: 'Claude', key: 'ANTHROPIC_API_KEY' },
  { id: 'perplexity', label: 'Perplexity', key: 'PERPLEXITY_API_KEY' },
];

/** The tools that have a key, in display order. */
export async function enabledEngines(): Promise<EngineId[]> {
  const keys = await Promise.all(ENGINES.map((e) => setting(e.key)));
  return ENGINES.filter((_, i) => !!keys[i]).map((e) => e.id);
}

export const DEFAULT_MODELS: Record<EngineId, string> = {
  claude: 'claude-opus-5-5',
  chatgpt: 'gpt-6.3-astra',
  gemini: 'gemini-3.8-flash',
  perplexity: 'sonar',
};

export async function model(id: EngineId): Promise<string> {
  const name = { claude: 'AI_CHECK_CLAUDE_MODEL', chatgpt: 'AI_CHECK_OPENAI_MODEL', gemini: 'AI_CHECK_GEMINI_MODEL', perplexity: 'AI_CHECK_PERPLEXITY_MODEL' }[id];
  return (await setting(name)) || DEFAULT_MODELS[id];
}
