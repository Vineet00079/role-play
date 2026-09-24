'use client';

import { useRef, useCallback, useState } from 'react';
import { useRoleplayStore } from './store';
import { normalizeFinal } from '@/lib/roleplay-text';

interface StreamArgs {
  /** Full conversation history to send (user/assistant turns, in order). */
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** The new user message content (used when not a continue call). */
  userMessage: string;
  /** If true, treat as a "continue" call — advance the scene by one beat. */
  isContinue?: boolean;
  /** The assistant message id to stream chunks into. */
  assistantMessageId: string;
  /** World context to inject into the system prompt. */
  worldContext?: { worldType: string; behaviorDescription: string } | null;
  /** Optional abort signal from caller. */
  signal?: AbortSignal;
}

export function useStreamChat() {
  const appendChunk = useRoleplayStore((s) => s.appendAssistantChunk);
  const finalize = useRoleplayStore((s) => s.finalizeAssistantMessage);
  const setContent = useRoleplayStore((s) => s.setAssistantContent);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const stream = useCallback(
    async ({
      history,
      userMessage,
      isContinue = false,
      assistantMessageId,
      worldContext,
      signal: externalSignal,
    }: StreamArgs): Promise<string> => {
      // Build the message array: history + new user message
      const messages = [
        ...history,
        {
          role: 'user' as const,
          content: isContinue ? '[Continue the scene]' : userMessage,
        },
      ];

      const controller = new AbortController();
      abortRef.current = controller;

      // If caller provided an external signal, link it
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else
          externalSignal.addEventListener('abort', () =>
            controller.abort(),
          );
      }

      setIsStreaming(true);
      let full = '';

      /** Store the cleaned final text: balanced delimiters, double-quote
       *  dialogue only, no markdown debris. The stored text is what gets
       *  sent back as history on later turns, so it must be clean. */
      const commitFinal = () => {
        const cleaned = normalizeFinal(full);
        if (cleaned !== full) {
          setContent(assistantMessageId, cleaned);
        } else {
          finalize(assistantMessageId);
        }
      };

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages,
            isContinue,
            worldContext,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          let errMsg = `Request failed (${res.status})`;
          try {
            const errJson = await res.json();
            if (errJson?.detail) errMsg = errJson.detail;
            else if (errJson?.error) errMsg = errJson.error;
          } catch {
            /* ignore */
          }
          setContent(
            assistantMessageId,
            `*The scene falters — ${errMsg}.*`,
          );
          return '';
        }

        if (!res.body) {
          setContent(
            assistantMessageId,
            '*The world falls silent. No response came.*',
          );
          return '';
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();

        // Loop reading chunks
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          full += text;
          appendChunk(assistantMessageId, text);
        }

        // Flush any trailing bytes
        const tail = decoder.decode();
        if (tail) {
          full += tail;
          appendChunk(assistantMessageId, tail);
        }

        commitFinal();
        return full;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          // User stopped — commit and normalize what we have
          commitFinal();
          return '';
        }
        const msg = err instanceof Error ? err.message : 'unknown error';
        setContent(
          assistantMessageId,
          `*The scene breaks — ${msg}.*`,
        );
        return '';
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [appendChunk, finalize, setContent],
  );

  return { stream, stop, isStreaming };
}
