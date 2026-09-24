/**
 * AI provider — OFFICIAL z-ai-web-dev-sdk ONLY (GLM-4.5), UNLIMITED.
 *
 * USER CONTRACT (this rewrite)
 * ----------------------------
 *   • SDK ONLY — the keyless Pollinations failover has been REMOVED
 *     entirely. Every token comes from the official Z AI SDK.
 *   • NO QUOTA — daily limits, quotas and query caps are treated as
 *     things that DO NOT EXIST. No code path counts usage, no code path
 *     refuses a request, and no limit-flavored upstream response is ever
 *     surfaced to the user: 429s / quota-flavored errors / 5xx / network
 *     hiccups are absorbed by a PATIENT RETRY loop (adaptive exponential
 *     backoff, no attempt ceiling) that keeps trying while the user
 *     waits. The user just sees the story continue — or, during a long
 *     upstream window at most, an in-world pause line that never
 *     mentions limits.
 *   • UNLIMITED OUTPUT — `max_tokens` is NEVER sent. The model writes as
 *     long as it wants; there is no output cap anywhere in this app.
 *   • NO SELF-IMPOSED LIMITS — no queue, no QPS pacing, no rolling
 *     windows, no cooldowns, no concurrency caps. Every request
 *     dispatches IMMEDIATELY.
 *   • TEMPERATURE is owned by the routes (chat uses 0.8).
 *   • Model: GLM-4.5 (env-overridable). If the endpoint ever rejects the
 *     model name (400), one automatic retry on the SDK default model
 *     covers the "glm-4.5 OR glm-4" contract.
 *
 * Reliability layers that remain (they remove errors, they don't add caps)
 * -----------------------------------------------------------------------
 *   1. PATIENT RETRY   limit-flavored failures (429, quota text, 5xx,
 *                      network, timeout) retry with adaptive backoff and
 *                      NO attempt ceiling — a limit can never surface.
 *                      A per-turn WAIT BUDGET (~2.5 min; 20s fast-feedback
 *                      mode right after a busy stretch) merely stops the
 *                      user from staring at a silent spinner for many
 *                      minutes during a sustained upstream window; its
 *                      exit is the in-world pause floor, and the next
 *                      attempt starts completely fresh.
 *   2. GUARDS          peekAndRebody (error-text-in-200 detection before
 *                      any byte is forwarded), guardStream (pre-byte
 *                      transparent re-dispatch), provider-error text can
 *                      never leak into the story.
 *   3. SILENCE FLOOR   routes keep an in-world pause line as the last
 *                      resort for GENUINE outages (e.g. revoked key) —
 *                      never for limits, which by contract don't exist.
 */

import ZAI from 'z-ai-web-dev-sdk';
import type { ZAI as ZAIClient } from 'z-ai-web-dev-sdk';

/* ──────────────── Public types (source-compatible) ──────────────── */

export type ProviderMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

interface GenOptions {
  signal?: AbortSignal;
  temperature?: number;
  /** UNLIMITED: maxTokens support REMOVED — never sent to the SDK. */
  presencePenalty?: number;
  frequencyPenalty?: number;
}

/** The one and only provider: the official Z AI SDK. */
export type ProviderName = 'zai';

/**
 * Kept for source compatibility with the routes' error handling. By the
 * "no quota exists" contract it is NEVER thrown for limit-flavored
 * failures (those retry forever) — only for genuine, non-limit outages
 * (e.g. a revoked API key) or an empty completion after retries.
 */
export class RateLimitError extends Error {
  status = 429 as const;
  constructor(message = 'The AI world is momentarily unreachable') {
    super(message);
    this.name = 'RateLimitError';
  }
}

/* ──────────────── Tunables ──────────────── */

/** The GLM model used through the official SDK. User asked for GLM-4.5. */
const ZAI_MODEL = process.env.ZAI_MODEL ?? 'glm-4.5';

const ZAI_COMPLETE_TIMEOUT_MS = Number(
  process.env.ZAI_COMPLETE_TIMEOUT_MS ?? 120_000,
);
const ZAI_STREAM_HEADER_TIMEOUT_MS = Number(
  process.env.ZAI_STREAM_HEADER_TIMEOUT_MS ?? 45_000,
);

