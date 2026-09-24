const url = 'https://text.pollinations.ai/openai';
async function probe(name, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const txt = await res.text();
    let content = '';
    try { content = JSON.parse(txt)?.choices?.[0]?.message?.content ?? txt.slice(0, 120); } catch { content = txt.slice(0, 120); }
    console.log(`[${name}] status=${res.status}`);
    console.log(`  content: ${String(content).replace(/\n/g, ' ').slice(0, 110)}`);
  } catch (e) { console.log(`[${name}] ERROR ${e.message}`); }
}
const base = {
  model: 'openai-fast',
  messages: [
    { role: 'system', content: 'You are a creative story engine. Output one varied sentence.' },
    { role: 'user', content: 'Write ONE opening sentence for a school-day scene. Make it unusual.' },
  ],
  stream: false,
  private: true,
  max_tokens: 80,
};
await probe('plain', { ...base });
await probe('temp1.15+penalties', { ...base, temperature: 1.15, presence_penalty: 0.4, frequency_penalty: 0.5 });
