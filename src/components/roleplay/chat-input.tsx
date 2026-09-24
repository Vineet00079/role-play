'use client';

import { useState, useRef, useEffect } from 'react';
import { ArrowUp, Square } from 'lucide-react';

interface ChatInputProps {
  onSend: (text: string) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  placeholder?: string;
}

export function ChatInput({
  onSend,
  onStop,
  isStreaming,
  disabled,
  placeholder,
}: ChatInputProps) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (ref.current) autoResize(ref.current);
  }, [text]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled || isStreaming) return;
    onSend(trimmed);
    setText('');
    requestAnimationFrame(() => {
      if (ref.current) {
        ref.current.style.height = 'auto';
      }
    });
  };

  return (
    <div className="rp-input-wrap">
      <div className="rp-input-shell">
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          placeholder={
            placeholder ?? 'What do you do? What do you say?'
          }
          className="rp-input"
          disabled={disabled}
        />
        {isStreaming ? (
          <button
            type="button"
            onClick={onStop}
            className="rp-send rp-send-stop"
            aria-label="Stop generating"
            title="Stop"
          >
            <Square className="w-3.5 h-3.5" fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSend}
            className="rp-send"
            disabled={!text.trim() || disabled}
            aria-label="Send message"
            title="Send"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        )}
      </div>
      <div className="rp-input-hint">
        <span>Enter to send · Shift+Enter for newline</span>
      </div>
    </div>
  );
}

function autoResize(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
}
