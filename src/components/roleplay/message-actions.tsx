'use client';

import { useState } from 'react';
import {
  Copy,
  Check,
  RefreshCw,
  Pencil,
  ArrowDownToLine,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

interface ActionIconProps {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
  disabled?: boolean;
  spinning?: boolean;
}

function ActionIcon({
  onClick,
  label,
  children,
  disabled,
  spinning,
}: ActionIconProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="rp-action-icon"
    >
      <span className={spinning ? 'rp-spin' : ''}>{children}</span>
    </button>
  );
}

/** Copy + Regenerate actions for an assistant message. */
export function AssistantActions({
  content,
  isLatest,
  onRegenerate,
  onContinue,
  isStreaming,
}: {
  content: string;
  isLatest: boolean;
  onRegenerate: () => void;
  onContinue: () => void;
  isStreaming: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      toast.success('Copied to clipboard');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy');
    }
  };

  return (
    <div className="rp-actions">
      <ActionIcon label="Copy" onClick={handleCopy}>
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </ActionIcon>

      <ActionIcon
        label="Regenerate"
        onClick={onRegenerate}
        disabled={isStreaming}
      >
        <RefreshCw className="w-3.5 h-3.5" />
      </ActionIcon>

      {isLatest && !isStreaming && (
        <ActionIcon label="Continue scene" onClick={onContinue}>
          <ArrowDownToLine className="w-3.5 h-3.5" />
        </ActionIcon>
      )}
    </div>
  );
}

/** Copy + Edit actions for a user message. */
export function UserActions({
  content,
  isEditing,
  onEdit,
  onCancelEdit,
  onCopy,
}: {
  content: string;
  isEditing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onCopy?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      onCopy?.();
      toast.success('Copied to clipboard');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy');
    }
  };

  return (
    <div className="rp-actions rp-actions-user">
      {isEditing ? (
        <>
          <span className="text-[10px] text-muted-foreground uppercase tracking-wider mr-1">
            Editing
          </span>
          <ActionIcon label="Cancel edit" onClick={onCancelEdit}>
            <X className="w-3.5 h-3.5" />
          </ActionIcon>
        </>
      ) : (
        <>
          <ActionIcon label="Copy" onClick={handleCopy}>
            {copied ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </ActionIcon>
          <ActionIcon label="Edit" onClick={onEdit}>
            <Pencil className="w-3.5 h-3.5" />
          </ActionIcon>
        </>
      )}
    </div>
  );
}
