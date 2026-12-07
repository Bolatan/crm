export const dynamic = 'force-dynamic';
const gone = () => Response.json({ error: 'Use /backend/v1/leads/:id' }, { status: 410 });
export async function PATCH() { return gone(); }
export async function DELETE() { return gone(); }