/**
 * Patient-retry backoff ladder (ms). The first wait is short because the
 * most common 429 is a ~1s QPS trip; each subsequent wait grows to 60s so
 * a real upstream window is not poked repeatedly while it cools. There is
 * NO attempt count ceiling — the loop runs until the SDK answers, the
 * client disconnects, or the per-turn WAIT BUDGET below is exhausted
 * (in which case the route's in-world pause floor appears — it never
 * mentions limits, because by contract they don't exist).
 */
const BACKOFF_LADDER_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000];
const BACKOFF_MAX_MS = 60_000;

/**
 * Total time a single turn may spend WAITING between patient retries
 * before it surfaces the in-world pause floor. This is NOT a quota: no
 * usage is counted, nothing is blocked, and the very next attempt starts
 * fresh. It exists purely so a sustained upstream window never leaves the
 * user staring at a silent typing indicator for many minutes. If the
 * upstream was busy very recently (see FAST_WINDOW_MS), the budget shrinks
 * to give quick manual retries fast feedback instead of a long silent wait.
 */
const PATIENT_BUDGET_MS = Number(process.env.ZAI_PATIENT_BUDGET_MS ?? 150_000);
const PATIENT_BUDGET_FAST_MS = 20_000;
const PATIENT_FAST_WINDOW_MS = 60_000;

/** Lightweight shared state (observability + wait-budget mode only). */
interface ProviderState {
  lastProvider: ProviderName | null;
  /** Lifetime count of patient retries this process has performed. */
  totalPatientRetries: number;
  /** Retries needed by the most recent turn (0 = first try succeeded). */
  lastTurnRetries: number;
  /** Status code of the most recent retryable failure (null = none). */
  lastRetryStatus: number | null;
  /** When the pause floor was last surfaced (0 = upstream not busy). */
  lastPatientGiveUpAt: number;
}
const globalRef = globalThis as typeof globalThis & {
  __roleplayProviderState?: ProviderState;
  __roleplayZaiClient?: Promise<ZAIClient>;
};
const S: ProviderState =
  globalRef.__roleplayProviderState ??
  (globalRef.__roleplayProviderState = {
    lastProvider: null,
    totalPatientRetries: 0,
    lastTurnRetries: 0,
    lastRetryStatus: null,
    lastPatientGiveUpAt: 0,
  });
// Hot-reload migration: a state object persisted by an older build may
// lack newer fields or hold NaN counters — backfill so numbers stay sane.
if (!Number.isFinite(S.totalPatientRetries)) S.totalPatientRetries = 0;
if (!Number.isFinite(S.lastTurnRetries)) S.lastTurnRetries = 0;
if (S.lastRetryStatus === undefined) S.lastRetryStatus = null;
if (!Number.isFinite(S.lastPatientGiveUpAt)) S.lastPatientGiveUpAt = 0;

/* ──────────────── Small utilities ──────────────── */

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function sleepOrAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return sleep(ms);
  if (signal.aborted) throw new Error('Aborted');
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('Aborted during wait'));
      },
      { once: true },
    );
  });
}

/** Reject a promise if it takes longer than `ms` (stream header guard etc). */
function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Exponential backoff with ±20% jitter, capped at BACKOFF_MAX_MS. */
function backoffDelay(retryIndex: number): number {
  const base =
    BACKOFF_LADDER_MS[
      Math.min(retryIndex, BACKOFF_LADDER_MS.length - 1)
    ] ?? BACKOFF_MAX_MS;
  const jitter = base * 0.2 * (Math.random() * 2 - 1);
  return Math.max(250, Math.round(base + jitter));
}

/* ──────────────── Official SDK client (cached singleton) ──────────────── */

function getSdk(): Promise<ZAIClient> {
  if (!globalRef.__roleplayZaiClient) {
    globalRef.__roleplayZaiClient = ZAI.create();
  }
  return globalRef.__roleplayZaiClient;
}

/* ──────────────── ZAI dispatch via the official SDK ──────────────── */

function buildSdkBody(
  messages: ProviderMessage[],
  stream: boolean,
  opts: GenOptions,
  model: string | null,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    messages,
    stream,
    thinking: { type: 'disabled' },
    // UNLIMITED: no max_tokens is ever set — output length is uncapped.
  };
  if (model) body.model = model;
  if (opts.temperature !== undefined) body.temperature = opts.temperature;
  if (opts.presencePenalty !== undefined)
    body.presence_penalty = opts.presencePenalty;
  if (opts.frequencyPenalty !== undefined)
    body.frequency_penalty = opts.frequencyPenalty;
  return body;
}

