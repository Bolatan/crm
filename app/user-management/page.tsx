'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, RefreshCw, UserPlus, Users } from 'lucide-react';
import { apiFetch, signOut } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type TeamUser = { _id: string; id?: string; name: string; email: string; role: 'admin' | 'manager' | 'rep'; active: boolean; supervisorId?: string | { _id: string; name: string; active: boolean } | null; createdAt?: string };
const supervisorIdFor = (user: TeamUser) => typeof user.supervisorId === 'string' ? user.supervisorId : user.supervisorId?._id || '';
const roleLabels: Record<TeamUser['role'], string> = { admin: 'Administrator', manager: 'Sales manager', rep: 'Sales representative' };

export default function UserManagementPage() {
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<TeamUser['role']>('rep');
  const [supervisorId, setSupervisorId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/backend/v1/users');
      const data = await response.json().catch(() => ({ error: 'The server returned an unexpected response' }));
      if (!response.ok) throw new Error(data.error || 'Unable to load team members');
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load team members');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadUsers(); }, [loadUsers]);

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/backend/v1/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, role, supervisorId: role === 'rep' ? supervisorId || null : null }),
      });
      const data = await response.json().catch(() => ({ error: 'The server returned an unexpected response' }));
      if (!response.ok) throw new Error(data.error || 'Unable to add team member');
      setName('');
      setEmail('');
      setPassword('');
      setRole('rep');
      setSupervisorId('');
      setNotice(`${data.user.name} was added to the team.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add team member');
    } finally {
      setSaving(false);
    }
  }

  async function updateUser(user: TeamUser, changes: Partial<Pick<TeamUser, 'role' | 'active' | 'supervisorId'>>) {
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`/backend/v1/users/${user._id || user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      });
      const data = await response.json().catch(() => ({ error: 'The server returned an unexpected response' }));
      if (!response.ok) throw new Error(data.error || 'Unable to update team member');
      setNotice(`${user.name}'s access was updated.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update team member');
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white"><Users className="h-5 w-5" /></div>
            <div><p className="text-sm font-semibold">OIK Investments</p><h1 className="text-xs text-slate-500">Team access</h1></div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/"><Button variant="outline" size="sm"><ArrowLeft className="mr-2 h-4 w-4" /> CRM</Button></Link>
            <Button variant="outline" size="sm" onClick={signOut}>Sign out</Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="rounded-xl border bg-white">
          <div className="flex items-center justify-between border-b px-5 py-4">
            <div><h2 className="font-semibold">Team members</h2><p className="mt-1 text-sm text-slate-500">Manage CRM access and prospect ownership roles.</p></div>
            <Button variant="outline" size="sm" onClick={() => void loadUsers()} disabled={loading} aria-label="Refresh team members"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></Button>
          </div>
          {error && <p role="alert" className="mx-5 mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="mx-5 mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
          <div className="divide-y">
            {loading ? <p className="px-5 py-8 text-sm text-slate-500">Loading team members…</p> : users.length === 0 ? <p className="px-5 py-8 text-sm text-slate-500">No team members found.</p> : users.map((user) => (
              <div key={user._id || user.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate font-medium">{user.name}</p>
                  <p className="truncate text-sm text-slate-500">{user.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={user.active ? 'outline' : 'secondary'}>{user.active ? 'Active' : 'Inactive'}</Badge>
                  <Select value={user.role} onValueChange={(value) => void updateUser(user, { role: value as TeamUser['role'] })}>
                    <SelectTrigger className="w-48" aria-label={`Role for ${user.name}`}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectGroup>{Object.entries(roleLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectGroup></SelectContent>
                  </Select>
                  {user.role === 'rep' && <Select value={supervisorIdFor(user) || 'unassigned'} onValueChange={(value) => void updateUser(user, { supervisorId: value === 'unassigned' ? null : value })}>
                    <SelectTrigger className="w-52" aria-label={`Supervisor for ${user.name}`}><SelectValue placeholder="Select supervisor" /></SelectTrigger>
                    <SelectContent><SelectGroup>
                      <SelectItem value="unassigned">No supervisor</SelectItem>
                      {users.filter((candidate) => candidate.role === 'manager' && (candidate.active || candidate._id === supervisorIdFor(user))).map((manager) => <SelectItem key={manager._id} value={manager._id}>{manager.name}{manager.active ? '' : ' (inactive)'}</SelectItem>)}
                    </SelectGroup></SelectContent>
                  </Select>}
                  <Button size="sm" variant={user.active ? 'outline' : 'default'} onClick={() => void updateUser(user, { active: !user.active })}>{user.active ? 'Deactivate' : 'Reactivate'}</Button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <aside className="h-fit rounded-xl border bg-white p-5">
          <div className="mb-5 flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100"><UserPlus className="h-4 w-4" /></span><div><h2 className="font-semibold">Add a team member</h2><p className="text-sm text-slate-500">Create an account and choose a role.</p></div></div>
          <form onSubmit={createUser} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="member-name">Full name</Label><Input id="member-name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={200} /></div>
            <div className="space-y-2"><Label htmlFor="member-email">Work email</Label><Input id="member-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={320} /></div>
            <div className="space-y-2"><Label htmlFor="member-password">Temporary password</Label><Input id="member-password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} maxLength={200} /><p className="text-xs text-slate-500">Use at least 12 characters and share it securely.</p></div>
            <div className="space-y-2"><Label htmlFor="member-role">Role</Label><Select value={role} onValueChange={(value) => { const nextRole = value as TeamUser['role']; setRole(nextRole); if (nextRole !== 'rep') setSupervisorId(''); }}><SelectTrigger id="member-role"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{Object.entries(roleLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectGroup></SelectContent></Select></div>
            {role === 'rep' && <div className="space-y-2"><Label htmlFor="member-supervisor">Sales supervisor (optional)</Label><Select value={supervisorId || 'unassigned'} onValueChange={(value) => setSupervisorId(value === 'unassigned' ? '' : value)}><SelectTrigger id="member-supervisor"><SelectValue placeholder="No supervisor" /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="unassigned">No supervisor</SelectItem>{users.filter((user) => user.role === 'manager' && user.active).map((manager) => <SelectItem key={manager._id} value={manager._id}>{manager.name}</SelectItem>)}</SelectGroup></SelectContent></Select></div>}
            <Button type="submit" className="w-full" disabled={saving}>{saving ? 'Adding…' : 'Add team member'}</Button>
          </form>
          <p className="mt-4 text-xs leading-relaxed text-slate-500">Assign each representative to an active sales manager. Managers see their own records and their assigned representatives’ performance; only administrators can manage access.</p>
        </aside>
      </div>
    </main>
  );
}
