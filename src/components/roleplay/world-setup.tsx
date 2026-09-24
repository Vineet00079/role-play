'use client';

import { useState } from 'react';
import { Globe, Sparkles, Play, Wand2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useRoleplayStore, type WorldConfig } from './store';

const WORLD_PRESETS: Array<{
  label: string;
  worldType: string;
  behavior: string;
}> = [
  {
    label: 'Real World',
    worldType: 'real world',
    behavior: '',
  },
  {
    label: 'Cyberpunk',
    worldType: 'cyberpunk',
    behavior:
      'A near-future megacity ruled by megacorporations. Body augmentations, neural implants, and netrunning are common. The streets are neon-lit, dangerous, and surveilled. Money is king; ethics are optional. Technology is advanced but unequally distributed. The climate is unstable. Night is the default state of the sky.',
  },
  {
    label: 'Medieval Fantasy',
    worldType: 'medieval fantasy',
    behavior:
      'A pre-industrial world of sword and sorcery. Magic exists but is rare, feared, and regulated by guilds. Kingdoms, baronies, and free cities vie for power. Religion is a political force. Travel is slow and dangerous — bandits, beasts, and worse haunt the roads. Mythical creatures exist in the wild places. Steel and faith rule; peasants suffer.',
  },
  {
    label: 'Post-Apocalyptic',
    worldType: 'post-apocalyptic',
    behavior:
      'The old world ended fifty years ago. Survivors cluster in fortified settlements, scavenging the ruins. Water and ammunition are currency. Radiation, mutated wildlife, and roving raider bands make the wasteland lethal. No central government. No law beyond what a community can enforce. Hope is rare; trust is rarer.',
  },
];

export function WorldSetup() {
  const createConversation = useRoleplayStore((s) => s.createConversation);

  const [worldType, setWorldType] = useState('real world');
  const [behavior, setBehavior] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [generating, setGenerating] = useState(false);

  const applyPreset = (preset: (typeof WORLD_PRESETS)[number]) => {
    setWorldType(preset.worldType);
    setBehavior(preset.behavior);
  };

  /** Tiny AI button: generate the world-behavior text from the world type. */
  const handleGenerateBehavior = async () => {
    const wt = worldType.trim();
    if (!wt) {
      toast.error('Type a world type first, then let the AI fill the rest.');
      return;
    }
    if (generating) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/generate-world', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ worldType: wt }),
      });
      const json = (await res.json()) as {
        behavior?: string;
        error?: string;
        detail?: string;
      };
      if (!res.ok || !json.behavior) {
        throw new Error(json.detail || json.error || 'Generation failed');
      }
      setBehavior(json.behavior);
      toast.success('The AI has written how your world behaves.');
    } catch (err) {
      toast.error(
        err instanceof Error
          ? `Could not generate: ${err.message}`
          : 'Could not generate the world behavior.',
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleBegin = () => {
    const config: WorldConfig = {
      worldType: worldType.trim() || 'real world',
      behaviorDescription: behavior.trim(),
      isSetup: true,
    };
    createConversation(config);
  };

  return (
    <div className="rp-setup">
      <div className="rp-setup-card">
        <div className="rp-setup-header">
          <div className="rp-setup-orb">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h1 className="rp-setup-title">Begin a New Role-Play</h1>
            <p className="rp-setup-sub">
              Define the world, then step into it.
            </p>
          </div>
        </div>

        <div className="rp-setup-section">
          <label className="rp-setup-label">
            <Globe className="w-3.5 h-3.5" />
            World type
          </label>
          <input
            type="text"
            value={worldType}
            onChange={(e) => setWorldType(e.target.value)}
            placeholder="real world"
            className="rp-setup-input"
          />
          <div className="rp-setup-presets">
            {WORLD_PRESETS.map((p) => {
              const active =
                p.worldType === worldType && p.behavior === behavior;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`rp-preset ${active ? 'rp-preset-active' : ''}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="rp-setup-section">
          <div className="rp-setup-label-row">
            <label className="rp-setup-label">
              How does the world behave?
            </label>
            <button
              type="button"
              onClick={handleGenerateBehavior}
              disabled={generating}
              className={`rp-ai-btn ${generating ? 'rp-ai-btn-busy' : ''}`}
              title="Let the AI write this for you (optional — you can still write it yourself)"
              aria-label="AI-generate world behavior"
            >
              {generating ? (
                <Loader2 className="w-3 h-3 rp-ai-spin" />
              ) : (
                <Wand2 className="w-3 h-3" />
              )}
              <span className="rp-ai-btn-text">AI</span>
            </button>
          </div>
          <textarea
            value={behavior}
            onChange={(e) => setBehavior(e.target.value)}
            rows={6}
            placeholder="Describe the world's rules, tone, physics, social norms, technology level, magic systems, or anything else that defines how this world operates. Or just type a world type above and tap the AI button — it writes this for you. Leave blank for the default 'real world'."
            className="rp-setup-textarea"
          />
          <p className="rp-setup-help">
            The AI obeys this as law. Write it yourself, or tap the AI button
            to generate it — your choice.
          </p>
        </div>

        <button
          type="button"
          onClick={handleBegin}
          className="rp-setup-begin"
        >
          <Play className="w-4 h-4" />
          Begin role-play
        </button>

        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="rp-setup-advanced-toggle"
        >
          {showAdvanced ? '− Hide tips' : '+ Show tips'}
        </button>
        {showAdvanced && (
          <div className="rp-setup-tips">
            <p>
              <strong>Dialogue</strong> is wrapped in{' '}
              <code>&quot;double quotes&quot;</code> — it renders bold and
              prominent.
            </p>
            <p>
              <strong>Narration</strong> is wrapped in{' '}
              <code>*single asterisks*</code> — it renders italic and muted.
            </p>
            <p>
              The AI auto-detects which is which and never mixes them. Your
              own messages follow the same format.
            </p>
            <p>
              Examples of what you can write as your first turn:
            </p>
            <ul>
              <li>
                <code>*I walk into the tavern and order an ale.*</code>
              </li>
              <li>
                <code>&quot;Is anyone here?&quot; I call out, hand on my holster.</code>
              </li>
              <li>
                <code>*A stranger steps off the train, suitcase in hand.*</code>
              </li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
