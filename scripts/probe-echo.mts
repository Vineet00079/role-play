/**
 * Isolation probe — WHY does Continue echo earlier assistant turns verbatim?
 *
 * Flow: build a real tavern history (3 calls), then issue Continue with
 * 3 prompt variants directly against ZAI:
 *   A) full stack: history + wrapped CONTINUE_DIRECTIVE + novelty(isContinue:true)  [what the app sends now]
 *   B) no novelty: history + wrapped CONTINUE_DIRECTIVE only
 *   C) novelty with isContinue:false (story state + banned openings, NO continuation section)
 * Reports which variant echoes an earlier turn.
 */
import { readFileSync } from 'fs';
import {
  ROLEPLAY_SYSTEM_PROMPT,
  wrapUserMessage,
  CONTINUE_DIRECTIVE,
  extractUserProfile,
  buildUserProfileDirective,
} from '../src/lib/roleplay-system';
import { buildNoveltyDirective } from '../src/lib/anti-repetition';

const cfg = JSON.parse(readFileSync('/etc/.z-ai-config', 'utf8'));
const url = cfg.baseUrl.replace(/\/$/, '') + '/chat/completions';

const WORLD =
  'A busy medieval fantasy tavern called The Gilded Boar. Magic exists but is rare and expensive. Merchants, knights, rogues and minstrels drink here. Prices are in copper and silver coins. The tavern keeper knows every rumor in town.';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

async function zai(messages: any[], tag: string): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
      'X-Z-AI-From': 'Z',
      'X-Chat-Id': `echo-probe-${tag}-${Date.now()}`,
      ...(cfg.userId ? { 'X-User-Id': cfg.userId } : {}),
      ...(cfg.token ? { 'X-Token': cfg.token } : {}),
    },
    body: JSON.stringify({
      messages,
      stream: false,
      thinking: { type: 'disabled' },
      temperature: 1.0,
      presence_penalty: 0.35,
      frequency_penalty: 0.45,
    }),
  });
  const txt = await res.text();
  if (!res.ok) {
    console.error(`[${tag}] HTTP ${res.status}: ${txt.slice(0, 300)}`);
    return '';
  }
  try {
    const parsed = JSON.parse(txt);
    const c = parsed?.choices?.[0]?.message?.content ?? '';
    if (!c) console.error(`[${tag}] 200 but empty content: ${txt.slice(0, 300)}`);
    return c;
  } catch {
    console.error(`[${tag}] non-JSON: ${txt.slice(0, 300)}`);
    return txt.slice(0, 200);
  }
}

function baseMessages(history: Array<{ role: string; content: string }>) {
  const msgs: any[] = [{ role: 'system', content: ROLEPLAY_SYSTEM_PROMPT }];
  msgs.push({
    role: 'system',
    content: `# WORLD CONTRACT (USER-DEFINED)\n\nWorld type: medieval fantasy tavern\n\nWorld behavior (user's description — treat as LAW):\n"""\n${WORLD}\n"""\n\nNever contradict this world setup. Obey its rules, physics, social norms, tone, and conventions exactly.`,
  });
  const profile = buildUserProfileDirective(
    extractUserProfile(history.filter((m) => m.role === 'user').map((m) => m.content)),
  );
  if (profile) msgs.push({ role: 'system', content: profile });
  msgs.push(...history);
  return msgs;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── build real history ──
const history: Array<{ role: string; content: string }> = [];
const step = async (userText: string) => {
  history.push({ role: 'user', content: userText });
  const msgs = baseMessages(history.slice(0, -1)); // exclude the new turn (app mirrors this)
  msgs.push({ role: 'user', content: wrapUserMessage(userText) });
  const out = await zai(msgs, 'build');
  history.push({ role: 'assistant', content: out });
  console.log(`[build] ${userText.slice(0, 40)} → ${norm(out).slice(0, 70)}`);
  await sleep(1200);
};

await step('I am the tavern keeper. I open the tavern door and start the evening shift.');
await step('next morning');
await step('A knight in rusty armor enters and asks for a room');

// ── variants ──
async function variant(tag: string, useNovelty: null | boolean) {
  const msgs = baseMessages(history);
  if (useNovelty !== null) {
    const novelty = buildNoveltyDirective(
      history as any,
      '[Continue the scene]',
      { isContinue: useNovelty === true },
    );
    if (novelty) msgs.push({ role: 'system', content: novelty });
  }
  msgs.push({ role: 'user', content: wrapUserMessage(CONTINUE_DIRECTIVE) });
  const out = await zai(msgs, tag);
  const nOut = norm(out);
  const echoed = history
    .filter((m) => m.role === 'assistant')
    .map((m, i) => ({ i, sig: norm(m.content).slice(0, 90) }))
    .find(({ sig }) => sig.length > 40 && nOut.slice(0, 120).includes(sig));
  console.log(`\n[${tag}] chars=${out.length} echo=${echoed ? `EARLIER-BEAT#${echoed.i} ✗✗` : 'none ✓'}`);
  console.log(`  open: ${nOut.slice(0, 110)}`);
  await sleep(1200);
}

await variant('A: novelty(isContinue=true)', true);
await variant('B: no novelty', null);
await variant('C: novelty(isContinue=false)', false);
