// Check what models/endpoints still work keylessly
async function t(name, fn) {
  try { const r = await fn(); console.log(`[${name}] ${r}`); }
  catch (e) { console.log(`[${name}] ERROR ${String(e.message).slice(0, 100)}`); }
}
await t('models-list', async () => {
  const res = await fetch('https://text.pollinations.ai/models');
  const txt = await res.text();
  return `status=${res.status} body=${txt.slice(0, 300).replace(/\n/g, ' ')}`;
});
await t('seed-GET', async () => {
  const res = await fetch('https://text.pollinations.ai/' + encodeURIComponent('Say hi in 5 words') + '?model=openai-fast&seed=42');
  return `status=${res.status} body=${(await res.text()).slice(0, 150)}`;
});
await t('openai-large', async () => {
  const res = await fetch('https://text.pollinations.ai/openai', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ model: 'openai-large', messages: [{role:'user',content:'hi'}], max_tokens: 20, private: true }) });
  return `status=${res.status} body=${(await res.text()).slice(0, 150)}`;
});
await t('mistral', async () => {
  const res = await fetch('https://text.pollinations.ai/openai', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ model: 'mistral', messages: [{role:'user',content:'hi'}], max_tokens: 20, private: true }) });
  return `status=${res.status} body=${(await res.text()).slice(0, 150)}`;
});
