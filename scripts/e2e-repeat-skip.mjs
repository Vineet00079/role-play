/**
 * LIVE E2E — reproduce the reported bug scenario through the running app:
 *
 *   1. role-play intro (teacher, school)
 *   2. "next day in school"            → response A
 *   3. a few more role-play beats
 *   4. "next day in school" (again)    → response B
 *
 * EXPECTED (after fix): B is a DIFFERENT, forward-moving scene that builds
 * on the beats in between — not a recycled copy of A.
 */
const BASE = 'http://localhost:3000';

async function chat(messages, label) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      worldContext: {
        worldType: 'school',
        behaviorDescription:
          'A normal modern high school. Realistic daily life: classes, students, teachers, homework, friendships and drama. Characters react like real people.',
      },
    }),
  });
  const provider = res.headers.get('X-AI-Provider');
  const text = await res.text();
  console.log(`\n=== ${label} [${res.status} via ${provider}, ${((Date.now() - t0) / 1000).toFixed(1)}s, ${text.length} chars] ===`);
  console.log(text.slice(0, 700).replace(/\n+/g, '\n'));
  return text;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const convo = [];
function push(role, content) {
  convo.push({ role, content });
}

// 1 — intro
push('user', 'I am the biology teacher. I walk into my classroom and start the lesson.');
const r1 = await chat([...convo], 'TURN 1 — intro (teacher starts lesson)');
push('assistant', r1);

await sleep(1500);

// 2 — FIRST time-skip
push('user', 'next day in school');
const r2 = await chat([...convo], 'TURN 2 — "next day in school" (FIRST jump) → response A');
push('assistant', r2);

await sleep(1500);

// 3 — story moves on
push('user', 'I assign a surprise quiz to the class');
const r3 = await chat([...convo], 'TURN 3 — surprise quiz');
push('assistant', r3);

await sleep(1500);

push('user', 'One student argues about the quiz grade');
const r4 = await chat([...convo], 'TURN 4 — student argues');
push('assistant', r4);

await sleep(1500);

// 4 — REPEATED time-skip (the bug scenario)
push('user', 'afterwards, next day in school');
const r5 = await chat([...convo], 'TURN 5 — "afterwards, next day in school" (REPEAT jump) → response B');
push('assistant', r5);

// ── comparison ──
const a = r2.replace(/\s+/g, ' ').trim();
const b = r5.replace(/\s+/g, ' ').trim();
console.log('\n──────── VERDICT ────────');
console.log(`identical?           ${a === b ? 'YES (BAD)' : 'no (good)'}`);
const aOpen = a.slice(0, 80), bOpen = b.slice(0, 80);
console.log(`A opening: "${aOpen}"`);
console.log(`B opening: "${bOpen}"`);
const words = (s) => new Set(s.toLowerCase().split(/\W+/).filter((w) => w.length > 4));
const wa = words(a), wb = words(b);
const inter = [...wa].filter((w) => wb.has(w));
const jac = wa.size && wb.size ? inter.length / (wa.size + wb.size - inter.length) : 0;
console.log(`word-overlap (Jaccard, content words): ${jac.toFixed(2)}  (${inter.length} shared: ${inter.slice(0, 12).join(', ')})`);
const mentionsQuiz = /quiz/i.test(b);
const mentionsArgue = /argu|grade|angry|upset|confront/i.test(b);
console.log(`B references the quiz from between-jump beats? ${mentionsQuiz ? 'YES (continuity!)' : 'no'}`);
console.log(`B references the argument/consequence?        ${mentionsArgue ? 'YES (continuity!)' : 'no'}`);
