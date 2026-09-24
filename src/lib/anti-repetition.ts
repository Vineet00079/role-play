/**
 * Anti-Repetition Engine
 *
 * Fixes the reported bug: when the user repeats a scene-jump command like
 * "next day in school" (or "afterwards, next day in school"), the model
 * used to regenerate a near-identical "new school day" scene instead of
 * continuing the story from where it actually is.
 *
 * Root cause: the request contained (a) no sampling randomness/penalties
 * and (b) no signal telling the model that it had ALREADY written such a
 * scene and that the story had moved on. This module fixes (b) with a
 * deterministic, provider-agnostic directive built from the conversation
 * itself and injected as the LAST system message (small models weight
 * recent context most heavily).
 *
 * Layers:
 *   1. detectTimeSkip()      — recognize scene-jump commands.
 *   2. findEarlierTimeSkip() — detect that the SAME jump happened before
 *                              and locate the scene that followed it.
 *   3. buildNoveltyDirective() — compose the injected directive:
 *        · STORY STATE anchor (latest beat, verbatim excerpt)
 *        · BANNED OPENINGS (openings of recent assistant responses)
 *        · TIME-SKIP CONTINUITY rules (first jump)
 *        · REPEAT-JUMP hard rules (same jump seen before)
 */

export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

/* ──────────────── 1. Time-skip / scene-jump detection ──────────────── */

/** Strong signals — message is unambiguously a scene/time jump. */
const TIME_SKIP_STRONG_RE =
  /\b(?:next|following|coming)\s+(?:day|morning|afternoon|evening|night|week|month|year|period|class|lesson|semester|scene|chapter)\b|\btime\s*(?:skip|jump)s?\b|\btimeskip\b|\bthe\s+next\s+day\b|\bnext\s+day\b/i;

/** Weak transition words — only count when they dominate a short message. */
const TIME_SKIP_WEAK_RE =
  /^(?:\*[^*]*\*)?\s*(?:and\s+)?(?:afterwards?|after\s+that|later(?:\s+that\s+(?:day|night|morning))?|meanwhile|the\s+following\s+(?:day|morning)|next|then|time\s+passes|skip\s+to)\b/i;

export interface TimeSkipInfo {
  /** Matched text (trimmed, for logging/directive). */
  matched: string;
  /** 'strong' = explicit "next day…" style; 'weak' = short transition-only. */
  kind: 'strong' | 'weak';
}

export function detectTimeSkip(rawText: string): TimeSkipInfo | null {
  const text = (rawText || '').trim();
  if (!text) return null;

  const strong = text.match(TIME_SKIP_STRONG_RE);
  if (strong) {
    return { matched: strong[0].trim(), kind: 'strong' };
  }

  // Weak transitions count only when the message is essentially JUST the
  // transition (≤ 8 words) — e.g. "afterwards", "later that day, at school".
  const stripped = text.replace(/[*"]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = stripped.split(' ').filter(Boolean);
  if (words.length <= 8) {
    const weak = stripped.match(TIME_SKIP_WEAK_RE);
    if (weak) return { matched: weak[0].trim(), kind: 'weak' };
  }
  return null;
}

/* ──────────────── 2. Repeat-jump detection ──────────────── */

function normalizeForCompare(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[*"]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): Set<string> {
  return new Set(normalizeForCompare(text).split(' ').filter(Boolean));
}

/** Jaccard similarity over word tokens (0..1). */
function similarity(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

export interface EarlierTimeSkip {
  /** Index of the earlier user jump message in `history`. */
  index: number;
  /** The earlier jump message itself. */
  userMessage: string;
  /** The assistant scene that FOLLOWED that earlier jump (if any). */
  sceneAfter: string | null;
  /** Token similarity between the two jump commands. */
  similarity: number;
}

/**
 * Scan history for an earlier user message that was the same kind of
 * time-skip. "Same" = also a time-skip AND token-similar ≥ 0.45 to the
 * current one ("next day in school" vs "afterwards, next day in school"
 * scores ~0.6; unrelated commands score far below).
 */
export function findEarlierTimeSkip(
  history: HistoryTurn[],
  currentSkipText: string,
): EarlierTimeSkip | null {
  let best: EarlierTimeSkip | null = null;
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (m.role !== 'user') continue;
    if (!detectTimeSkip(m.content)) continue;
    const sim = similarity(m.content, currentSkipText);
    if (sim >= 0.45 && (!best || sim > best.similarity)) {
      const after = sceneFollowingSkip(history, i);
      best = {
        index: i,
        userMessage: m.content,
        sceneAfter: after,
        similarity: sim,
      };
    }
  }
  return best;
}

/**
 * The MOST RECENT earlier time-skip of any wording — used when the
 * current jump is not token-similar to a previous one (e.g. the user
 * said "next day in school" before, now says just "afterwards"). A
 * repeated jump with different words is still a repeated jump: the
 * model must not recycle the scene it wrote for the previous one.
 */
export function findAnyEarlierTimeSkip(
  history: HistoryTurn[],
): EarlierTimeSkip | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role !== 'user') continue;
    if (!detectTimeSkip(m.content)) continue;
    return {
      index: i,
      userMessage: m.content,
      sceneAfter: sceneFollowingSkip(history, i),
      similarity: 1, // not token-based — informational only
    };
  }
  return null;
}

