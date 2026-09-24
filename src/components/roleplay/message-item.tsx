'use client';

import { useState, useEffect, useRef } from 'react';
// useEffect is used below for DOM focus only (not state sync).
import { useRoleplayStore, type Message } from './store';
import { MessageContent } from './message-content';
import { AssistantActions, UserActions } from './message-actions';

interface MessageItemProps {
  message: Message;
  isLatest: boolean;
  isStreaming: boolean;
  onRegenerate: (messageId: string) => void;
  onContinue: () => void;
}

export function MessageItem({
  message,
  isLatest,
  isStreaming,
  onRegenerate,
  onContinue,
}: MessageItemProps) {
  const editUserMessage = useRoleplayStore((s) => s.editUserMessage);
  const addAssistantMessage = useRoleplayStore((s) => s.addAssistantMessage);

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);
  const editRef = useRef<HTMLTextAreaElement | null>(null);

  // Enter edit mode — seed the textarea with the current message content.
  const startEdit = () => {
    setEditText(message.content);
    setIsEditing(true);
  };

  // Exit edit mode without saving.
  const cancelEdit = () => {
    setIsEditing(false);
  };

  // Focus + auto-size the textarea when entering edit mode.
  // This is a legitimate effect: it touches the DOM, not React state.
  useEffect(() => {
    if (isEditing && editRef.current) {
      editRef.current.focus();
      const len = editRef.current.value.length;
      editRef.current.setSelectionRange(len, len);
      autoResize(editRef.current);
    }
  }, [isEditing]);

  if (message.role === 'assistant') {
    return (
      <div className="rp-msg rp-msg-assistant">
        <div className="rp-msg-body">
          <MessageContent
            content={message.content}
            role="assistant"
            streaming={message.streaming}
          />
        </div>
        {!message.streaming && message.content && (
          <AssistantActions
            content={message.content}
            isLatest={isLatest}
            onRegenerate={() => onRegenerate(message.id)}
            onContinue={onContinue}
            isStreaming={isStreaming}
          />
        )}
      </div>
    );
  }

  // User message — supports inline editing
  const handleSaveEdit = () => {
    const text = editText.trim();
    if (!text) return;
    const editedId = editUserMessage(message.id, text);
    if (editedId) {
      setIsEditing(false);
      // After edit, all subsequent messages are deleted.
      // Trigger a fresh AI response.
      const newAssistantId = addAssistantMessage();
      // Notify parent to stream — we use a custom event
      window.dispatchEvent(
        new CustomEvent('rp-stream-after-edit', {
          detail: { assistantMessageId: newAssistantId },
        }),
      );
    }
  };

  const handleCancelEdit = cancelEdit;

  const handleEditKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSaveEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleCancelEdit();
    }
  };

  return (
    <div className="rp-msg rp-msg-user">
      <div className="rp-msg-body">
        {isEditing ? (
          <div className="rp-edit-wrap">
            <textarea
              ref={editRef}
              value={editText}
              onChange={(e) => {
                setEditText(e.target.value);
                autoResize(e.target);
              }}
              onKeyDown={handleEditKeyDown}
              rows={1}
              className="rp-edit-textarea"
              placeholder="Edit your action or dialogue..."
            />
            <div className="rp-edit-hint">
              <button
                type="button"
                onClick={handleSaveEdit}
                className="rp-edit-save"
              >
                Save &amp; resubmit
              </button>
              <span className="rp-edit-hint-text">
                ⌘/Ctrl+Enter to save · Esc to cancel
              </span>
            </div>
          </div>
        ) : (
          <MessageContent content={message.content} role="user" />
        )}
      </div>
      {!isEditing && (
        <UserActions
          content={message.content}
          isEditing={isEditing}
          onEdit={startEdit}
          onCancelEdit={handleCancelEdit}
        />
      )}
    </div>
  );
}

function autoResize(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 400)}px`;
}
