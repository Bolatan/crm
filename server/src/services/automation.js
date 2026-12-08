import Workflow from '../models/Workflow.js';
import WorkflowRun from '../models/WorkflowRun.js';
import WorkflowTask from '../models/WorkflowTask.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import LeadActivity from '../models/LeadActivity.js';
import Conversation from '../models/Conversation.js';
import NurtureEnrollment from '../models/NurtureEnrollment.js';

const UPDATE_FIELDS = new Set(['status','owner','notes','value','territory','campaign','tags','disqualified_reason','meeting_booked']);
const TERMINAL = new Set(['converted','disqualified','won','lost']);
function httpsEndpoint(value) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  const octets = host.split('.').map(Number);
  const privateV4 = octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) && (
    octets[0] === 10 || octets[0] === 127 || octets[0] === 0 ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 169 && octets[1] === 254)
  );
  if (url.protocol !== 'https:' || url.username || url.password || host === 'localhost' || host.endsWith('.local') || privateV4 || host === '[::1]' || host.startsWith('[fc') || host.startsWith('[fd') || host.startsWith('[fe80')) {
    throw new Error('Webhook URL must be a public HTTPS endpoint.');
  }
  return url;
}

function valueAt(object, path) {
  return String(path || '').split('.').reduce((value, key) => value == null ? undefined : value[key], object);
}
function matchesCondition(lead, condition) {
  const actual = condition.field === 'meeting_booked' ? Boolean(lead.custom_fields?.meeting_booked || lead.answers?.meeting_booked) : valueAt(lead, condition.field);
  const expected = condition.value;
  switch (condition.operator) {
    case 'not_equals': return String(actual ?? '') !== String(expected ?? '');
    case 'contains': return Array.isArray(actual) ? actual.includes(expected) : String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'not_contains': return Array.isArray(actual) ? !actual.includes(expected) : !String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'greater_than': return Number(actual) > Number(expected);
    case 'less_than': return Number(actual) < Number(expected);
    case 'exists': return actual !== undefined && actual !== null && actual !== '';
    case 'not_exists': return actual === undefined || actual === null || actual === '';
    default: return String(actual ?? '') === String(expected ?? '');
  }
}
function hasConsent(lead, channel) {
  if (channel === 'email') return Boolean(lead.consent_email && lead.email);
  if (channel === 'sms') return Boolean(lead.consent_sms && lead.phone);
  if (channel === 'whatsapp') return Boolean(lead.consent_whatsapp && lead.phone);
  return false;
}
async function postMessage(lead, config, workflow) {
  const channel = config.channel || (lead.consent_email && lead.email ? 'email' : lead.consent_whatsapp && lead.phone ? 'whatsapp' : 'sms');
  if (!hasConsent(lead, channel)) return { skipped: true, message: 'No matching channel consent or contact detail; message not sent.' };
  const endpoint = config.webhookUrl || (workflow.name === 'New lead acknowledgement' ? process.env.LEAD_ACK_WEBHOOK_URL : process.env.CRM_MESSAGE_WEBHOOK_URL);
  if (!endpoint) throw new Error('Message delivery is not configured. Set LEAD_ACK_WEBHOOK_URL or CRM_MESSAGE_WEBHOOK_URL.');
  const url = httpsEndpoint(endpoint);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(process.env.CRM_MESSAGE_WEBHOOK_TOKEN ? { authorization: 'Bearer ' + process.env.CRM_MESSAGE_WEBHOOK_TOKEN } : {}) },
    body: JSON.stringify({
      event: 'crm.message.send', channel, recipient: channel === 'email' ? lead.email : lead.phone,
      subject: config.subject || 'Thank you for your enquiry',
      message: config.body || 'Thank you for contacting us. A member of our team will be in touch shortly.',
      lead: { id: String(lead._id), name: lead.name, source: lead.source },
      workflow: { id: String(workflow._id), name: workflow.name, version: workflow.version },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Message provider returned HTTP ' + response.status);
  return { message: 'Message accepted by configured delivery webhook (' + channel + ').' };
}
async function executeAction(action, lead, workflow, entityType = 'lead') {
  const config = action.config || {};
  if (action.type === 'assign') {
    let owner = config.ownerId ? await User.findOne({ _id: config.ownerId, active: true }) : null;
    if (!owner && (!config.strategy || config.strategy === 'round_robin')) {
      owner = await User.findOne({ active: true, role: { $in: ['rep','manager'] }, available: { $ne: false } }).sort({ updatedAt: 1 });
    }
    if (!owner) throw new Error('No active assignee matched this workflow action.');
    lead.owner = owner._id;
    if (entityType === 'lead') { lead.assigned_at = new Date(); lead.assignment_method = 'automation'; lead.assignment_queue = null; lead.$locals.skipAutomation = true; }
    await lead.save();
    if (entityType === 'lead') await LeadActivity.create({ lead: lead._id, type: 'automation_assigned', details: { workflow: String(workflow._id), owner: String(owner._id) } });
    return 'Assigned to ' + owner.name + '.';
  }
  if (action.type === 'update_field') {
    const allowed = entityType === 'lead' ? UPDATE_FIELDS : new Set(['value','expectedCloseDate','nextStep','account','contact','contactEmail','name']);
    if (!allowed.has(config.field)) throw new Error('Field is not permitted for automation updates.');
    if (config.field === 'owner' && config.value && !/^[a-f\\d]{24}$/i.test(String(config.value))) throw new Error('Invalid owner ID.');
    if (entityType === 'lead' && config.field === 'meeting_booked') lead.set('custom_fields.meeting_booked', config.value === true || String(config.value).toLowerCase() === 'true');
    else lead.set(config.field, config.field === 'tags' && !Array.isArray(config.value) ? [String(config.value)] : config.value);
    if (entityType === 'lead') lead.$locals.skipAutomation = true;
    await lead.save();
    if (entityType === 'lead') await LeadActivity.create({ lead: lead._id, type: 'automation_field_updated', details: { workflow: String(workflow._id), field: config.field } });
    return 'Updated ' + config.field + '.';
  }
  if (action.type === 'message') {
    if (entityType !== 'lead') return { skipped: true, message: 'Messaging is only available for leads with recorded channel consent.' };
    const result = await postMessage(lead, config, workflow);
    return result.skipped ? { skipped: true, message: result.message } : result.message;
  }
  if (action.type === 'create_task') {
    const task = await WorkflowTask.create({
      title: config.title || 'Follow up with ' + lead.name,
      description: config.description || '',
      lead: entityType === 'lead' ? lead._id : null,
      opportunity: entityType === 'opportunity' ? lead._id : null,
      assignedTo: config.assigneeId || lead.owner || null,
      dueAt: config.dueInHours ? new Date(Date.now() + Math.min(720, Math.max(1, Number(config.dueInHours))) * 3600000) : null,
      workflow: workflow._id,
    });
    return 'Created task ' + task.title + '.';
  }
  if (action.type === 'nurture_sequence') {
    if (entityType !== 'lead') throw new Error('Nurture sequences can only be started for leads.');
    if (!Array.isArray(config.steps) || !config.steps.length || config.steps.length > 20) throw new Error('A nurture sequence requires 1 to 20 steps.');
    const steps = config.steps.map((step) => ({ channel: step.channel || 'email', subject: step.subject || 'Following up on your enquiry', body: String(step.body || '').slice(0, 5000), waitHours: Math.min(8760, Math.max(0, Number(step.waitHours) || 0)) }));
    if (steps.some((step) => !step.body.trim())) throw new Error('Every nurture step requires message text.');
    const enrollment = await NurtureEnrollment.create({ workflow: workflow._id, lead: lead._id, steps, initialStatus: lead.status, nextStepAt: new Date() });
    return 'Started nurture sequence ' + String(enrollment._id) + '.';
  }
  if (action.type === 'webhook') {
    const endpoint = httpsEndpoint(config.url || '');
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.CRM_WORKFLOW_WEBHOOK_TOKEN ? { authorization: 'Bearer ' + process.env.CRM_WORKFLOW_WEBHOOK_TOKEN } : {}) },
      body: JSON.stringify({ event: 'crm.workflow.action', workflow: { id: String(workflow._id), name: workflow.name, version: workflow.version }, record: { type: entityType, id: String(lead._id), name: lead.name, email: lead.email, phone: lead.phone, status: lead.status, stage: lead.stageName } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Webhook returned HTTP ' + response.status);
    return 'Webhook delivered.';
  }
  throw new Error('Unsupported workflow action: ' + action.type);
}

export async function runWorkflow(workflow, lead, trigger, entityType = 'lead') {
  const started = Date.now();
  const run = await WorkflowRun.create({
    workflow: workflow._id, workflowName: workflow.name, version: workflow.version,
    lead: entityType === 'lead' ? lead?._id || null : null,
    opportunity: entityType === 'opportunity' ? lead?._id || null : null, trigger, status: 'running',
  });
  try {
    if (lead && workflow.conditions?.length && !workflow.conditions.every((condition) => matchesCondition(lead, condition))) {
      run.status = 'skipped'; run.steps.push({ action: 'conditions', status: 'skipped', message: 'Workflow conditions did not match.', completedAt: new Date() });
    } else {
      for (const action of workflow.actions || []) {
        try {
          const result = await executeAction(action, lead, workflow, entityType);
          const skipped = typeof result === 'object' && result?.skipped;
          run.steps.push({ action: action.type, status: skipped ? 'skipped' : 'succeeded', message: typeof result === 'string' ? result : result.message, completedAt: new Date() });
        } catch (error) {
          run.steps.push({ action: action.type, status: 'failed', message: String(error?.message || error), completedAt: new Date() });
          throw error;
        }
      }
      if (run.status !== 'skipped') {
        const actionSteps = run.steps.filter((step) => step.action !== 'conditions');
        run.status = actionSteps.length && actionSteps.every((step) => step.status === 'skipped') ? 'skipped' : 'succeeded';
      }
    }
    workflow.lastRunAt = new Date();
    await workflow.save();
  } catch (error) {
    run.status = 'failed';
    run.error = String(error?.message || error).slice(0, 2000);
  }
  run.finishedAt = new Date();
  run.durationMs = Date.now() - started;
  await run.save();
  return run;
}

export async function dispatchLeadEvent(lead, trigger, changedFields = []) {
  if (trigger === 'lead_created') {
    await Workflow.findOneAndUpdate(
      { name: 'New lead acknowledgement', 'trigger.type': 'lead_created' },
      { $setOnInsert: {
        name: 'New lead acknowledgement',
        description: 'Automatically acknowledge new leads where the contact has granted channel consent.',
        trigger: { type: 'lead_created' },
        conditions: [],
        actions: [{ type: 'message', config: { subject: 'Thank you for your enquiry', body: 'Thank you for contacting us. A member of our team will be in touch shortly.' } }],
        active: true,
        version: 1,
      } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  const workflows = await Workflow.find({ active: true, 'trigger.type': trigger }).sort({ createdAt: 1 });
  const results = [];
  for (const workflow of workflows) {
    if (trigger === 'field_changed' && workflow.trigger.field && !changedFields.includes(workflow.trigger.field)) continue;
    if (trigger === 'stage_changed' && workflow.trigger.field && !changedFields.includes(workflow.trigger.field)) continue;
    results.push(await runWorkflow(workflow, lead, trigger));
  }
  return results;
}

export async function dispatchOpportunityStageEvent(opportunity, previousStage) {
  const workflows = await Workflow.find({ active: true, 'trigger.type': 'stage_changed' }).sort({ createdAt: 1 });
  const results = [];
  for (const workflow of workflows) {
    if (workflow.trigger.field && !['stage','stageName','stage_changed'].includes(workflow.trigger.field)) continue;
    results.push(await runWorkflow(workflow, opportunity, 'stage_changed', 'opportunity'));
  }
  return results;
}

async function logNurtureStop(enrollment, lead, reason) {
  const now = new Date();
  await WorkflowRun.create({
    workflow: enrollment.workflow, workflowName: 'Nurture sequence', version: 1,
    lead: lead?._id || enrollment.lead, trigger: 'nurture_sequence_stop', status: 'skipped',
    steps: [{ action: 'nurture_sequence', status: 'skipped', message: reason, completedAt: now }],
    startedAt: now, finishedAt: now,
  });
}

export async function runNurtureSequences() {
  const due = await NurtureEnrollment.find({ status: 'active', nextStepAt: { $lte: new Date() } }).sort({ nextStepAt: 1 }).limit(100);
  let processed = 0;
  for (const enrollment of due) {
    const lead = await Lead.findById(enrollment.lead);
    if (!lead) { enrollment.status = 'stopped'; enrollment.stoppedReason = 'Lead no longer exists'; await enrollment.save(); await logNurtureStop(enrollment, null, enrollment.stoppedReason); continue; }
    if (lead.status !== enrollment.initialStatus) { enrollment.status = 'stopped'; enrollment.stoppedReason = 'Lead status changed'; await enrollment.save(); await logNurtureStop(enrollment, lead, enrollment.stoppedReason); continue; }
    const meetingBooked = Boolean(lead.custom_fields?.meeting_booked || lead.custom_fields?.meetingBooked || lead.answers?.meeting_booked || lead.answers?.meetingBooked);
    if (meetingBooked) { enrollment.status = 'stopped'; enrollment.stoppedReason = 'Meeting booked'; await enrollment.save(); await logNurtureStop(enrollment, lead, enrollment.stoppedReason); continue; }
    const replied = await Conversation.exists({ leadId: lead._id, messages: { $elemMatch: { direction: 'inbound', timestamp: { $gte: enrollment.startedAt } } } });
    if (replied) { enrollment.status = 'stopped'; enrollment.stoppedReason = 'Lead replied'; await enrollment.save(); await logNurtureStop(enrollment, lead, enrollment.stoppedReason); continue; }
    const step = enrollment.steps[enrollment.currentStep];
    if (!step) { enrollment.status = 'completed'; await enrollment.save(); continue; }
    try {
      const result = await postMessage(lead, step, { _id: enrollment.workflow, name: 'Nurture sequence', version: 1 });
      if (result.skipped) { enrollment.status = 'stopped'; enrollment.stoppedReason = result.message; }
      else {
        enrollment.currentStep += 1;
        if (enrollment.currentStep >= enrollment.steps.length) enrollment.status = 'completed';
        else enrollment.nextStepAt = new Date(Date.now() + Math.max(0, step.waitHours) * 3600000);
      }
      enrollment.lastError = null;
    } catch (error) {
      enrollment.lastError = String(error?.message || error).slice(0, 1000);
      enrollment.nextStepAt = new Date(Date.now() + 15 * 60000);
    }
    await enrollment.save();
    await WorkflowRun.create({
      workflow: enrollment.workflow, workflowName: 'Nurture sequence', version: 1, lead: lead._id,
      trigger: 'nurture_sequence_step', status: enrollment.lastError ? 'failed' : enrollment.status === 'stopped' ? 'skipped' : 'succeeded',
      error: enrollment.lastError, steps: [{ action: 'message', status: enrollment.lastError ? 'failed' : 'succeeded', message: enrollment.stoppedReason || 'Nurture step ' + enrollment.currentStep + ' processed.', completedAt: new Date() }],
      startedAt: new Date(), finishedAt: new Date(),
    });
    processed += 1;
  }
  return { processed };
}

export async function runInactivityWorkflows() {
  const workflows = await Workflow.find({ active: true, 'trigger.type': 'inactivity' });
  let processed = 0;
  for (const workflow of workflows) {
    const cutoff = new Date(Date.now() - Math.max(1, workflow.trigger.minutes || 1440) * 60000);
    const leads = await Lead.find({ status: { $nin: [...TERMINAL] }, updated_at: { $lte: cutoff } }).limit(100);
    for (const lead of leads) {
      const prior = await WorkflowRun.exists({ workflow: workflow._id, lead: lead._id, finishedAt: { $gte: lead.updated_at } });
      if (!prior) { await runWorkflow(workflow, lead, 'inactivity'); processed += 1; }
    }
  }
  return { processed };
}