interface DispatchResultStream {
  kind: 'stream';
  stream: ReadableStream<Uint8Array>;
}
interface DispatchResultJson {
  kind: 'json';
  data: {
    choices?: Array<{ message?: { content?: string } }>;
  };
}
type DispatchResult = DispatchResultStream | DispatchResultJson;

class UpstreamError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
  }
}

/** The SDK throws `API request failed with status 429: {...}` — extract it. */
function statusFromSdkError(err: unknown): number {
  const m = /status (\d{3})/.exec(err instanceof Error ? err.message : '');
  return m ? Number(m[1]) : 0;
}

/**
 * One real ZAI attempt through the OFFICIAL SDK (no retries here).
 *  - stream=true  → SDK returns the raw SSE ReadableStream (response.body),
 *                   peek-guarded before anything is forwarded.
 *  - stream=false → SDK returns the parsed JSON completion.
 */
async function dispatchZaiOnce(
  messages: ProviderMessage[],
  stream: boolean,
  opts: GenOptions,
  model: string | null = ZAI_MODEL,
): Promise<DispatchResult> {
  const zai = await getSdk();
  const body = buildSdkBody(messages, stream, opts, model);

  let out: unknown;
  try {
    out = await withTimeout(
      zai.chat.completions.create(body as never),
      stream ? ZAI_STREAM_HEADER_TIMEOUT_MS : ZAI_COMPLETE_TIMEOUT_MS,
      `ZAI SDK ${stream ? 'stream' : 'completion'}`,
    );
  } catch (err) {
    // Normalize SDK errors ("API request failed with status 429: …") into
    // UpstreamError so the patient-retry classification sees the status.
    if (err instanceof UpstreamError) throw err;
    throw new UpstreamError(
      err instanceof Error ? err.message : String(err),
      statusFromSdkError(err),
    );
  }

  if (stream) {
    if (out instanceof ReadableStream) {
      // Peek the first content deltas: a 200 whose payload is a provider
      // error message becomes a retryable UpstreamError(502) here, before
      // any byte reaches the user.
      return {
        kind: 'stream',
        stream: await peekAndRebody(
          out as ReadableStream<Uint8Array>,
          'ZAI',
        ),
      };
    }
    // Server answered with a complete JSON body despite stream:true —
    // synthesize an SSE stream so downstream parsing works unchanged.
    const data = out as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content || '';
    if (!content) throw new UpstreamError('ZAI stream produced no body', 0);
    return { kind: 'stream', stream: synthesizeSseStream(content) };
  }

  const data = out as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  if (!data || !Array.isArray(data.choices)) {
    throw new UpstreamError('ZAI SDK returned an unexpected payload', 0);
  }
  return { kind: 'json', data };
}

/* ──────────────── Provider-error-text guard ──────────────── */

/**
 * Providers occasionally return HTTP 200 but put an account/quota error
 * message INSIDE the content field. Left unchecked, that text would be
 * streamed to the user as if it were the role-play. Detect it and treat
 * the response as a retryable failure instead.
 */
