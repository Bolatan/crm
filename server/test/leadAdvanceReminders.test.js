import test from 'node:test';
import assert from 'node:assert/strict';
import {followupDue,followupReminder,followupReminderCutoff,followupStillRelevant} from '../src/oik/leadAutomationRules.js';
const now=new Date('2026-12-22T08:00:00Z');
const lead={owner:'a',status:'new',custom_fields:{nextAction:'Call',nextActionDate:'2026-12-23T08:30:00.000Z',nextActionTime:'09:30'}};
test('daily worker detects upcoming follow-ups across the next 24 hours plus a one-hour buffer',()=>{
 assert.equal(followupReminderCutoff(now).toISOString(),'2026-12-23T09:00:00.000Z');
 assert.equal(followupDue(lead,now),null);
 assert.equal(followupReminder(lead,now).dueAt,lead.custom_fields.nextActionDate);
 assert.equal(followupReminder({...lead,custom_fields:{...lead.custom_fields,nextActionDate:'2026-12-23T09:00:01.000Z'}},now),null);
 assert.ok(followupReminder({...lead,custom_fields:{...lead.custom_fields,nextActionDate:'2026-12-22T07:00:00.000Z'}},now));
});
test('upcoming queued reminders remain deliverable before the due time but stale ones do not',()=>{
 const job={recipientId:'a',reminder:followupReminder(lead,now)};
 assert.equal(followupStillRelevant(lead,job,now),true);
 for(const modified of [{...lead,owner:'b'},{...lead,status:'converted'},{...lead,deletedAt:now},{...lead,custom_fields:{...lead.custom_fields,nextAction:'Email'}},{...lead,custom_fields:{...lead.custom_fields,nextActionDate:'2026-12-24T08:30:00.000Z'}}])assert.equal(followupStillRelevant(modified,job,now),false);
});
