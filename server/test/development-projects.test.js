import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

process.env.JWT_SECRET = 'x'.repeat(40);
globalThis.__crmMongo = { conn: {}, promise: null };

const { default: app } = await import('../src/app.js');
const { default: EnterpriseRecord } = await import('../src/models/EnterpriseRecord.js');
const { default: EnterpriseAudit } = await import('../src/models/EnterpriseAudit.js');
const { default: User } = await import('../src/models/User.js');

const oid = () => new mongoose.Types.ObjectId();
const ids = { admin: oid(), manager: oid(), rep: oid(), owner: oid() };
const query = (value) => {
  const result = { select: () => result, lean: () => result, sort: () => result, limit: () => result, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return result;
};
const token = (role) => jwt.sign({ role }, process.env.JWT_SECRET, { subject: String(ids[role]), algorithm: 'HS256', expiresIn: 600 });

let server;
let base;
let project;
let task;
let tasks;
let audits;
let progressUpdates;
let unresolvedDependencies;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  project = { _id: oid(), kind: 'development_project', title: 'Cedar Grove Phase 1', details: { budgetMinor: 5000000, spentMinor: 0 }, createdBy: ids.manager, updatedBy: ids.manager };
  task = null;
  tasks = [];
  audits = [];
  progressUpdates = [];
  unresolvedDependencies = 0;
  EnterpriseRecord.findOne = (filter) => query(filter?.kind === 'development_project' ? project : filter?.kind === 'development_task' ? task : null);
  EnterpriseRecord.find = (filter) => query(filter?.kind === 'development_task' ? tasks : []);
  EnterpriseRecord.create = async (input) => {
    const record = { ...input, _id: oid(), createdAt: new Date(), updatedAt: new Date() };
    if (record.kind === 'development_task') {
      task = record;
      tasks.push(record);
    }
    return record;
  };
  EnterpriseRecord.findOneAndUpdate = (filter, update) => {
    if (!task || String(filter._id) !== String(task._id) || filter.status !== task.status) return query(null);
    task.status = update.$set.status;
    task.details.completedAt = update.$set['details.completedAt'];
    if (update.$set['details.statusNote']) task.details.statusNote = update.$set['details.statusNote'];
    return query(task);
  };
  EnterpriseRecord.countDocuments = async () => unresolvedDependencies;
  EnterpriseRecord.updateOne = async (filter, update) => {
    progressUpdates.push({ filter, update });
    return { modifiedCount: 1 };
  };
  EnterpriseAudit.create = async (entry) => { audits.push(entry); return entry; };
  User.exists = async (filter) => String(filter._id) === String(ids.owner) && filter.active === true;
});

async function call(method, path, role, body) {
  return fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: `crm_session=${token(role)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('project tasks are manager-controlled, linked to a project and auditable', async () => {
  const path = `/v1/enterprise-operations/development-projects/${project._id}/tasks`;
  const body = { title: 'Survey the west boundary', ownerId: String(ids.owner), dueAt: '2027-02-01', description: 'Confirm the boundary markers.' };
  assert.equal((await call('POST', path, 'rep', body)).status, 403);

  const response = await call('POST', path, 'manager', body);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.record.kind, 'development_task');
  assert.equal(result.record.status, 'pending');
  assert.equal(String(result.record.details.projectId), String(project._id));
  assert.equal(String(result.record.details.ownerId), String(ids.owner));
  assert.equal(audits[0].action, 'project_task_created');

  const list = await call('GET', path, 'manager');
  assert.equal(list.status, 200);
  assert.equal((await list.json()).records.length, 1);
});

test('project tasks respect dependencies and update project progress on completion', async () => {
  task = { _id: oid(), kind: 'development_task', title: 'Pour foundation', status: 'in_progress', details: { projectId: project._id, dependsOn: [oid()], completedAt: null }, createdBy: ids.manager, updatedBy: ids.manager };
  tasks = [task];
  const path = `/v1/enterprise-operations/development-tasks/${task._id}/status`;
  unresolvedDependencies = 1;
  const blocked = await call('PATCH', path, 'manager', { status: 'completed' });
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).error, /dependencies/);
  assert.equal(task.status, 'in_progress');

  unresolvedDependencies = 0;
  const completed = await call('PATCH', path, 'manager', { status: 'completed', note: 'Inspection passed.' });
  assert.equal(completed.status, 200);
  const result = await completed.json();
  assert.equal(result.projectProgressPercent, 100);
  assert.equal(task.status, 'completed');
  assert.equal(progressUpdates.at(-1).update.$set['details.progressPercent'], 100);
  assert.equal(audits.at(-1).action, 'project_task_status_changed');
});

test('project progress notes are validated and persisted', async () => {
  const path = `/v1/enterprise-operations/development-projects/${project._id}/progress`;
  const invalid = await call('POST', path, 'manager', { note: 'x', progressPercent: 110 });
  assert.equal(invalid.status, 400);

  const response = await call('POST', path, 'manager', { note: 'Drainage works reached the north section.', reportedAt: '2027-01-15', progressPercent: 35 });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.record.kind, 'development_progress');
  assert.equal(result.record.details.reportedProgressPercent, 35);
  assert.equal(progressUpdates.length, 0);
  assert.equal(audits.at(-1).action, 'project_progress_logged');
});
