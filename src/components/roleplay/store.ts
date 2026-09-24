'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type MessageRole = 'user' | 'assistant';

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: number;
  /** True while the assistant message is still streaming */
  streaming?: boolean;
  /** True if this message was generated via "continue" */
  isContinuation?: boolean;
}

export interface WorldConfig {
  worldType: string;
  behaviorDescription: string;
  /** Set to true once the user has confirmed the world setup */
  isSetup: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  world: WorldConfig;
  messages: Message[];
  createdAt: number;
}

interface RoleplayState {
  conversations: Conversation[];
  activeConversationId: string | null;

  // ── selectors ──
  activeConversation: () => Conversation | null;
  activeMessages: () => Message[];

  // ── conversation lifecycle ──
  createConversation: (world: WorldConfig) => string;
  resetActiveWorld: () => void;
  newChat: () => void;

  // ── message lifecycle ──
  addUserMessage: (content: string) => string;
  addAssistantMessage: (opts?: { isContinuation?: boolean }) => string;
  appendAssistantChunk: (messageId: string, chunk: string) => void;
  finalizeAssistantMessage: (messageId: string) => void;
  setAssistantContent: (messageId: string, content: string) => void;

  // ── user actions ──
  editUserMessage: (messageId: string, newContent: string) => string | null;
  regenerateAssistantMessage: (messageId: string) => string | null;
  continueFromLatest: () => string | null;

  // ── internal ──
  _updateConversation: (
    convoId: string,
    updater: (c: Conversation) => Conversation,
  ) => void;
}

function uid(): string {
  // Prefer crypto.randomUUID when available (modern browsers, secure context)
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return (
    Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
  );
}

function deriveTitle(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return 'New scene';
  return clean.length > 40 ? clean.slice(0, 40) + '…' : clean;
}

