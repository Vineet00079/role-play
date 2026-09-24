'use client';

import { useMemo } from 'react';

/**
 * Role-play content parser v2.
 *
 * Fixes over v1:
 *  - PER-LINE parsing: every line is parsed independently, so an unclosed
 *    quote or asterisk can never leak highlighting across the rest of the
 *    message (the "narration got highlighted as dialogue" bug, and the
 *    "dialogue not highlighted after Continue" bug).
 *  - Dialogue is ONLY double quotes. Single-quote wrappers are converted to
 *    double quotes upstream (normalizer) and forbidden in the system prompt.
 *    Legacy stored messages that still contain '...' wrappers get tolerant
 *    parsing here so they keep highlighting.
 *  - `**markdown bold**` leakage is skipped (renders as plain narration).
 *  - Smart quotes are normalized before parsing.
 *
 * Token types:
 *  - narration: wrapped in *asterisks* — italic, muted
 *  - dialogue:  wrapped in "double quotes" — bold, highlighted
 *  - plain:     unformatted text — rendered like narration
 */
type Token =
  | { type: 'narration'; text: string }
  | { type: 'dialogue'; text: string; quote: '"' | "'" }
  | { type: 'plain'; text: string };

/** Elision words starting with an apostrophe — never dialogue openers. */
const ELISIONS = /^(em|tis|twas|til|cause|round|bout|fore|neath)\b/i;

function normaliseQuotes(input: string): string {
  return input
    .replace(/[\u201C\u201D\u201E\u201F\u275D\u275E\u301D\u301E]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u275B\u275C]/g, "'");
}

/** Parse a single line into tokens. Delimiters never cross line boundaries. */
function parseLine(text: string, tokens: Token[]): void {
  const len = text.length;
  let i = 0;
  let plainStart = 0;

  const flushPlain = (upto: number) => {
    if (upto > plainStart) {
      const plain = text.slice(plainStart, upto);
      if (plain) tokens.push({ type: 'plain', text: plain });
    }
  };

  // Legacy single-quote helpers (boundary-aware, contraction-safe)
  const isSqOpener = (idx: number): boolean => {
    if (text[idx] !== "'") return false;
    const next = text[idx + 1];
    if (!next || /\s/.test(next)) return false;
    if (ELISIONS.test(text.slice(idx + 1))) return false;
    if (idx === 0) return true;
    const prev = text[idx - 1];
    return /[\s(*\u2014\u2013(,.:;!?]/.test(prev);
  };
  const isSqCloser = (idx: number): boolean => {
    const next = idx + 1 < len ? text[idx + 1] : '';
    if (!next) return true;
    return /[\s,.:;!?)\]}*\u2014\u2013]/.test(next);
  };

  while (i < len) {
    const ch = text[i];

    // ── Narration opener: * (skip ** markdown runs) ──
    if (ch === '*') {
      if (i + 1 < len && text[i + 1] === '*') {
        // Markdown bold run (**x**) — skip the asterisks entirely
        flushPlain(i);
        i += 2;
        plainStart = i;
        continue;
      }
      flushPlain(i);
      let j = i + 1;
      while (j < len && text[j] !== '*') j++;
      if (j < len) {
        tokens.push({ type: 'narration', text: text.slice(i + 1, j) });
        i = j + 1;
      } else {
        // Unclosed narration — optimistic (streaming or model error)
        tokens.push({ type: 'narration', text: text.slice(i + 1) });
        i = len;
      }
      plainStart = i;
      continue;
    }

    // ── Dialogue opener: " ──
    if (ch === '"') {
      flushPlain(i);
      let j = i + 1;
      while (j < len && text[j] !== '"') j++;
      if (j < len) {
        tokens.push({ type: 'dialogue', text: text.slice(i + 1, j), quote: '"' });
        i = j + 1;
      } else {
        // Unclosed dialogue — optimistic, bounded to THIS line
        tokens.push({ type: 'dialogue', text: text.slice(i + 1), quote: '"' });
        i = len;
      }
      plainStart = i;
      continue;
    }

    // ── Legacy single-quote dialogue tolerance ──
    if (ch === "'" && isSqOpener(i)) {
      flushPlain(i);
      let j = i + 1;
      let closer = -1;
      while (j < len) {
        if (text[j] === "'" && isSqCloser(j)) {
          closer = j;
          break;
        }
        j++;
      }
      if (closer > i) {
        tokens.push({
          type: 'dialogue',
          text: text.slice(i + 1, closer),
          quote: "'",
        });
        i = closer + 1;
      } else {
        tokens.push({ type: 'dialogue', text: text.slice(i + 1), quote: "'" });
        i = len;
      }
      plainStart = i;
      continue;
    }

    i++;
  }

  flushPlain(len);
}