/** First non-empty assistant response after a user jump (null if none). */
function sceneFollowingSkip(
  history: HistoryTurn[],
  skipIndex: number,
): string | null {
  for (let j = skipIndex + 1; j < history.length; j++) {
    if (history[j].role === 'assistant' && history[j].content.trim()) {
      return history[j].content;
    }
    if (history[j].role === 'user') break; // user jumped again
  }
  return null;
}

/* ──────────────── 3. Directive builder ──────────────── */

const EXCERPT_MAX = 260;
const OPENING_MAX = 130;

/** First sentence(s) of a beat, ≤ max chars, cut on a boundary. */
function excerpt(text: string, max = EXCERPT_MAX): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastStop = Math.max(
    cut.lastIndexOf('. '),
    cut.lastIndexOf('! '),
    cut.lastIndexOf('? '),
  );
  return (lastStop > 40 ? cut.slice(0, lastStop + 1) : cut).trim() + '…';
}

function openingOf(text: string): string {
  return excerpt(text, OPENING_MAX);
}

/** Final sentence(s) of a beat, ≤ max chars, cut on a boundary. */
function endingOf(text: string, max = 170): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const cut = clean.slice(-max);
  const firstStop = Math.min(
    ...['. ', '! ', '? ']
      .map((s) => cut.indexOf(s))
      .filter((i) => i !== -1),
  );
  return (firstStop !== -1 && firstStop < max - 20
    ? cut.slice(firstStop + 1)
    : cut
  ).trim();
}

const HISTORY_WINDOW = 16; // beats examined (user+assistant turns)

/**
 * Build the anti-repetition directive injected as the LAST system message
 * on every chat request. Returns null when there is nothing useful to add
 * (no assistant content yet).
 *
 * `opts.isContinue` = the user clicked "Continue" on the latest AI beat.
 * Continuations have their own repetition trap: the model tends to re-tread
 * the beat it is continuing (same events, same closing image), so the
 * directive bans BOTH its opening and its final material and demands a new
 * development that follows causally from where the beat ended.
 */
