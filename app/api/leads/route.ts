// The Express API now owns all lead persistence.
export const dynamic = 'force-dynamic';
const gone = () => Response.json({ error: 'Use /backend/v1/leads' }, { status: 410 });
export async function GET() { return gone(); }
export async function POST() { return gone(); }
