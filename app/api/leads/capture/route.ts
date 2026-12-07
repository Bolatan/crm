export const dynamic = 'force-dynamic';
export async function POST() {
  return Response.json({ error: 'Use /backend/v1/leads/capture' }, { status: 410 });
}
