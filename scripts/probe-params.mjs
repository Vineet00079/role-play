// Probe ZAI endpoint: which creative params does it accept?
import { readFileSync } from 'fs';
const cfg = JSON.parse(readFileSync('/etc/.z-ai-config', 'utf8'));
const url = cfg.baseUrl.replace(/\/$/, '') + '/chat/completions';
const headers = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${cfg.apiKey}`,
  'X-Z-AI-From': 'Z',
  'X-Chat-Id': `probe-${Date.now()}`,
};
if (cfg.userId) headers['X-User-Id'] = cfg.userId;
if (cfg.token) headers['X-Token'] = cfg.token;

async function probe(name, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const rl = { qps: res.headers.get('x-ratelimit-limit-qps'), rem10: res.headers.get('x-ratelimit-remaining-10min') };
    const txt = await res.text();
    let content = '';
    try { content = JSON.parse(txt)?.choices?.[0]?.message?.content ?? txt.slice(0, 120); } catch { content = txt.slice(0, 120); }
    console.log(`[${name}] status=${res.status} qps=${rl.qps} rem10=${rl.rem10}`);
    console.log(`  content: ${String(content).replace(/\n/g, ' ').slice(0, 110)}`);
    return res.status;
  } catch (e) { console.log(`[${name}] ERROR ${e.message}`); return 0; }
}

const base = {
  messages: [
    { role: 'system', content: 'You are a creative story engine. Output one varied sentence.' },
    { role: 'user', content: 'Write ONE opening sentence for a school-day scene. Make it unusual.' },
  ],
  stream: false,
  thinking: { type: 'disabled' },
  max_tokens: 80,
};

// 1: temperature 1.0 (known used by retry path)
await probe('temp1.0', { ...base, temperature: 1.0 });
// 2: temperature 1.0 + penalties
await probe('temp+penalties', { ...base, temperature: 1.0, presence_penalty: 0.4, frequency_penalty: 0.5 });
// 3: temperature 1.3 (probe upper range)
await probe('temp1.3', { ...base, temperature: 1.3 });
// 4: top_p variation
await probe('temp1.0+topp0.95', { ...base, temperature: 1.0, top_p: 0.95 });
