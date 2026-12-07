import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status');
  const search = searchParams.get('search');

  let query = supabase
    .from('leads')
    .select('*')
    .order('created_at', { ascending: false });

  if (status) query = query.eq('status', status);
  if (search) {
    const safe = search.replace(/[%_,()]/g, ' ').trim();
    if (safe) {
      query = query.or(`name.ilike.%${safe}%,email.ilike.%${safe}%`);
    }
  }

  const { data, error } = await query;

  if (error) {
    console.error('Failed to list leads:', error.message);
    return NextResponse.json({ error: 'Failed to load leads' }, { status: 500 });
  }

  return NextResponse.json({ leads: data ?? [] });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    const value =
      body.value === null || body.value === undefined || body.value === ''
        ? null
        : Number(body.value);

    const { data, error } = await supabase
      .from('leads')
      .insert({
        name,
        email: body.email?.trim() || null,
        phone: body.phone?.trim() || null,
        message: body.message?.trim() || null,
        source: body.source || 'manual',
        campaign: body.campaign?.trim() || null,
        status: body.status || 'new',
        value: value !== null && Number.isFinite(value) ? value : null,
      })
      .select()
      .single();

    if (error) {
      console.error('Failed to create lead:', error.message);
      return NextResponse.json({ error: 'Failed to create lead' }, { status: 500 });
    }

    return NextResponse.json({ lead: data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
}