export const useRoleplayStore = create<RoleplayState>()(
  persist(
    (set, get) => ({
      conversations: [],
      activeConversationId: null,

      activeConversation: () => {
        const { conversations, activeConversationId } = get();
        if (!activeConversationId) return null;
        return (
          conversations.find((c) => c.id === activeConversationId) ?? null
        );
      },

      activeMessages: () => {
        const convo = get().activeConversation();
        return convo?.messages ?? [];
      },

      createConversation: (world) => {
        const id = uid();
        const convo: Conversation = {
          id,
          title: world.worldType || 'New scene',
          world,
          messages: [],
          createdAt: Date.now(),
        };
        set((state) => ({
          conversations: [convo, ...state.conversations],
          activeConversationId: id,
        }));
        return id;
      },

      resetActiveWorld: () => {
        const convo = get().activeConversation();
        if (!convo) return;
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          world: {
            worldType: 'real world',
            behaviorDescription: '',
            isSetup: false,
          },
          messages: [],
        }));
      },

      newChat: () => {
        set({ activeConversationId: null });
      },

      addUserMessage: (content) => {
        const convo = get().activeConversation();
        let convoId = convo?.id;
        if (!convoId) {
          // Auto-create a conversation with default "real world" if none active
          convoId = get().createConversation({
            worldType: 'real world',
            behaviorDescription: '',
            isSetup: true,
          });
        }
        const id = uid();
        const message: Message = {
          id,
          role: 'user',
          content,
          createdAt: Date.now(),
        };
        get()._updateConversation(convoId, (c) => ({
          ...c,
          title:
            c.messages.length === 0 ? deriveTitle(content) : c.title,
          messages: [...c.messages, message],
        }));
        return id;
      },

      addAssistantMessage: (opts) => {
        const convo = get().activeConversation();
        if (!convo) {
          throw new Error('No active conversation to append assistant message');
        }
        const id = uid();
        const message: Message = {
          id,
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          streaming: true,
          isContinuation: opts?.isContinuation ?? false,
        };
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: [...c.messages, message],
        }));
        return id;
      },

      appendAssistantChunk: (messageId, chunk) => {
        const convo = get().activeConversation();
        if (!convo) return;
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId
              ? { ...m, content: m.content + chunk }
              : m,
          ),
        }));
      },

      finalizeAssistantMessage: (messageId) => {
        const convo = get().activeConversation();
        if (!convo) return;
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId ? { ...m, streaming: false } : m,
          ),
        }));
      },

      setAssistantContent: (messageId, content) => {
        const convo = get().activeConversation();
        if (!convo) return;
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId
              ? { ...m, content, streaming: false }
              : m,
          ),
        }));
      },

      /**
       * Edit a user message:
       *  1. Replace the user message content.
       *  2. Delete ALL messages that come AFTER this user message
       *     (both user and assistant).
       *  3. Return the user message id so the caller can trigger a fresh
       *     AI response for the edited message.
       */
      editUserMessage: (messageId, newContent) => {
        const convo = get().activeConversation();
        if (!convo) return null;
        const idx = convo.messages.findIndex((m) => m.id === messageId);
        if (idx === -1) return null;
        if (convo.messages[idx].role !== 'user') return null;

        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: c.messages
            .slice(0, idx)
            .concat([{ ...c.messages[idx], content: newContent }]),
        }));
        return messageId;
      },

      /**
       * Regenerate an assistant message:
       *  1. Truncate the conversation to remove this assistant message
       *     AND everything after it.
       *  2. Return the assistant message id (now removed) so the caller
       *     can add a fresh assistant message and stream into it.
       * The caller is responsible for re-adding a fresh assistant message
       * and re-streaming.
       */
      regenerateAssistantMessage: (messageId) => {
        const convo = get().activeConversation();
        if (!convo) return null;
        const idx = convo.messages.findIndex((m) => m.id === messageId);
        if (idx === -1) return null;
        if (convo.messages[idx].role !== 'assistant') return null;

        // Truncate: keep everything BEFORE this assistant message.
        // The caller will then add a fresh assistant message and stream.
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: c.messages.slice(0, idx),
        }));
        return messageId;
      },

      /**
       * Continue from the latest AI response:
       *  1. Verify the latest message is an assistant message.
       *  2. Add a NEW (separate) assistant message — do NOT append to the
       *     previous one.
       *  3. Return the new assistant message id for streaming.
       * The caller sends the full conversation history (up to and including
       * the latest assistant message) with the "continue" directive.
       */
      continueFromLatest: () => {
        const convo = get().activeConversation();
        if (!convo) return null;
        if (convo.messages.length === 0) return null;
        const last = convo.messages[convo.messages.length - 1];
        if (last.role !== 'assistant') return null;
        if (last.streaming) return null;

        const id = uid();
        const message: Message = {
          id,
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          streaming: true,
          isContinuation: true,
        };
        get()._updateConversation(convo.id, (c) => ({
          ...c,
          messages: [...c.messages, message],
        }));
        return id;
      },

      _updateConversation: (convoId, updater) => {
        set((state) => ({
          conversations: state.conversations.map((c) =>
            c.id === convoId ? updater(c) : c,
          ),
        }));
      },
    }),
    {
      name: 'roleplay-chat-store',
      version: 1,
      // Only persist conversation data, not derived/transient state.
      partialize: (state) => ({
        conversations: state.conversations,
        activeConversationId: state.activeConversationId,
      }),
    },
  ),
);

/**
 * Helper: get the message history to send to the API for a given
 * "anchor" message. Used by regenerate / continue.
 *
 * - For regenerate: history is everything BEFORE the assistant message
 *   being regenerated (which has already been removed from the store
 *   by regenerateAssistantMessage).
 * - For continue: history is everything BEFORE the new (empty) assistant
 *   message that continueFromLatest just added — i.e., the full prior
 *   conversation including the latest assistant message.
 *
 * In both cases, we pass the full conversation prior to the (now empty)
 * assistant message as the API history, and append a synthetic user
 * message containing the directive (continue) or the original user
 * message (regenerate).
 */
export function historyForApi(
  messages: Message[],
  uptoExclusiveId?: string,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const m of messages) {
    if (uptoExclusiveId && m.id === uptoExclusiveId) break;
    if (m.role === 'user' || m.role === 'assistant') {
      // Skip empty (still-streaming) assistant messages
      if (m.role === 'assistant' && (!m.content || m.streaming)) continue;
      out.push({ role: m.role, content: m.content });
    }
  }
  return out;
}
