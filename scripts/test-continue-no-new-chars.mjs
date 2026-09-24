#!/usr/bin/env node
/**
 * Smarter verification: Continue should NOT spawn new named characters.
 * Name extractor: only counts Capitalized words that appear in NAME CONTEXTS
 * (after "Mr/Mrs/Ms/Dr", inside dialogue attribution like "X says/said/smiles",
 * or as possessive "X's"). Filters out sentence-start false positives.
 */

const URL = "http://127.0.0.1:3000/api/chat";

function extractNames(text) {
  const cleaned = text.replace(/[*"_`]/g, " ");
  const names = new Set();

  // Pattern 1: "Name," said/says/smiles/etc. (dialogue attribution)
  const attrRe = /\b([A-Z][a-z]{2,15})\b\s*(?:says|said|asks|asked|replies|replied|whispers|whispered|smiles|smiled|laughs|laughs|frowns|frowned|nods|nodded|shrugs|shrugged|calls|called|continues|continued|adds|added)/g;
  let m;
  while ((m = attrRe.exec(cleaned)) !== null) names.add(m[1]);

  // Pattern 2: "Name's" (possessive)
  const possRe = /\b([A-Z][a-z]{2,15})'s\b/g;
  while ((m = possRe.exec(cleaned)) !== null) names.add(m[1]);

  // Pattern 3: Title + Name (Mr/Mrs/Ms/Dr/Officer + Name)
  const titleRe = /\b(?:Mr|Mrs|Ms|Dr|Officer|Nurse|Professor|Sir|Madam)\.?\s+([A-Z][a-z]{2,15})\b/g;
  while ((m = titleRe.exec(cleaned)) !== null) names.add(m[1]);

  // Pattern 4: "Name," at start of dialogue OR explicit naming like "the barkeep, Name,"
  const commaRe = /,\s*([A-Z][a-z]{2,15}),/g;
  while ((m = commaRe.exec(cleaned)) !== null) {
    // Filter common false positives
    if (!["Morning", "Evening", "Night", "Day"].includes(m[1])) names.add(m[1]);
  }

  // Pattern 5: dialogue tag "<Name>," before a quote
  const tagRe = /\b([A-Z][a-z]{2,15}),"\s*\*/g;
  while ((m = tagRe.exec(cleaned)) !== null) names.add(m[1]);

  // Pattern 6: *Name <verb>* narration opener
  const narrRe = /\*\s*([A-Z][a-z]{2,15})\s+(?:leans|turns|looks|walks|steps|sets|folds|picks|slides|glances|wipes|pours|nods|smiles|frowns|raises|drops|sighs|stands|sits)/g;
  while ((m = narrRe.exec(cleaned)) !== null) names.add(m[1]);

  return [...names];
}

async function chat(messages, isContinue = false, worldContext = null) {
  const body = { messages, isContinue };
  if (worldContext) body.worldContext = worldContext;
  const res = await fetch(URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

async function main() {
  const worldContext = {
    worldType: "modern real Earth",
    behaviorDescription:
      "Modern-day corner bar in a quiet town. Realistic physics, normal social norms. The bar is dim, slow, and intimate — only the barkeep and a single customer (the user) are present.",
  };

  const history = [];
  const opening =
    "I walk into the quiet bar and take a seat at the counter. The barkeep, Marcus, is wiping down a glass. I nod to him.";
  history.push({ role: "user", content: opening });

  console.log("=== BEAT 0 (user opening) ===");
  console.log(opening);

  const beat0 = await chat(history, false, worldContext);
  console.log("\n=== BEAT 0 (AI response) ===");
  console.log(beat0);
  const beat0Names = extractNames(beat0);
  console.log("\nNames found in beat 0:", beat0Names);
  history.push({ role: "assistant", content: beat0 });

  const baseline = new Set(beat0Names);
  console.log("\n--- Baseline cast (after beat 0):", [...baseline].join(", "), "---\n");

  let totalContinues = 0;
  let cleanContinues = 0;

  for (let i = 1; i <= 3; i++) {
    console.log(`=== CONTINUE #${i} ===`);
    const beat = await chat(history, true, worldContext);
    console.log(beat);
    const names = extractNames(beat);
    const newNames = names.filter((n) => !baseline.has(n));
    console.log(`\nNames found:`, names);
    console.log(`NEW names (not in baseline):`, newNames.length ? newNames : "(none)");
    totalContinues++;
    if (newNames.length === 0) {
      console.log(`  >>> PASS: continue #${i} used only the existing cast.`);
      cleanContinues++;
    } else {
      console.log(`  >>> NOTE: continue #${i} introduced: ${newNames.join(", ")}`);
      // add them so subsequent continues can reuse
      newNames.forEach((n) => baseline.add(n));
    }
    history.push({ role: "assistant", content: beat });
    console.log();
    await new Promise((r) => setTimeout(r, 800));
  }

  console.log("=== SUMMARY ===");
  console.log(`Clean continues (no new chars): ${cleanContinues}/${totalContinues}`);
  if (cleanContinues >= 2) {
    console.log("VERDICT: PASS — Continue behavior respects existing cast.");
  } else {
    console.log("VERDICT: FAIL — Continue still spawning new characters too often.");
  }
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