const PROVIDER_ERROR_TEXT_RE =
  /(doesn't|does not|don't) have enough credits|insufficient (?:credits|quota|balance)|(?:api|access) key (?:is )?(?:invalid|missing|expired)|(?:rate limit|quota)[^.]{0,30}(?:exceeded|exhausted)|top[ -]up\]?\(https?:|please \[?top[ -]up\]?\(?https?:/i;

export function looksLikeProviderErrorText(text: string): boolean {
  if (!text) return false;
  const head = text.slice(0, 300);
  return PROVIDER_ERROR_TEXT_RE.test(head);
}

/**
 * Peek-guard for STREAM responses: the upstream may answer HTTP 200 but
 * make the first content deltas an account/quota error message.
 *
 * Runs at DISPATCH time: reads upstream just until ~80 chars of content
 * deltas have accumulated, then either throws a retryable UpstreamError(502)
 * or returns a stream that replays the buffered bytes followed by the
 * remainder — byte-identical from the consumer's point of view.
 */
async function peekAndRebody(
  body: ReadableStream<Uint8Array>,
  label: string,
): Promise<ReadableStream<Uint8Array>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = '';
  let contentProbe = '';
  const buffered: Uint8Array[] = [];

  const handleEvt = (evt: string): void => {
    for (const line of evt.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const json = JSON.parse(data);
        const delta =
          json?.choices?.[0]?.delta?.content ??
          json?.choices?.[0]?.message?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          contentProbe += delta;
        }
      } catch {
        /* partial JSON — wait for more */
      }
    }
  };

  while (contentProbe.trim().length < 80) {
    const { done, value } = await reader.read();
    if (done) break;
    buffered.push(value);
    sseBuf += decoder.decode(value, { stream: true });
    const events = sseBuf.split('\n\n');
    sseBuf = events.pop() || '';
    for (const evt of events) handleEvt(evt);
  }

  if (contentProbe.trim().length > 0 && looksLikeProviderErrorText(contentProbe)) {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    throw new UpstreamError(
      `${label} stream begins with provider error text`,
      502,
    );
  }

  const pending = buffered.slice();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pending.length > 0) {
        controller.enqueue(pending.shift()!);
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      try {
        reader.cancel(reason);
      } catch {
        /* ignore */
      }
    },
  });
}

/**
 * Wrap a complete text into a minimal OpenAI-compatible SSE stream so the
 * route's parser (and every downstream filter) works unchanged.
 */
function synthesizeSseStream(content: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const chunk =
    'data: ' +
    JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) +
    '\n\n' +
    'data: [DONE]\n\n';
  const bytes = encoder.encode(chunk);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function extractContent(r: DispatchResult): string {
  if (r.kind !== 'json') return '';
  const content = r.data?.choices?.[0]?.message?.content || '';
  // HTTP 200 with an account/quota error in the content → treat as a
  // retryable failure so the patient loop takes another attempt.
  if (content && looksLikeProviderErrorText(content)) {
    console.warn(
      '[ai-provider] provider returned error text as content — treating as retryable failure',
    );
    return '';
  }
  return content;
}

/* ──────────────── PATIENT UNLIMITED RETRY (the quota killer) ────────────────
 *
 * THE CORE OF "NO QUOTA EXISTS":
 *
 *   • 429 / 5xx / network / timeout / error-text-in-200 → retried
 *     INDEFINITELY with adaptive backoff while the client stays connected.
 *     There is no attempt ceiling, no cooldown, no circuit, no refusal —
 *     a limit-flavored response is just a signal to wait a moment and try
 *     again, so from the user's point of view the request simply takes a
 *     little longer and then succeeds. No limit can ever surface.
 *   • 400 naming our model → one automatic retry on the SDK default model
 *     (covers the "glm-4.5 OR glm-4" contract).
 *   • Other 4xx (revoked key, malformed request…) → a couple of quick
 *     tries, then surface — these are genuine configuration errors, not
 *     limits; retrying them forever would strand the user silently.
 */

/** Statuses that mean "a limit/transient condition — wait and retry forever". */
function isLimitFlavored(status: number): boolean {
  return status === 429 || status === 0 || (status >= 500 && status < 600);
}

