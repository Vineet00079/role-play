async function t(name, fn) {
  try { console.log(`[${name}] ${await fn()}`); }
  catch (e) { console.log(`[${name}] ERROR ${String(e.message).slice(0, 90)}`); }
}
await t('referrer-param', async () => {
  const res = await fetch('https://text.pollinations.ai/openai', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ model: 'openai-fast', messages: [{role:'user',content:'hi'}], max_tokens: 20, private: true, referrer: 'zai-roleplay' }) });
  return `status=${res.status} body=${(await res.text()).slice(0, 120)}`;
});
await t('seed-param', async () => {
  const res = await fetch('https://text.pollinations.ai/openai', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ model: 'openai-fast', messages: [{role:'user',content:'hi'}], max_tokens: 20, private: true, seed: Math.floor(Math.random()*1e6) }) });
  return `status=${res.status} body=${(await res.text()).slice(0, 120)}`;
});
