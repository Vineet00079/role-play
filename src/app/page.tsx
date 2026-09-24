'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { Plus, Globe, RotateCcw, Sparkles } from 'lucide-react';
import { useRoleplayStore } from '@/components/roleplay/store';
import { useStreamChat } from '@/components/roleplay/use-stream-chat';
import { MessageItem } from '@/components/roleplay/message-item';
import { ChatInput } from '@/components/roleplay/chat-input';
import { WorldSetup } from '@/components/roleplay/world-setup';
import { Toaster } from '@/components/ui/sonner';

export default function Home() {
  const activeConversation = useRoleplayStore((s) => s.activeConversation());
  const activeConversationId = useRoleplayStore(
    (s) => s.activeConversationId,
  );
  const addUserMessage = useRoleplayStore((s) => s.addUserMessage);
  const addAssistantMessage = useRoleplayStore((s) => s.addAssistantMessage);
  const regenerateAssistantMessage = useRoleplayStore(
    (s) => s.regenerateAssistantMessage,
  );
  const continueFromLatest = useRoleplayStore((s) => s.continueFromLatest);
  const newChat = useRoleplayStore((s) => s.newChat);
  const resetActiveWorld = useRoleplayStore((s) => s.resetActiveWorld);

  const { stream, stop, isStreaming } = useStreamChat();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);

  // Derive whether to show the setup screen — no effect needed.
  const showSetup =
    !activeConversation || !activeConversation.world.isSetup;

  // Auto-scroll to bottom when new messages arrive, if sticky
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeConversation?.messages]);

  // Track scroll position to toggle sticky
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = dist < 80;
  };

  // ── Send a fresh user message + stream the AI response ──
  const handleSend = useCallback(
    async (text: string) => {
      if (!activeConversation) return;
      addUserMessage(text);
      const assistantId = addAssistantMessage();
      const convo = useRoleplayStore.getState().activeConversation();
      if (!convo) return;
      // History = all messages BEFORE the new empty assistant message
      // (which is the user message we just added + everything before).
      const hist = convo.messages
        .filter((m) => m.id !== assistantId)
        .map((m) => ({ role: m.role, content: m.content }));
      stickToBottomRef.current = true;
      await stream({
        history: hist,
        userMessage: text,
        isContinue: false,
        assistantMessageId: assistantId,
        worldContext: convo.world,
      });
    },
    [activeConversation, addUserMessage, addAssistantMessage, stream],
  );

  // ── Regenerate an assistant message ──
  const handleRegenerate = useCallback(
    async (messageId: string) => {
      const convo = useRoleplayStore.getState().activeConversation();
      if (!convo) return;
      const idx = convo.messages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;
      // History = all messages before this assistant message
      const hist = convo.messages
        .slice(0, idx)
        .map((m) => ({ role: m.role, content: m.content }));
      // Truncate the conversation to remove this assistant message and
      // everything after.
      regenerateAssistantMessage(messageId);
      // Add a fresh assistant message and stream
      const newAssistantId = addAssistantMessage();
      // Re-fetch the (now-truncated) conversation's last user message
      const convo2 = useRoleplayStore.getState().activeConversation();
      const lastUser = convo2?.messages
        .slice()
        .reverse()
        .find((m) => m.role === 'user');
      const userText = lastUser?.content ?? '';
      await stream({
        history: hist,
        userMessage: userText,
        isContinue: false,
        assistantMessageId: newAssistantId,
        worldContext: convo.world,
      });
    },
    [regenerateAssistantMessage, addAssistantMessage, stream],
  );

  // ── Continue from latest AI message (separate new response) ──
  const handleContinue = useCallback(async () => {
    const convo = useRoleplayStore.getState().activeConversation();
    if (!convo) return;
    if (convo.messages.length === 0) return;
    const last = convo.messages[convo.messages.length - 1];
    if (last.role !== 'assistant' || last.streaming) return;
    // Add a new empty assistant message (separate from the previous)
    const newId = continueFromLatest();
    if (!newId) return;
    // History = everything BEFORE the new assistant message — i.e., the
    // full prior conversation including the latest assistant message.
    const convo2 = useRoleplayStore.getState().activeConversation();
    if (!convo2) return;
    const hist = convo2.messages
      .filter((m) => m.id !== newId)
      .map((m) => ({ role: m.role, content: m.content }));
    stickToBottomRef.current = true;
    await stream({
      history: hist,
      userMessage: '',
      isContinue: true,
      assistantMessageId: newId,
      worldContext: convo.world,
    });
  }, [continueFromLatest, stream]);

  // ── Stream after an inline edit of a user message ──
  // The MessageItem dispatches a custom event when the user saves an edit.
  // We listen here and re-stream from the edited message.
  useEffect(() => {
    const handler = async (e: Event) => {
      const detail = (e as CustomEvent).detail as {
        assistantMessageId: string;
      };
      if (!detail?.assistantMessageId) return;
      const convo = useRoleplayStore.getState().activeConversation();
      if (!convo) return;
      // History = all messages BEFORE the new empty assistant message
      const hist = convo.messages
        .filter((m) => m.id !== detail.assistantMessageId)
        .map((m) => ({ role: m.role, content: m.content }));
      const lastUser = convo.messages
        .filter((m) => m.id !== detail.assistantMessageId)
        .slice()
        .reverse()
        .find((m) => m.role === 'user');
      const userText = lastUser?.content ?? '';
      stickToBottomRef.current = true;
      await stream({
        history: hist,
        userMessage: userText,
        isContinue: false,
        assistantMessageId: detail.assistantMessageId,
        worldContext: convo.world,
      });
    };
    window.addEventListener('rp-stream-after-edit', handler);
    return () => window.removeEventListener('rp-stream-after-edit', handler);
  }, [stream]);

  const handleNewChat = () => {
    if (isStreaming) stop();
    newChat();
  };

  const handleResetWorld = () => {
    if (isStreaming) stop();
    resetActiveWorld();
  };

  const messages = activeConversation?.messages ?? [];
  // The latest assistant message is the last assistant message in the array
  const lastAssistantId = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i].id;
    }
    return null;
  })();

  return (
    <div className="rp-root">
      <Toaster position="top-center" />
      <header className="rp-header">
        <div className="rp-header-left">
          <button
            type="button"
            onClick={handleNewChat}
            className="rp-header-new"
            title="New scene"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New scene</span>
          </button>
        </div>
        <div className="rp-header-center">
          <div className="rp-header-title">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Role-Play</span>
          </div>
          {activeConversation?.world.isSetup && (
            <div className="rp-header-world">
              <Globe className="w-3 h-3" />
              <span>{activeConversation.world.worldType}</span>
            </div>
          )}
        </div>
        <div className="rp-header-right">
          {activeConversation?.world.isSetup && (
            <button
              type="button"
              onClick={handleResetWorld}
              className="rp-header-reset"
              title="Restart world setup"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset world</span>
            </button>
          )}
        </div>
      </header>

      {showSetup ? (
        <WorldSetup />
      ) : (
        <main className="rp-main">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="rp-scroll"
          >
            <div className="rp-thread">
              {messages.map((m) => (
                <MessageItem
                  key={m.id}
                  message={m}
                  isLatest={m.id === lastAssistantId}
                  isStreaming={isStreaming}
                  onRegenerate={handleRegenerate}
                  onContinue={handleContinue}
                />
              ))}
            </div>
          </div>
          <div className="rp-input-area">
            <ChatInput
              onSend={handleSend}
              onStop={stop}
              isStreaming={isStreaming}
            />
          </div>
        </main>
      )}
    </div>
  );
}