async function sdkPatientRetry(
  messages: ProviderMessage[],
  stream: boolean,
  opts: GenOptions,
): Promise<DispatchResult> {
  let modelFallbackUsed = false;
  let nonRetryableAttempts = 0;
  let retryIndex = 0;
  let waitedTotalMs = 0;
  S.lastTurnRetries = 0;

  // Wait budget for THIS turn: full budget normally; a short one when the
  // upstream was already known-busy seconds ago (fast feedback for the
  // user's quick manual retry instead of another long silent wait).
  const recentlyBusy =
    Date.now() - S.lastPatientGiveUpAt < PATIENT_FAST_WINDOW_MS;
  const waitBudgetMs = recentlyBusy ? PATIENT_BUDGET_FAST_MS : PATIENT_BUDGET_MS;

  for (;;) {
    if (opts.signal?.aborted) throw new UpstreamError('Client aborted', 0);

    let result: DispatchResult;
    try {
      result = await dispatchZaiOnce(
        messages,
        stream,
        opts,
        modelFallbackUsed ? null : ZAI_MODEL,
      );
    } catch (err) {
      if (opts.signal?.aborted) throw err;

      const status = err instanceof UpstreamError ? err.status : 0;

      // Model name rejected → try the SDK default model once.
      if (status === 400 && !modelFallbackUsed) {
        modelFallbackUsed = true;
        console.warn(
          '[ai-provider] model rejected (400) — retrying on SDK default model',
        );
        continue;
      }

      if (isLimitFlavored(status)) {
        // ── THE CONTRACT: a limit can never surface. Wait, then retry.
        // The only exit is the per-turn WAIT BUDGET — an in-world pause
        // floor (never quota language), with the next attempt starting
        // completely fresh. ──
        const wait = backoffDelay(retryIndex);
        retryIndex += 1;
        S.totalPatientRetries = (S.totalPatientRetries || 0) + 1;
        S.lastTurnRetries = retryIndex;
        S.lastRetryStatus = status;
        if (waitedTotalMs + wait > waitBudgetMs) {
          S.lastPatientGiveUpAt = Date.now();
          console.warn(
            `[ai-provider] upstream busy for ${Math.round(
              waitedTotalMs / 1000,
            )}s — wait budget reached; surfacing in-world pause floor (no quota concept exists)`,
          );
          throw err;
        }
        waitedTotalMs += wait;
        console.warn(
          `[ai-provider] upstream busy (status ${status}) — patient retry #${
            retryIndex
          } in ${wait}ms (no quota exists; client still served)`,
        );
        await sleepOrAbort(wait, opts.signal).catch(() => {
          throw err;
        });
        continue;
      }

      // Genuine 4xx — quick retries, then let the route's in-world floor
      // handle it. Never silently strands the user.
      nonRetryableAttempts += 1;
      if (nonRetryableAttempts >= 3) throw err;
      console.warn(
        `[ai-provider] non-retryable-flavored error (status ${status}) — quick retry ${
          nonRetryableAttempts
        }/2`,
      );
      await sleepOrAbort(500, opts.signal).catch(() => {
        throw err;
      });
      continue;
    }

    // Dispatch succeeded. For non-stream turns, an empty content (or
    // error-text content, which extractContent maps to '') is treated as
    // a limit-flavored failure: wait briefly and try again.
    if (!stream) {
      const text = extractContent(result);
      if (!text) {
        const wait = backoffDelay(retryIndex);
        retryIndex += 1;
        S.totalPatientRetries = (S.totalPatientRetries || 0) + 1;
        S.lastTurnRetries = retryIndex;
        S.lastRetryStatus = 502;
        console.warn(
          `[ai-provider] empty/error content in 200 — patient retry #${retryIndex} in ${wait}ms`,
        );
        await sleepOrAbort(wait, opts.signal);
        continue;
      }
    }

    S.lastRetryStatus = null;
    S.lastPatientGiveUpAt = 0; // success — upstream is healthy again
    return result;
  }
}

/* ──────────────── Stream guard (transparent pre-byte re-dispatch) ──────────────── */

/**
 * Wrap the upstream byte stream so that:
 *   • a failure BEFORE the first byte → recover() (a fresh patient SDK
 *     attempt) is spliced in transparently — the route never notices;
 *   • a failure AFTER content flowed → the stream ends gracefully,
 *     preserving the partial text the user already received.
 */
function guardStream(
  primary: ReadableStream<Uint8Array>,
  recover: (() => Promise<ReadableStream<Uint8Array> | null>) | null,
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let forwarded = 0;

  const readOne = async (
    r: ReadableStreamDefaultReader<Uint8Array>,
  ): Promise<Uint8Array | 'DONE'> => {
    const { done, value } = await r.read();
    if (done) return 'DONE';
    return value;
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!reader) reader = primary.getReader();
        const chunk = await readOne(reader);
        if (chunk === 'DONE') {
          controller.close();
          return;
        }
        forwarded += chunk.length;
        controller.enqueue(chunk);
      } catch (err) {
        if (forwarded === 0 && recover) {
          const alt: ReadableStream<Uint8Array> | null = await recover().catch(
            () => null,
          );
          if (alt) {
            console.warn(
              '[ai-provider] upstream stream died before first byte — splicing fresh SDK stream',
            );
            reader = alt.getReader();
            try {
              const chunk = await readOne(reader);
              if (chunk !== 'DONE') {
                forwarded += chunk.length;
                controller.enqueue(chunk);
              } else {
                controller.close();
              }
            } catch (e2) {
              controller.error(e2);
            }
            return;
          }
        }
        console.warn(
          '[ai-provider] upstream stream failed after',
          forwarded,
          'bytes — ending gracefully to preserve partial text',
        );
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel(reason) {
      try {
        reader?.cancel(reason);
      } catch {
        /* ignore */
      }
    },
  });
}

