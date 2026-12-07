import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

type Params = { params: { id: string } };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const body = await req.json();
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (typeof body.status === 'string') updates.status = body.status;
    if (typeof body.notes === 'string') updates.notes = body.notes;

    // First-response SLA (FR-LM-06): moving past New counts as first contact.
    if (typeof body.status === 'string' && body.status !== 'new') {
      const { data: current } = await supabase
        .from('leads')
        .select('first_contacted_at')
        .eq('id', params.id)
        .maybeSingle();
      if (current && !current.first_contacted_at) {
        updates.first_contacted_at = new Date().toISOString();
        updates.sla_breached = false;
      }
    }

    if (body.value !== undefined) {
      const value = body.value === null || body.value === '' ? null : Number(body.value);
      updates.value = value !== null && Number.isFinite(value) ? value : null;
    }

    const { data, error } = await supabase
      .from('leads')
      .update(updates)
      .eq('id', params.id)
      .select()
      .single();

    if (error) {
      console.error('Failed to update lead:', error.message);
      return NextResponse.json({ error: 'Failed to update lead' }, { status: 500 });
    }

    return NextResponse.json({ lead: data });
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { error } = await supabase.from('leads').delete().eq('id', params.id);

  if (error) {
    console.error('Failed to delete lead:', error.message);
    return NextResponse.json({ error: 'Failed to delete lead' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
