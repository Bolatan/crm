import test from 'node:test';
import assert from 'node:assert/strict';
import { enterpriseEditProblem, prepareEnterpriseEdit, applyEnterpriseEdit } from '../src/services/enterpriseEdit.js';

const record = (kind, status, details = {}, more = {}) => ({ kind, status, details, amountMinor: 10000, paidMinor: 0, ...more });

test('allow edits for new legacy records and preserve role and workflow locks', () => {
  const states = { estate: 'active', property_unit: 'available', invoice: 'draft', contract: 'draft', commission: 'pending', legal_document: 'pending', development_project: 'active', agro_investment: 'active', procurement: 'requested', employee: 'active', rental: 'current' };
  for (const [kind, status] of Object.entries(states)) {
    const row = record(kind, status, kind === 'property_unit' ? { availability: 'available' } : {});
    assert.equal(enterpriseEditProblem(row, 'admin'), null, kind);
    assert.equal(enterpriseEditProblem(row, 'manager') === null, kind !== 'employee', kind);
    assert.ok(enterpriseEditProblem(row, 'rep'));
    assert.ok(enterpriseEditProblem({ ...row, deletedAt: new Date() }, 'admin'));
  }
  for (const [kind, status] of [['invoice','issued'],['invoice','paid'],['contract','signed'],['commission','approved'],['commission','paid'],['legal_document','verified'],['procurement','ordered'],['property_unit','reserved'],['rental','overdue'],['receipt','recorded'],['refund','issued']]) assert.ok(enterpriseEditProblem(record(kind,status), 'admin'), kind+status);
  assert.ok(enterpriseEditProblem(record('invoice','draft',{}, {paidMinor:1}), 'admin'));
  assert.ok(enterpriseEditProblem(record('invoice','draft',{schedule:[{paidMinor:50}]}), 'admin'));
  assert.ok(enterpriseEditProblem(record('commission','pending',{payoutStatus:'paid'}), 'admin'));
  assert.ok(enterpriseEditProblem(record('property_unit','available',{availability:'reserved'}), 'admin'));
  assert.ok(enterpriseEditProblem(record('property_unit','available',{availability:'available',estateId:'controlled'}), 'admin'));
  assert.ok(enterpriseEditProblem(record('estate','active',{ownerId:'controlled'}), 'admin'));
});
test('reject status, paid balance, approval flags, stock price and unknown field injection', () => {
  const unit = record('property_unit','available',{availability:'available',priceMinor:10000,unitNumber:'A1'});
  const validated = prepareEnterpriseEdit(unit, {estateName:'Estate', unitNumber:'A1', assetType:'plot',areaSqm:500});
  assert.equal(validated.priceMinor, 10000);
  assert.equal(validated.availability, 'available');
  for (const payload of [{priceMinor:1},{availability:'sold'},{reservation:{}},{paidMinor:0},{status:'sold'},{unknown:'field'},{'details.priceMinor':1}]) assert.throws(() => prepareEnterpriseEdit(unit,payload), /cannot be edited/);
  assert.throws(() => prepareEnterpriseEdit(record('legal_document','pending'),{verificationStatus:'verified'}), /cannot be edited/);
  assert.throws(() => prepareEnterpriseEdit(record('commission','pending'),{payoutStatus:'paid'}), /cannot be edited/);
  assert.throws(() => prepareEnterpriseEdit(record('invoice','draft'),{schedule:[]}), /cannot be edited/);
});
test('editing only form fields clears blank optional data and preserves unrelated workflow data', () => {
  const unit = record('property_unit','available',{estateName:'Estate',unitNumber:'A1',assetType:'plot',areaSqm:400,bedrooms:1,availability:'available',priceMinor:10000,webId:'existing'});
  const next = applyEnterpriseEdit(unit,{estateName:'Estate',unitNumber:'A1',assetType:'plot',areaSqm:450,priceMinor:10000,availability:'available'});
  assert.equal(next.details.areaSqm,450);
  assert.equal(next.details.bedrooms,undefined);
  assert.equal(next.details.priceMinor,10000);
  assert.equal(next.details.availability,'available');
  assert.equal(next.details.webId,'existing');
  assert.equal(next.amountMinor,10000);
  assert.equal(unit.details.areaSqm,400);
  const contract = record('contract','draft',{status:'draft',propertyUnitId:'unit',opportunityId:'opp',customerName:'Before'});
  const change = applyEnterpriseEdit(contract,{customerName:'After',contractType:'lease',status:'draft'});
  assert.equal(change.details.propertyUnitId,'unit');
  assert.equal(change.details.opportunityId,'opp');
  assert.equal(change.details.status,'draft');
});
test('draft invoice edits recalculate tax, multi-line totals and unpaid installments', () => {
  const invoice = record('invoice','draft',{taxBasisPoints:100,linkedInternalRef:'unchanged'});
  const edited = applyEnterpriseEdit(invoice, {
    invoiceNumber:'INV-1',customerName:'Buyer',issueDate:'2026-12-16',dueDate:'2027-01-16',
    lines:[{description:'Plot',quantity:2,unitPriceMinor:10000},{description:'Fee',quantity:1,unitPriceMinor:5000}],
    discountMinor:1000,vatBasisPoints:750,withholdingTaxBasisPoints:500,initialDepositMinor:1000,installmentCount:3,intervalDays:30,
  });
  assert.equal(edited.amountMinor,24600);
  assert.equal(edited.details.vatMinor,1800);
  assert.equal(edited.details.withholdingTaxMinor,1200);
  assert.equal(edited.details.schedule.reduce((sum,row)=>sum+row.amountMinor,0),24600);
  assert.equal(edited.details.schedule.every(row=>row.paidMinor===0),true);
  assert.equal(edited.details.lines.length,2);
  assert.equal(edited.details.taxBasisPoints,undefined);
  assert.equal(edited.details.linkedInternalRef,'unchanged');
  assert.throws(()=>applyEnterpriseEdit(invoice,{...edited.details,initialDepositMinor:999999}),/Deposit/);
});
test('other money values are server-derived, not taken from the caller',()=>{
  assert.equal(applyEnterpriseEdit(record('commission','pending'),{basisMinor:50000,rateBasisPoints:750}).amountMinor,3750);
  assert.equal(applyEnterpriseEdit(record('procurement','requested'),{quantity:2.5,unitPriceMinor:1000}).amountMinor,2500);
  assert.equal(applyEnterpriseEdit(record('employee','active'),{grossPayMinor:200000}).amountMinor,200000);
  assert.equal(applyEnterpriseEdit(record('rental','current'),{monthlyRentMinor:250000}).amountMinor,250000);
  assert.throws(()=>applyEnterpriseEdit(record('procurement','requested'),{quantity:100000,unitPriceMinor:Number.MAX_SAFE_INTEGER}),/supported range/);
});