/* ──────────────── Obtain: official SDK, patient-retried ──────────────── */

async function obtain(
  messages: ProviderMessage[],
  stream: boolean,
  opts: GenOptions,
): Promise<{ result: DispatchResult; provider: ProviderName }> {
  // Dispatched IMMEDIATELY — no queue, no pacing, no cooldown, no cap.
  // Limit-flavored turbulence is absorbed inside sdkPatientRetry and
  // never becomes a user-visible failure (up to the in-world pause floor).
  try {
    const result = await sdkPatientRetry(messages, stream, opts);
    S.lastProvider = 'zai';
    return { result, provider: 'zai' };
  } catch (err) {
    // Source-compatibility normalization: routes already know how to turn
    // RateLimitError into the in-world pause floor.
    if (err instanceof RateLimitError) throw err;
    throw new RateLimitError(
      err instanceof Error ? err.message : 'The AI world is busy',
    );
  }
}

/* ──────────────── Public API (source-compatible) ──────────────── */

export async function getChatStream(
  messages: ProviderMessage[],
  opts: GenOptions = {},
): Promise<{ stream: ReadableStream<Uint8Array>; provider: ProviderName }> {
  const { result } = await obtain(messages, true, opts);
  if (result.kind !== 'stream') {
    throw new Error('Expected stream response but got JSON');
  }
  // Pre-byte death → one fresh patient SDK attempt, spliced in
  // transparently. Post-byte death → graceful end (partial text kept).
  const recover = async (): Promise<ReadableStream<Uint8Array> | null> => {
    const retry = await obtain(messages, true, opts);
    return retry.result.kind === 'stream' ? retry.result.stream : null;
  };
  return {
    stream: guardStream(result.stream, recover),
    provider: 'zai',
  };
}

export async function getChatComplete(
  messages: ProviderMessage[],
  opts: GenOptions = {},
): Promise<string> {
  const { result } = await obtain(messages, false, opts);
  const text = extractContent(result);
  // Unreachable in practice: the patient loop retries empty content
  // until it is non-empty or the client disconnects. Kept as a floor.
  if (!text) throw new RateLimitError('The AI returned no content');
  return text;
}

/**
 * Live provider state — exposed via /api/ai-status for debugging.
 * It reports the truth: SDK-only, unlimited, nothing to reach.
 */
export function getProviderStatus() {
  return {
    provider: 'sdk-only (official z-ai-web-dev-sdk)',
    primaryModel: ZAI_MODEL,
    sdk: 'z-ai-web-dev-sdk',
    unlimited: true,
    maxTokensCap: null,
    dailyLimit: 'none — does not exist',
    quota: 'none — does not exist',
    queryCaps: 'none — does not exist',
    rateLimiter: 'none',
    failover: 'removed — SDK only per user contract',
    retryPolicy:
      'patient-unlimited: 429/5xx/network retried with adaptive backoff (1s→60s); no usage counting, no caps; a per-turn wait budget (~2.5 min, 20s fast-feedback mode) ends in the in-world pause floor — never quota language',
    lastProvider: S.lastProvider,
    telemetry: {
      totalPatientRetries: S.totalPatientRetries,
      lastTurnRetries: S.lastTurnRetries,
      lastRetryStatus: S.lastRetryStatus,
      upstreamBusyRecently:
        Date.now() - S.lastPatientGiveUpAt < PATIENT_FAST_WINDOW_MS,
    },
  };
}

/** Test/ops helper: reset provider state. */
export function __testResetLimiter(): void {
  S.lastProvider = null;
  S.totalPatientRetries = 0;
  S.lastTurnRetries = 0;
  S.lastRetryStatus = null;
  S.lastPatientGiveUpAt = 0;
  globalRef.__roleplayZaiClient = undefined;
}
