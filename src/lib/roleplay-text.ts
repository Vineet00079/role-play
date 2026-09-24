/**
 * Role-play text normalization.
 *
 * Two layers:
 *  1. `normalizeInline(chunk)` — streaming-safe, per-chunk, no lookahead.
 *     Applied server-side to every streamed delta so the display parser
 *     always sees clean straight quotes and no markdown debris.
 *  2. `normalizeFinal(text)` — applied once when a message finishes streaming
 *     (client-side) so the STORED text (and thus the API history) is clean:
 *     single-quote dialogue wrappers converted to double quotes, markdown
 *     artifacts stripped, delimiters balanced per line.
 *
 * User contract: the ONLY formatting symbols in AI output are * (narration)
 * and " (dialogue). Everything else is removed or converted.
 */

/** Character-level, streaming-safe cleanup. No lookahead required. */
export function normalizeInline(chunk: string): string {
  if (!chunk) return chunk;
  return chunk
    // Smart/curly double quotes → straight
    .replace(/[\u201C\u201D\u201E\u201F\u275D\u275E\u301D\u301E]/g, '"')
    // Smart/curly single quotes → straight apostrophe
    .replace(/[\u2018\u2019\u201A\u201B\u275B\u275C]/g, "'")
    // Strip backticks (code leakage)
    .replace(/`+/g, '')
    // Strip tildes (strikethrough leakage)
    .replace(/~+/g, '')
    // Unicode hyphen variants → plain hyphen (keep en/em dashes)
    .replace(/[\u2010\u2011\u2012\uFE58\uFE63\uFF0D]/g, '-')
    // Non-breaking space → normal space
    .replace(/\u00A0/g, ' ')
    // Zero-width characters
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '');
}

/** Elision words that start with an apostrophe — never dialogue openers. */
const ELISIONS = /^(em|tis|twas|til|cause|round|bout|fore|neath)\b/i;

/**
 * Convert single-quote dialogue wrappers to double quotes.
 * Boundary-aware: only converts 'X' where the opening ' is preceded by a
 * boundary (start, whitespace, `*`, `(`, dash) and followed by a non-space,
 * and the closing ' is followed by a boundary (end, whitespace, punctuation)
 * — so apostrophes inside words (don't, I'm, boys') are never touched.
 */
export function convertSingleQuoteDialogue(text: string): string {
  let out = '';
  let i = 0;
  const len = text.length;

  const isBoundaryBefore = (idx: number): boolean => {
    if (idx === 0) return true;
    const prev = text[idx - 1];
    return /[\s(*\u2014\u2013([,.:;!?]/.test(prev);
  };
  const isBoundaryAfter = (idx: number): boolean => {
    const next = idx + 1 < len ? text[idx + 1] : '';
    if (!next) return true;
    return /[\s,.:;!?)\]}*\u2014\u2013]/.test(next);
  };

  while (i < len) {
    const ch = text[i];
    if (
      ch === "'" &&
      isBoundaryBefore(i) &&
      i + 1 < len &&
      !/\s/.test(text[i + 1]) &&
      !ELISIONS.test(text.slice(i + 1))
    ) {
      // Looks like a dialogue opener — find the closer.
      let j = i + 1;
      let closer = -1;
      while (j < len) {
        if (text[j] === "'" && isBoundaryAfter(j)) {
          closer = j;
          break;
        }
        j++;
      }
      if (closer > i) {
        out += '"' + text.slice(i + 1, closer) + '"';
        i = closer + 1;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Pull quoted dialogue OUT of asterisk spans. The model sometimes wraps a
 * whole beat in asterisks including the speech inside:
 *   *"Get out." she said angrily.*
 * This rewrites it to the correct two-channel form:
 *   "Get out." *she said angrily.*
 * so the dialogue highlights properly. Handles multiple quoted segments
 * inside one span.
 */
export function extractDialogueFromNarration(text: string): string {
  return text.replace(/\*([^*\n]+)\*/g, (full, inner: string) => {
    if (!inner.includes('"')) return full;

    // Split the span content into alternating non-quote / quote segments
    const segments: Array<{ q: boolean; text: string }> = [];
    let i = 0;
    const len = inner.length;
    let buf = '';
    while (i < len) {
      if (inner[i] === '"') {
        if (buf) {
          segments.push({ q: false, text: buf });
          buf = '';
        }
        // take the quoted run (with quotes)
        let j = i + 1;
        while (j < len && inner[j] !== '"') j++;
        if (j < len) {
          segments.push({ q: true, text: inner.slice(i, j + 1) });
          i = j + 1;
        } else {
          // unclosed quote — take rest as quoted
          segments.push({ q: true, text: inner.slice(i) });
          i = len;
        }
      } else {
        buf += inner[i];
        i++;
      }
    }
    if (buf) segments.push({ q: false, text: buf });

    // Reassemble: non-quote parts stay in asterisks, quote parts come out
    let out = '';
    for (const seg of segments) {
      if (seg.q) {
        const lead = out.endsWith(' ') ? '' : out ? ' ' : '';
        out += lead + seg.text;
      } else {
        const t = seg.text.trim();
        if (!t) continue;
        const lead = out ? ' ' : '';
        out += lead + '*' + t + '*';
      }
    }
    return out.trim() ? out : full;
  });
}

/**
 * NO OUTER QUOTES — if the ENTIRE response came wrapped in a single pair of
 * double quotes ("...the whole reply..."), strip that wrapper. Real multi-
 * speaker dialogue has 4+ quotes, so it is never touched; single-line
 * dialogue-only replies get unwrapped so the AI never hands the user a
 * quote-wrapped blob.
 */
function stripOuterQuoteWrap(text: string): string {
  const t = text.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    const count = (t.match(/"/g) || []).length;
    if (count === 2) return t.slice(1, -1).trim();
  }
  return text;
}

/**
 * Full normalization for a finished message.
 * Order matters: char cleanup → separators → markdown → bullets →
 * dialogue extraction → single-quote conversion → outer-quote unwrap →
 * per-line delimiter balancing → whitespace.
 */
export function normalizeFinal(raw: string): string {
  if (!raw) return raw;
  let text = normalizeInline(raw);

  // Horizontal separator lines (---, ***, ___)
  text = text.replace(/^[\s]*[-*_=~]{3,}[\s]*$/gm, '');

  // Markdown bold/italic asterisk runs: **x** ***x** → x
  text = text.replace(/\*{2,}/g, '');

  // Markdown headings
  text = text.replace(/^\s*#{1,6}\s+/gm, '');

  // Markdown bullets at line start (- item, * item, • item)
  text = text.replace(/^\s*[•\u2022\u2023\u25AA\u25CF]\s+/g, '');
  text = text.replace(/^(\s*)[-*]\s+/gm, '$1');

  // Underscore emphasis: _word_ / __word__ → word
  text = text.replace(/_{1,3}([^_\n]{1,200})_{1,3}/g, '$1');
  // Stray underscores used as spacing
  text = text.replace(/_{2,}/g, '');

  // Pull quoted dialogue out of asterisk spans (structure fix)
  text = extractDialogueFromNarration(text);

  // Single-quote dialogue wrappers → double quotes
  text = convertSingleQuoteDialogue(text);

  // NO OUTER QUOTES: never deliver a reply wrapped in quotation marks
  text = stripOuterQuoteWrap(text);

  // Per-line delimiter balancing
  text = text
    .split('\n')
    .map((line) => {
      // Balance double quotes (odd count → close at end of line)
      const dq = (line.match(/"/g) || []).length;
      if (dq % 2 === 1) line = line + '"';
      // Balance asterisks (odd count → close at end of line)
      const ast = (line.match(/\*/g) || []).length;
      if (ast % 2 === 1) line = line + '*';
      return line;
    })
    .join('\n');

  // Collapse 3+ blank lines to one blank line, trim ends
  text = text.replace(/\n{3,}/g, '\n\n').trim();

  return text;
}
