import { NextRequest } from 'next/server';
import { getChatComplete, RateLimitError, getProviderStatus } from '@/lib/ai-provider';
import { WORLD_BEHAVIOR_PROMPT } from '@/lib/roleplay-system';
import { normalizeInline } from '@/lib/roleplay-text';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/generate-world  { worldType: string }
 * → { behavior: string }
 *
 * Powers the tiny AI button next to "How does the world behave?" — the user
 * types only the world type, clicks the button, and the AI writes the
 * behavior description. Manual writing remains fully supported.
 */
export async function POST(req: NextRequest) {
  let body: { worldType?: string };
  try {
    body = (await req.json()) as { worldType?: string };
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const worldType = (body.worldType || '').trim();
  if (!worldType) {
    return new Response(
      JSON.stringify({ error: 'worldType is required' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  try {
    const raw = await getChatComplete(
      [
        {
          role: 'system',
          content: WORLD_BEHAVIOR_PROMPT,
        },
        {
          role: 'user',
          content: `World type: ${worldType}\n\nWrite the "How does the world behave?" description now. Plain prose only. Output only the description.`,
        },
      ],
      // UNLIMITED: no maxTokens cap — temperature 0.8 per user setting.
      { temperature: 0.8, presencePenalty: 0.3, frequencyPenalty: 0.4 },
    );

    // The textarea fill must be plain prose — strip any stray delimiters.
    const behavior = normalizeInline(raw)
      .replace(/["'*_~`]+/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s*\n\s*/g, ' ')
      .trim();

    if (!behavior) {
      return new Response(
        JSON.stringify({ error: 'The AI returned an empty description.' }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ behavior }), {
      headers: {
        'Content-Type': 'application/json',
        'X-AI-Provider': getProviderStatus().lastProvider ?? 'unknown',
      },
    });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return new Response(
        JSON.stringify({
          error: 'The AI is currently busy — please try again in a few seconds.',
          rateLimited: true,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '15',
          },
        },
      );
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: 'World generation failed', detail: message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
}
