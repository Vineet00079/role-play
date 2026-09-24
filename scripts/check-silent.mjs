// Reproduce the "world falls silent" (200 + empty body) through the app
const BASE = 'http://localhost:3000';
async function chat(messages, label, isContinue = false) {
  const t0 = Date.now();
  const wire = isContinue ? [...messages, { role: 'user', content: '[Continue the scene]' }] : messages;
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: wire,
      isContinue,
      worldContext: { worldType: 'school', behaviorDescription: 'A normal modern high school.' },
    }),
  });
  const text = await res.text();
  console.log(`[${label}] status=${res.status} provider=${res.headers.get('X-AI-Provider')} bytes=${text.length} ${((Date.now()-t0)/1000).toFixed(1)}s`);
  if (text.length === 0) console.log('  ✗✗ EMPTY BODY — "world falls silent" reproduced!');
  else console.log(`  open: ${text.replace(/\s+/g,' ').slice(0, 90)}`);
  return text;
}
const convo = [
  { role: 'user', content: 'I am the biology teacher. I walk into my classroom and start the lesson.' },
];
let t = await chat([...convo], 'normal chat');
convo.push({ role: 'user', content: 'next day in school' }, { role: 'assistant', content: t });
await chat([...convo], 'continue-style');
