import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import BankStatement from '../models/BankStatement.js';
import BankStatementLine from '../models/BankStatementLine.js';
import Payment from '../models/Payment.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { requireAuth, requireRole } from '../middleware/session.js';

const router = Router();
router.use(requireAuth, requireRole('admin','manager'), async (_req,_res,next) => {
  try { await connectDB(); next(); } catch (error) { next(error); }
});
const dateOnly = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + 'T00:00:00.000Z');
  return d.toISOString().slice(0,10) === value ? d : null;
};
const key = value => String(value || '').trim().toLowerCase().replace(/\s+/g,'');
const nairaToMinor = value => {
  const s = String(value ?? '').replace(/[₦,\s]/g,'');
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction=''] = s.split('.');
  const n = Number(whole) * 100 + Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const parseCsv = source => {
  const rows=[]; let row=[], field='', quoted=false;
  for(let i=0;i<source.length;i++){
    const ch=source[i];
    if(ch === '"'){ if(quoted && source[i+1] === '"'){field+='"';i++;} else quoted=!quoted; }
    else if(ch === ',' && !quoted){row.push(field.trim());field='';}
    else if((ch === '\n' || ch === '\r') && !quoted){ if(ch==='\r' && source[i+1]==='\n')i++;row.push(field.trim());field='';if(row.some(v=>v!==''))rows.push(row);row=[]; }
    else field+=ch;
  }
  if(quoted) throw new Error('CSV contains an unclosed quoted field');
  row.push(field.trim());if(row.some(v=>v!==''))rows.push(row);
  if(rows.length<2) throw new Error('CSV must contain a header and at least one transaction');
  const headers=rows.shift().map(v=>v.toLowerCase().replace(/[ _-]+/g,''));
  const index=name=>headers.indexOf(name);
  const dateIndex=index('date'), amountIndex=index('amount'), directionIndex=index('direction'), referenceIndex=index('reference'), descriptionIndex=index('description');
  if(dateIndex<0 || amountIndex<0 || directionIndex<0) throw new Error('CSV headers must include date, amount and direction. Reference and description are optional.');
  return rows.map((r,i)=>{
    const date=dateOnly(r[dateIndex]);
    const amountMinor=nairaToMinor(r[amountIndex]);
    const direction=String(r[directionIndex]||'').toLowerCase();
    if(!date || !amountMinor || !['credit','debit'].includes(direction)) throw new Error('Invalid CSV row '+(i+2)+': date, positive amount and credit/debit direction are required.');
    return {lineNumber:i+1,transactionDate:date,direction,amountMinor,reference:r[referenceIndex]||'',description:r[descriptionIndex]||''};
  });
};
const audit = (recordId,action,actor,before,after) => EnterpriseAudit.create({recordId,kind:'bank_statement',action,actor,before:before||null,after:after||null});

