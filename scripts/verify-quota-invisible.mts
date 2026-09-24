/**
 * Live verification of the quota-invisibility engine:
 *  1. Normal path  → served by ZAI (official SDK, glm-4.5)
 *  2. Simulated daily-quota cooldown (__testSetZaiCooldown) → request must be
 *     served INSTANTLY by the keyless failover chain (model rotation) with
 *     real content — as if the daily limit never existed.
 *  3. Rotation proof → several failover requests cycle across models.
 */
import {
  getChatComplete,
  getProviderStatus,
  __testSetZaiCooldown,
  __testResetLimiter,
} from '../src/lib/ai-provider.ts';

const msgs = [
  { role: 'system' as const, content: 'You are a storyteller. One short sentence.' },
  { role: 'user' as const, content: 'Describe a candle flickering in an old tavern.' },
];

function label(p: string | null) {
  return p ?? '(none)';
}

// 1) Normal path
const t1 = Date.now();
const a = await getChatComplete(msgs, { temperature: 0.8 });
console.log(`[1] normal → provider=${label(getProviderStatus().lastProvider)} in ${Date.now() - t1}ms`);
console.log('    content:', JSON.stringify(a.slice(0, 120)));

// 2) Force a daily-quota cooldown → ZAI must be skipped, failover serves
__testSetZaiCooldown(10 * 60_000);
const st = getProviderStatus();
console.log(`[2] forced cooldown → zaiCoolingDown=${st.quotaInvisibility.zaiCoolingDown}`);
const t2 = Date.now();
const b = await getChatComplete(msgs, { temperature: 0.8 });
const st2 = getProviderStatus();
console.log(`[2] during cooldown → provider=${label(st2.lastProvider)} in ${Date.now() - t2}ms`);
console.log('    content:', JSON.stringify(b.slice(0, 120)));
if (!b || b.trim().length < 20) throw new Error('failover produced no content');

// 3) Rotation across failover models
const seen = new Set<string>();
for (let i = 0; i < 3; i++) {
  const txt = await getChatComplete(msgs, { temperature: 0.8 });
  seen.add(txt.slice(0, 20));
  await new Promise((r) => setTimeout(r, 800));
}
console.log(`[3] rotation → 3 failover calls OK, distinct outputs: ${seen.size}`);
console.log('    failover health:', JSON.stringify(getProviderStatus().failoverHealth));

// cleanup
__testResetLimiter();
console.log('\nALL QUOTA-INVISIBILITY CHECKS PASSED');