/** Parse full content: line by line, joined with newline plain tokens. */
function parseContent(raw: string): Token[] {
  if (!raw) return [];
  const text = normaliseQuotes(raw);
  const lines = text.split(/\r?\n/);
  const tokens: Token[] = [];

  lines.forEach((line, idx) => {
    if (idx > 0) tokens.push({ type: 'plain', text: '\n' });
    parseLine(line, tokens);
  });

  // Merge adjacent plain tokens
  const merged: Token[] = [];
  for (const t of tokens) {
    const last = merged[merged.length - 1];
    if (last && last.type === 'plain' && t.type === 'plain') {
      last.text += t.text;
    } else {
      merged.push(t);
    }
  }

  return merged;
}

interface MessageContentProps {
  content: string;
  role: 'user' | 'assistant';
  streaming?: boolean;
}

export function MessageContent({
  content,
  role,
  streaming,
}: MessageContentProps) {
  const tokens = useMemo(() => parseContent(content), [content]);

  if (role === 'user') {
    return (
      <div className="rp-content rp-content-user">
        {tokens.length === 0 ? (
          <span className="whitespace-pre-wrap">{content}</span>
        ) : (
          tokens.map((t, i) => <TokenSpan key={i} token={t} compact />)
        )}
        {streaming && <Caret />}
      </div>
    );
  }

  // Assistant (role-play) content
  return (
    <div className="rp-content rp-content-assistant">
      {tokens.length === 0 && !streaming ? (
        <span className="text-muted-foreground/60 italic text-sm">
          *The world is silent.*
        </span>
      ) : tokens.length === 0 && streaming ? (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground/80">
          <span className="italic text-sm">Weaving the scene</span>
          <TypingDots />
        </span>
      ) : (
        tokens.map((t, i) => <TokenSpan key={i} token={t} />)
      )}
      {streaming && tokens.length > 0 && <Caret />}
    </div>
  );
}

function TokenSpan({
  token,
  compact = false,
}: {
  token: Token;
  compact?: boolean;
}) {
  if (token.type === 'narration') {
    return (
      <em
        className={
          compact
            ? 'italic text-foreground/60'
            : 'italic text-muted-foreground/90 rp-narration'
        }
      >
        {token.text}
      </em>
    );
  }
  if (token.type === 'dialogue') {
    // Re-emit the quote character so the span is visually self-contained.
    const q = token.quote;
    return (
      <strong
        className={
          compact
            ? 'font-semibold text-foreground'
            : 'font-semibold rp-dialogue'
        }
      >
        {q}
        {token.text}
        {q}
      </strong>
    );
  }
  // Plain text — render as narration by default
  return (
    <span
      className={
        compact
          ? 'italic text-foreground/60'
          : 'italic text-muted-foreground/90 rp-narration'
      }
    >
      {token.text}
    </span>
  );
}

function Caret() {
  return (
    <span
      className="inline-block w-[2px] h-[1.05em] bg-foreground/70 align-middle ml-0.5 rp-caret"
      aria-hidden
    />
  );
}

function TypingDots() {
  return (
    <span className="inline-flex gap-1" aria-label="typing">
      <span className="w-1 h-1 rounded-full bg-current rp-dot-1" />
      <span className="w-1 h-1 rounded-full bg-current rp-dot-2" />
      <span className="w-1 h-1 rounded-full bg-current rp-dot-3" />
    </span>
  );
}
