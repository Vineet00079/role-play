import { getProviderStatus } from '@/lib/ai-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/ai-status
 * Live view of the SDK-only unlimited provider state — useful for
 * verifying that no quota, cap or limit exists anywhere in the pipeline.
 */
export async function GET() {
  return new Response(JSON.stringify(getProviderStatus()), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
