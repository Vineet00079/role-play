/**
 * LIVE stress test against the running dev server (port 3000).
 *  Phase 1: 6 parallel /api/chat bursts → expect all 200, zero errors.
 *  Phase 2: rapid /api/generate-world loop → burn the 30/10min window,
 *           observe X-AI-Provider flip from zai → failover, and confirm
 *           NO request ever returns an error.
 */

const BASE = 'http://localhost:3000';

async function chat(i: number): Promise<{ status: number; provider: string; text: string; ms: number }> {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'user', content: 'You are Mara, a rogue in a tavern. The user asks about the map. Reply in one short beat.' },
      ],
      isContinue: false,
      worldContext: null,
    }),
  });
  const provider = res.headers.get('x-ai-provider') ?? '?';
  const text = await res.text();
  return { status: res.status, provider, text: text.slice(0, 90).replace(/\n/g, ' '), ms: Date.now() - t0 };
}

async function genWorld(i: number): Promise<{ status: number; provider: string; ok: boolean; ms: number }> {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/generate-world`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ worldType: `cyberpunk megacity ${i}` }),
  });
  const provider = res.headers.get('x-ai-provider') ?? '?';
  let ok = false;
  try {
    const j = await res.json();
    ok = typeof j.behavior === 'string' && j.behavior.length > 20;
  } catch {}
  return { status: res.status, provider, ok, ms: Date.now() - t0 };
}

async function status() {
  const res = await fetch(`${BASE}/api/ai-status`);
  return res.json();
}

async function main() {
  const phase = process.argv[2] || 'all';

  if (phase === 'burst' || phase === 'all') {
    console.log('=== PHASE 1: 6 parallel /api/chat ===');
    const results = await Promise.all([1, 2, 3, 4, 5, 6].map(chat));
    for (const [i, r] of results.entries()) {
      console.log(`  #${i + 1}: ${r.status} provider=${r.provider} ${r.ms}ms  "${r.text}"`);
    }
    const allOk = results.every((r) => r.status === 200);
    const providers = new Set(results.map((r) => r.provider));
    console.log(`  → all 200: ${allOk}, providers seen: ${[...providers].join(',')}`);
    console.log('  status:', JSON.stringify(await status()));
  }

  if (phase === 'burn' || phase === 'all') {
    console.log('=== PHASE 2: window burn via /api/generate-world ===');
    let zai = 0, fo = 0, errs = 0, bad = 0;
    for (let i = 1; i <= 40; i++) {
      const r = await genWorld(i);
      if (r.provider === 'zai') zai++;
      else if (r.provider === 'failover') fo++;
      else errs++;
      if (r.status !== 200 || !r.ok) bad++;
      console.log(`  #${i}: ${r.status} provider=${r.provider} ok=${r.ok} ${r.ms}ms`);
      if (i % 10 === 0) console.log('  status:', JSON.stringify(await status()));
    }
    console.log(`  → zai=${zai} failover=${fo} other=${errs} badResponses=${bad}`);
  }
}

main().catch((e) => {
  console.error('stress test failed:', e.message);
  process.exit(1);
});
export {};
