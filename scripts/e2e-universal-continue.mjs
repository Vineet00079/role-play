/**
 * LIVE E2E #2 — prove the fixes are UNIVERSAL (not school-specific) and
 * that the Continue feature no longer regenerates near-identical beats.
 *
 * Part A: medieval tavern world — repeat time-skip ("next morning" twice)
 * Part B: click Continue twice — both continuations must be new beats
 */
const BASE = 'http://localhost:3000';

async function chat(messages, label, isContinue = false) {
  const t0 = Date.now();
  // Mirror the real client (use-stream-chat.ts): a continue request appends
  // a synthetic user message; the server swaps in the full directive.
  const wire = isContinue
    ? [...messages, { role: 'user', content: '[Continue the scene]' }]
    : messages;
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: wire,
      isContinue,
      worldContext: {
        worldType: 'medieval fantasy tavern',
        behaviorDescription:
          'A busy medieval fantasy tavern called The Gilded Boar. Magic exists but is rare and expensive. Merchants, knights, rogues and minstrels drink here. Prices are in copper and silver coins. The tavern keeper knows every rumor in town.',
      },
    }),
  });
  const provider = res.headers.get('X-AI-Provider');
  const text = await res.text();
  console.log(`\n=== ${label} [${res.status} via ${provider}, ${((Date.now() - t0) / 1000).toFixed(1)}s, ${text.length} chars] ===`);
  console.log(text.slice(0, 550).replace(/\n+/g, '\n'));
  return text;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const words = (s) =>
  new Set(s.toLowerCase().replace(/\W+/g, ' ').split(' ').filter((w) => w.length > 4));
function overlap(a, b) {
  const wa = words(a), wb = words(b);
  const inter = [...wa].filter((w) => wb.has(w));
  return wa.size && wb.size ? inter.length / (wa.size + wb.size - inter.length) : 0;
}

const convo = [];
const push = (role, content) => convo.push({ role, content });

console.log('╔══ PART A — non-school world, repeat time-skip ══╗');

push('user', 'I am the tavern keeper. I open the tavern door and start the evening shift.');
push('assistant', await chat([...convo], 'T1 — tavern intro'));
await sleep(1200);

push('user', 'next morning');
const A1 = await chat([...convo], 'T2 — "next morning" (FIRST skip) → A1');
push('assistant', A1);
await sleep(1200);

push('user', 'A knight in rusty armor enters and asks for a room');
push('assistant', await chat([...convo], 'T3 — knight arrives'));
await sleep(1200);

push('user', 'the next morning');
const A2 = await chat([...convo], 'T4 — "the next morning" (REPEAT skip) → A2');
push('assistant', A2);

console.log('\n── Part A verdict (A1 vs A2) ──');
const ovA = overlap(A1, A2);
console.log(`word-overlap: ${ovA.toFixed(2)}  ${ovA < 0.35 ? '✓ DIFFERENT scenes' : '✗ TOO SIMILAR'}`);
console.log(`A1 mentions knight? ${/knight|armor/i.test(A2) ? '(checking A2)' : ''}`);
console.log(`A2 carries knight forward? ${/knight|armor/i.test(A2) ? 'YES ✓ (continuity)' : 'no'}`);

console.log('\n╔══ PART B — Continue ×2 ══╗');
const contConvo = [...convo];
await sleep(1200);

const C1 = await chat([...contConvo], 'T5 — CONTINUE #1 → C1', true);
contConvo.push({ role: 'assistant', content: C1 });
await sleep(1200);

const C2 = await chat([...contConvo], 'T6 — CONTINUE #2 → C2', true);

console.log('\n── Part B verdict ──');
const ovC1C2 = overlap(C1, C2);
const ovA2C1 = overlap(A2, C1);
console.log(`C1 vs C2 overlap: ${ovC1C2.toFixed(2)}  ${ovC1C2 < 0.35 ? '✓ Continue #2 is a NEW beat' : '✗ REPEATED'}`);
console.log(`A2 vs C1 overlap: ${ovA2C1.toFixed(2)}  (continuation should advance, not re-tread)`);
const c1Open = C1.replace(/\s+/g, ' ').slice(0, 70);
const c2Open = C2.replace(/\s+/g, ' ').slice(0, 70);
console.log(`C1 opens: "${c1Open}"`);
console.log(`C2 opens: "${c2Open}"`);
console.log(`openings differ: ${c1Open.slice(0, 30) !== c2Open.slice(0, 30) ? 'YES ✓' : 'NO ✗'}`);