export function buildNoveltyDirective(
  history: HistoryTurn[],
  currentUserMessage: string,
  opts: { isContinue?: boolean } = {},
): string | null {
  const turns = history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content?.trim())
    .slice(-HISTORY_WINDOW);
  const assistantBeats = turns.filter((m) => m.role === 'assistant');
  if (assistantBeats.length === 0) return null;

  const sections: string[] = [];

  // A) STORY STATE — where the world actually is right now.
  const lastBeat = assistantBeats[assistantBeats.length - 1].content;
  sections.push(
    `# STORY STATE (authoritative — the story is HERE now)\nThe latest beat of the story:\n"""${excerpt(lastBeat)}"""\nEvery response must grow from THIS state: carry over the characters, names, relationships, moods, location, time of day, promises, conflicts and unresolved events it establishes or implies.`,
  );

  // B) BANNED OPENINGS — never start like an earlier response again.
  const openings = assistantBeats
    .slice(-3)
    .map((m) => openingOf(m.content))
    .filter(Boolean);
  if (openings.length > 0) {
    const list = openings.map((o, i) => `${i + 1}. ${o}`).join('\n');
    sections.push(
      `# NOVELTY LOCK — YOUR RECENT OPENINGS (FORBIDDEN to reuse or paraphrase)\n${list}\nOpen differently every time: start mid-action, on a sound/smell/touch detail, inside dialogue, or on an unexpected event. NEVER reuse a scene structure, gesture, or line you already used in this conversation. Advance something NEW each beat.`,
    );
  }

  // C) CONTINUATION handling — user clicked "Continue".
  if (opts.isContinue) {
    const last = assistantBeats[assistantBeats.length - 1].content;
    sections.push(
      `# CONTINUATION — CONTINUE MEANS FORWARD, NEVER AGAIN
You are continuing the beat above (the STORY STATE). This is the most repeated command in the story, so the result must never feel like a copy.
FORBIDDEN material: the continued beat's opening — "${openingOf(last)}" — and its final material — "${endingOf(last)}". Do NOT restate them, re-narrate them, paraphrase them, or pick up their exact wording. Never write the same gesture, glance, or line twice.
The continuation is a NEW beat that starts AFTER the last one ended. ADVANCE THE CURRENT SCENE with the EXISTING CAST — let an established character speak or act, land a consequence of something already set up, deepen a mood, surface a secret, shift the texture (weather, light, tension, time of day), or complicate an existing thread. The story must MOVE, but it moves with the people already on stage.
DO NOT introduce a new character unless the user explicitly summoned one or the scene's logic absolutely requires it. "Continue" is NOT a cue to spawn a new named NPC — most continuations should use ZERO new characters. If the scene feels stuck, deepen an EXISTING character rather than importing a stranger.
Vary the entry: if the last beat opened on description, open on dialogue or a sudden action; if it was loud, drop into a quiet detail — and vice versa.
End the new beat where the user's character must act, speak, or decide.`,
    );
  }

  // D) TIME-SKIP handling.
  const skip = detectTimeSkip(currentUserMessage);
  if (skip) {
    const earlier =
      findEarlierTimeSkip(turns, currentUserMessage) ??
      findAnyEarlierTimeSkip(turns);
    if (earlier) {
      const priorScene = earlier.sceneAfter
        ? `\nAn earlier time-skip you already wrote (after the command "${earlier.userMessage.trim()}") began:\n"""${excerpt(earlier.sceneAfter)}"""\nThat scene is FINISHED HISTORY — its events happened and shaped the world.`
        : `\nYou already answered a time-skip command ("${earlier.userMessage.trim()}") once before.`;
      sections.push(
        `# REPEATED SCENE JUMP — HARD RULES\nThe user commanded a time-skip ("${currentUserMessage.trim()}") and this story has ALREADY had one.${priorScene}\nDO NOT write a near-copy of that earlier skip scene. In particular: NO generic morning routine, NO re-introducing the same setting from scratch, NO resetting relationships or events.\nInstead build the NEW scene forward from the STORY STATE above: it is a LATER day now — what has CHANGED since? Apply the consequences of the most recent beats (conflicts, promises, mood shifts, plans made). Open somewhere/somehow different (different moment of the day, different place detail, mid-action, on dialogue). Advance with the EXISTING cast — do NOT spawn a new named NPC unless the user explicitly summons one or the scene's logic absolutely requires it. Land a new development built on what is already in play, and end where the user's character must act.`,
      );
    } else {
      sections.push(
        `# SCENE JUMP — TIME SKIP\nThe user jumped time ("${currentUserMessage.trim()}"). The new scene must CONTINUE the story, not reboot it: carry over ongoing threads, relationships and the consequences of the latest beats. Show the changed circumstances of the skip (time, place, mood, what moved on), then land a new development with the EXISTING cast (do NOT spawn a new named NPC unless the user explicitly summons one), and end where the user's character must act. Never fall back to a generic routine that ignores what just happened.`,
      );
    }
  }

  return sections.join('\n\n');
}

/* ──────────────── 4. Echo detection — verbatim replay of an earlier turn ────────────────
 *
 * The worst repetition failure mode: the model answers by REPLAYING an
 * earlier assistant message (near) word for word. Prompt rules reduce it;
 * this deterministic check catches whatever slips through, so the route
 * can cut the stream and regenerate (second-chance protocol).
 */

const ECHO_WINDOW = 160; // chars of the new response examined
/** Shared normalized prefix (chars) that proves a verbatim replay. */
const ECHO_MIN_PREFIX = 120;

export function normalizeEchoText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[*_"“”‘’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function commonPrefixLen(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/**
 * Is `bufferedText` (the start of a fresh response) a verbatim replay of
 * any earlier message? Returns the matching earlier message or null.
 * Two triggers, both conservative:
 *   1. ≥120-char word-for-word shared prefix (true verbatim replay);
 *   2. token overlap ≥0.85 across the examined window (heavy replay with
 *      small insertions/substitutions).
 * Legitimately similar openings (same room, new events) diverge within a
 * few words and match neither trigger.
 */
export function detectEcho(
  bufferedText: string,
  priorMessages: string[],
): string | null {
  const head = normalizeEchoText(bufferedText).slice(0, ECHO_WINDOW);
  if (head.length < 40) return null;
  const headTokens = new Set(head.split(' '));
  for (const prior of priorMessages) {
    const sig = normalizeEchoText(prior);
    if (sig.length < 40) continue;
    if (commonPrefixLen(head, sig) >= ECHO_MIN_PREFIX) return prior;
    // Heavy-replay fallback: near-total token overlap on the window
    if (head.length >= 100) {
      const sigHead = sig.slice(0, ECHO_WINDOW);
      const sigTokens = new Set(sigHead.split(' '));
      let inter = 0;
      for (const t of headTokens) if (sigTokens.has(t)) inter++;
      const union = new Set([...headTokens, ...sigTokens]).size;
      if (union > 0 && inter / union >= 0.85) return prior;
    }
  }
  return null;
}
