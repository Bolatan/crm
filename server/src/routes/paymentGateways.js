import {Router} from 'express';
import mongoose from 'mongoose';
import {connectDB} from '../db.js';
import Sale from '../models/Sale.js';
import PaymentIntent from '../models/PaymentIntent.js';
import {requireAuth,requireRole} from '../middleware/session.js';
import {recordSalePayment} from '../services/recordSalePayment.js';
import {sendPaymentEvent} from '../services/paymentEvents.js';
import {initializeGatewayPayment,verifyPaystackSignature,verifyFlutterwaveSignature,verifyProviderTransaction} from '../services/paymentGateways.js';

const router=Router();
router.use(async(_req,_res,next)=>{try{await connectDB();next();}catch(error){next(error);}});
router.post('/sales/:saleId/initialize',requireAuth,requireRole('admin','manager'),async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.saleId))return res.status(400).json({error:'Invalid sale id'});
 const {provider,amountMinor}=req.body||{};
 if(!['paystack','flutterwave'].includes(provider)||!Number.isSafeInteger(amountMinor)||amountMinor<=0)return res.status(400).json({error:'Choose Paystack or Flutterwave and provide a positive amount in kobo.'});
 const sale=await Sale.findOne({_id:req.params.saleId,status:'active'});
 if(!sale)return res.status(404).json({error:'Active sale not found'});
 if(!sale.installments.length)return res.status(409).json({error:'Create the payment plan before initiating payment'});
 const outstanding=sale.netPriceMinor-sale.paidMinor;
 if(amountMinor>outstanding)return res.status(422).json({error:'Payment amount exceeds the outstanding sale balance'});
 if(!sale.customerEmail)return res.status(422).json({error:'The buyer needs a valid email address before online payment can be initiated'});
 const callbackUrl=provider==='paystack'?process.env.PAYSTACK_CALLBACK_URL:process.env.FLUTTERWAVE_REDIRECT_URL;
 if(provider==='flutterwave'&&!callbackUrl)return res.status(503).json({error:'FLUTTERWAVE_REDIRECT_URL is not configured'});
 const reference='OIK-'+provider.toUpperCase()+'-'+new mongoose.Types.ObjectId().toString().toUpperCase();
 const intent=await PaymentIntent.create({provider,sale:sale._id,lead:sale.lead,amountMinor,reference,createdBy:req.user.id});
 try{
  const result=await initializeGatewayPayment({provider,reference,amountMinor,email:sale.customerEmail,name:sale.customerName,phone:sale.customerPhone,callbackUrl});
  intent.authorizationUrl=result.authorizationUrl;intent.providerTransactionId=result.providerTransactionId;intent.rawResponse=result.rawResponse;await intent.save();
  res.status(201).json({intent:{id:String(intent._id),provider:intent.provider,reference:intent.reference,amountMinor:intent.amountMinor,authorizationUrl:intent.authorizationUrl,status:intent.status}});
 }catch(error){intent.status='failed';intent.rawResponse={error:error.message};await intent.save();res.status(502).json({error:error.message});}
});
router.post('/webhooks/paystack',async(req,res)=>{
 if(!verifyPaystackSignature(req.rawBody,req.get('x-paystack-signature')))return res.status(401).json({error:'Invalid Paystack signature'});
 if(req.body?.event!=='charge.success')return res.json({received:true,ignored:true});
 const reference=req.body?.data?.reference;
 if(!reference)return res.status(400).json({error:'Missing transaction reference'});
 const intent=await PaymentIntent.findOne({provider:'paystack',reference});
 if(!intent)return res.status(404).json({error:'Payment intent not found'});
 if(intent.status==='succeeded')return res.json({received:true,alreadyProcessed:true});
 const verified=await verifyProviderTransaction({provider:'paystack',reference});
 if(!verified.success||verified.amountMinor!==intent.amountMinor||verified.currency!=='NGN'||verified.reference!==reference)return res.status(422).json({error:'Provider verification did not match the expected amount, currency and reference'});
 const {payment,sale}=await recordSalePayment({saleId:intent.sale,amountMinor:intent.amountMinor,method:'online',reference,receivedAt:new Date(),recordedBy:intent.createdBy,gatewayProvider:'paystack',gatewayReference:verified.transactionId,paymentIntentId:intent._id,sourceType:'gateway'});
 void sendPaymentEvent('payment.received',{receiptNumber:payment.receiptNumber,saleNumber:sale.saleNumber,amountMinor:payment.amountMinor,balanceAfterMinor:payment.balanceAfterMinor,buyer:{name:sale.customerName,email:sale.customerEmail,phone:sale.customerPhone}});
 res.json({received:true,receiptNumber:payment.receiptNumber});
});
router.post('/webhooks/flutterwave',async(req,res)=>{
 if(!verifyFlutterwaveSignature(req.get('verif-hash')))return res.status(401).json({error:'Invalid Flutterwave webhook signature'});
 const data=req.body?.data||{};
 if(req.body?.event!=='charge.completed'||data.status!=='successful')return res.json({received:true,ignored:true});
 const reference=data.tx_ref;if(!reference)return res.status(400).json({error:'Missing transaction reference'});
 const intent=await PaymentIntent.findOne({provider:'flutterwave',reference});
 if(!intent)return res.status(404).json({error:'Payment intent not found'});
 if(intent.status==='succeeded')return res.json({received:true,alreadyProcessed:true});
 const verified=await verifyProviderTransaction({provider:'flutterwave',reference,transactionId:data.id});
 if(!verified.success||verified.amountMinor!==intent.amountMinor||verified.currency!=='NGN'||verified.reference!==reference)return res.status(422).json({error:'Provider verification did not match the expected amount, currency and reference'});
 const {payment,sale}=await recordSalePayment({saleId:intent.sale,amountMinor:intent.amountMinor,method:'online',reference,receivedAt:new Date(),recordedBy:intent.createdBy,gatewayProvider:'flutterwave',gatewayReference:verified.transactionId,paymentIntentId:intent._id,sourceType:'gateway'});
 void sendPaymentEvent('payment.received',{receiptNumber:payment.receiptNumber,saleNumber:sale.saleNumber,amountMinor:payment.amountMinor,balanceAfterMinor:payment.balanceAfterMinor,buyer:{name:sale.customerName,email:sale.customerEmail,phone:sale.customerPhone}});
 res.json({received:true,receiptNumber:payment.receiptNumber});
});
export default router;