router.get('/statements', async (_req,res)=>{
  const statements=await BankStatement.find().sort({createdAt:-1}).limit(100).lean();
  res.json({statements});
});
router.post('/statements/import-csv', async (req,res)=>{
  const input=z.object({
    bankName:z.string().trim().min(2).max(120),
    accountLabel:z.string().trim().min(2).max(80),
    periodStart:z.string(),periodEnd:z.string(),
    csv:z.string().min(10).max(5_000_000),
  }).strict().safeParse(req.body);
  if(!input.success) return res.status(400).json({error:'Invalid statement import',details:input.error.issues});
  const start=dateOnly(input.data.periodStart),end=dateOnly(input.data.periodEnd);
  if(!start||!end||start>end) return res.status(400).json({error:'Invalid statement date range'});
  let lines;
  try{lines=parseCsv(input.data.csv);}catch(error){return res.status(422).json({error:error.message});}
  if(lines.some(line=>line.transactionDate<start||line.transactionDate>end)) return res.status(422).json({error:'Every transaction date must fall within the statement period'});
  const statementNumber='BST-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase();
  const statement=await BankStatement.create({statementNumber,bankName:input.data.bankName,accountLabel:input.data.accountLabel,periodStart:start,periodEnd:end,lineCount:lines.length,importedBy:req.user.id});
  try{
    await BankStatementLine.insertMany(lines.map(line=>({...line,statement:statement._id,referenceKey:key(line.reference)})),{ordered:true});
  }catch(error){await BankStatement.deleteOne({_id:statement._id});throw error;}
  await audit(statement._id,'created',req.user.id,null,{statementNumber,lineCount:lines.length});
  res.status(201).json({statement,linesImported:lines.length});
});
router.get('/statements/:id/lines',async(req,res)=>{
  if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({error:'Invalid statement id'});
  const statement=await BankStatement.findById(req.params.id).lean();
  if(!statement)return res.status(404).json({error:'Statement not found'});
  const lines=await BankStatementLine.find({statement:statement._id}).sort({lineNumber:1}).lean();
  const suggestions=await Promise.all(lines.map(async line=>{
    if(line.direction!=='credit'||line.status!=='unmatched')return {lineId:String(line._id),matches:[]};
    const from=new Date(line.transactionDate.getTime()-3*86400000),to=new Date(line.transactionDate.getTime()+3*86400000+86399999);
    const matchedLines=await BankStatementLine.find({status:'matched',matchedPayment:{$ne:null}}).select('matchedPayment').lean();
    const alreadyMatched=matchedLines.map(item=>item.matchedPayment);
    const base={amountMinor:line.amountMinor,receivedAt:{$gte:from,$lte:to},_id:{$nin:alreadyMatched}};
    const candidates=await Payment.find(base).select('receiptNumber sale amountMinor reference receivedAt').limit(20).lean();
    const ranked=candidates.map(p=>({...p,score:line.referenceKey&&key(p.reference)===line.referenceKey?100:40})).sort((a,b)=>b.score-a.score);
    return {lineId:String(line._id),matches:ranked};
  }));
  res.json({statement,lines,suggestions});
});
router.post('/statements/:id/lines/:lineId/match',async(req,res)=>{
  if(!mongoose.isValidObjectId(req.params.id)||!mongoose.isValidObjectId(req.params.lineId))return res.status(400).json({error:'Invalid id'});
  const parsed=z.object({paymentId:z.string().refine(mongoose.isValidObjectId)}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'A valid paymentId is required'});
  const statement=await BankStatement.findOne({_id:req.params.id,status:'imported'});
  if(!statement)return res.status(404).json({error:'Open statement not found'});
  const line=await BankStatementLine.findOne({_id:req.params.lineId,statement:statement._id,status:'unmatched',direction:'credit'});
  if(!line)return res.status(409).json({error:'This line is not available for matching'});
  const payment=await Payment.findById(parsed.data.paymentId);
  if(!payment)return res.status(404).json({error:'Payment not found'});
  if(payment.amountMinor!==line.amountMinor)return res.status(422).json({error:'Payment amount does not match statement amount'});
  const day=Math.abs(payment.receivedAt.getTime()-line.transactionDate.getTime())/86400000;
  if(day>3)return res.status(422).json({error:'Payment date is more than three days from the statement date'});
  if(await BankStatementLine.exists({matchedPayment:payment._id,status:'matched'}))return res.status(409).json({error:'Payment is already matched to another statement line'});
  const updated=await BankStatementLine.findOneAndUpdate({_id:line._id,status:'unmatched'},{ $set:{status:'matched',matchedPayment:payment._id,matchedBy:req.user.id,matchedAt:new Date()}},{new:true});
  if(!updated)return res.status(409).json({error:'Statement line was matched by another user'});
  await BankStatement.updateOne({_id:statement._id,status:'imported'},{$inc:{matchedCount:1}});
  await audit(statement._id,'updated',req.user.id,{lineId:String(line._id),status:'unmatched'},{lineId:String(line._id),status:'matched',paymentId:String(payment._id)});
  res.json({line:updated,statement});
});
router.post('/statements/:id/lines/:lineId/ignore',async(req,res)=>{
  if(!mongoose.isValidObjectId(req.params.id)||!mongoose.isValidObjectId(req.params.lineId))return res.status(400).json({error:'Invalid id'});
  const parsed=z.object({reason:z.string().trim().min(5).max(500)}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'A reason is required'});
  const statement=await BankStatement.findOne({_id:req.params.id,status:'imported'});
  if(!statement)return res.status(404).json({error:'Open statement not found'});
  const line=await BankStatementLine.findOneAndUpdate({_id:req.params.lineId,statement:statement._id,status:'unmatched'},{ $set:{status:'ignored',description:undefined}},{new:true});
  if(!line)return res.status(409).json({error:'Statement line is not available'});
  await audit(statement._id,'updated',req.user.id,{lineId:String(line._id),status:'unmatched'},{lineId:String(line._id),status:'ignored',reason:parsed.data.reason});
  res.json({line});
});
router.post('/statements/:id/reconcile',async(req,res)=>{
  if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({error:'Invalid statement id'});
  const statement=await BankStatement.findOne({_id:req.params.id,status:'imported'});
  if(!statement)return res.status(404).json({error:'Open statement not found'});
  const outstanding=await BankStatementLine.countDocuments({statement:statement._id,status:'unmatched'});
  if(outstanding)return res.status(409).json({error:'Every statement line must be matched or explicitly ignored before reconciliation',unmatchedLines:outstanding});
  const lines=await BankStatementLine.find({statement:statement._id,status:'matched'}).lean();
  const paymentIds=lines.map(line=>line.matchedPayment);
  const payments=await Payment.find({_id:{$in:paymentIds}}).select('_id amountMinor').lean();
  const totalMatched=payments.reduce((sum,p)=>sum+p.amountMinor,0);
  statement.status='reconciled';statement.matchedCount=lines.length;statement.reconciledBy=req.user.id;statement.reconciledAt=new Date();
  await statement.save();
  await audit(statement._id,'closed',req.user.id,{status:'imported'},{status:'reconciled',matchedCount:lines.length,totalMatchedMinor:totalMatched});
  res.json({statement,reconciledLines:lines.length,totalMatchedMinor:totalMatched});
});
export default router;
