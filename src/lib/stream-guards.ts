/**
 * Stream Guards — final safety layer on the outgoing chat stream.
 *
 * No-Silence Guarantee: every upstream failure mode (provider dying before
 * the first byte, a 200 stream that contains zero content deltas, an empty
 * non-stream completion, a sanitizer stripping everything) previously ended as
 * a 200 response with an EMPTY body, which the client renders as
 * "The world falls silent. No response came." This wrapper makes that
 * outcome impossible:
 *
 *   • bytes flowed normally     → pass through untouched;
 *   • stream closes with 0 bytes→ actively RESCUE the turn once via the
 *                                 non-stream path (same SDK, patient
 *                                 unlimited-retry loop), else emit an
 *                                 in-world pause line;
 *   • stream errors pre-byte    → same rescue;
 *   • stream errors after bytes → end gracefully, preserving the partial
 *                                 text the user already received.
 */

interface SilenceGuardOptions {
  /** One-shot non-stream rescue for the same turn (may throw). */
  rescue: () => Promise<string>;
  /** Final floor text — in-world pause line — if the rescue also fails. */
  fallback: string;
}

export function wrapWithSilenceGuard(
  stream: ReadableStream<Uint8Array>,
  opts: SilenceGuardOptions,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const reader = stream.getReader();
  let forwarded = 0;
  let finished = false;

  async function rescueText(): Promise<string | null> {
    try {
      const text = await opts.rescue();
      return text && text.trim() ? text : null;
    } catch {
      return null;
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) {
        controller.close();
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) {
          finished = true;
          if (forwarded === 0) {
            const text = await rescueText();
            controller.enqueue(
              encoder.encode(text || opts.fallback),
            );
          }
          controller.close();
          return;
        }
        forwarded += value!.length;
        controller.enqueue(value!);
      } catch {
        finished = true;
        if (forwarded === 0) {
          const text = await rescueText();
          controller.enqueue(encoder.encode(text || opts.fallback));
          controller.close();
        } else {
          // Partial content already delivered — end gracefully so the
          // user keeps what they have (matches guardStream semantics).
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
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
