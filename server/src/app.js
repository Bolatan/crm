import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { ZodError } from 'zod';
import authRouter from './routes/auth.js';
import usersRouter from './routes/users.js';
import leadsRouter from './routes/leads.js';
import leadManagementRouter from './routes/leadManagement.js';
import opportunitiesRouter from './routes/opportunities.js';
import automationRouter from './routes/automation.js';
import captureRouter from './routes/capture.js';
import metaWebhook from './routes/metaWebhook.js';
import connectorsWebhook from './routes/connectorsWebhook.js';
import connectorsRouter from './routes/connectors.js';
import marketingRouter from './routes/marketing.js';
import mappingsRouter from './routes/mappings.js';
import ingestionRouter from './routes/ingestion.js';
import { reconcileRecentChats } from './services/botpressChat.js';
import botpressChatRouter, { visitorRouter as botpressVisitorRouter } from './routes/botpressChat.js';
import conversationsRouter from './routes/conversations.js';
import embedRouter from './routes/embed.js';
import jobsRouter from './routes/jobs.js';
import reportsRouter from './routes/reports.js';
import enterpriseRouter from './routes/enterprise.js';
import salesRouter from './routes/sales.js';
import accountingRouter from './routes/accounting.js';
import bankReconciliationRouter from './routes/bankReconciliation.js';
import paymentGatewayRouter from './routes/paymentGateways.js';
import propertySyncRouter from './routes/propertySync.js';
import inventoryRouter from './routes/inventory.js';
import { DomainError } from './services/domainError.js';
import portalRouter from './routes/portal.js';
import portalAccessRouter from './routes/portalAccess.js';
import { restoreBackendUrl } from './middleware/vercelPath.js';
import { requireAuth } from './middleware/session.js';
import { requireCronSecret } from './middleware/auth.js';
import { enabled } from './oik/policy.js';
import { drainMail } from './oik/mailer.js';
import { drainMarketing } from './oik/emailMarketingWorker.js';
import { runBlueprintJobs } from './oik/jobs.js';
import { controlledSocialWebhook,runSocialLeadSync } from './oik/socialLeadIntake.js';
import {runLeadAutomation} from './oik/leadAutomation.js';
import {runScheduledSocialPosts} from './oik/socialPublishing.js';
import { connectDB } from './db.js';
import oikRouter from './oik/routes.js';
import {controlledOAuthCallback} from './oik/socialConnections.js';
import oikPublic from './oik/public.js';
import {websitePropertyIntake} from './oik/websiteProperties.js';
import {websiteLeadIntake} from './oik/websiteLeadIntake.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet());
const origins = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (origins.length) app.use(cors({ origin: origins, credentials: true }));
app.use(restoreBackendUrl);
app.use(express.json({ limit: '4mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.get('/health', (_req, res) => res.json({ ok: true }));
const at = (path) => [`/backend${path}`, path];
const publicCors = cors({ origin: '*' });
// In controlled mode no old endpoint (including integrations and jobs) may bypass a gate.
app.get(at('/jobs/daily-erp-operations'), (req,res,next)=>{
 if(!enabled())return next('route');return requireCronSecret(req,res,next);
},async(req,res,next)=>{
 if(!enabled())return next('route');await connectDB();const result=await runBlueprintJobs();res.json({...result,botpress:await reconcileRecentChats()});
});
app.get(at('/jobs/oik-email-marketing'), (req,res,next)=>{
 if(!enabled())return res.status(404).json({error:'Not enabled'});return requireCronSecret(req,res,next);
},async(req,res)=>{await connectDB();res.json(await drainMarketing());});
app.get(at('/jobs/oik-email'), (req,res,next)=>{
 if(!enabled())return res.status(404).json({error:'Not enabled'});return requireCronSecret(req,res,next);
},async(req,res)=>{await connectDB();res.json(await drainMail());});
app.use(at('/v1/oik/chat/visitor'),botpressVisitorRouter);
app.use(at('/v1/oik/chat'),botpressChatRouter);
app.get(at('/v1/connectors/:provider/oauth/callback'),(req,res,next)=>enabled()?next():next('route'),requireAuth,controlledOAuthCallback);
// Controlled social lead intake is signature-verified and does not dispatch legacy automation.
app.use(at('/webhooks/meta'),controlledSocialWebhook('meta'));
app.use(at('/webhooks/linkedin'),controlledSocialWebhook('linkedin'));
app.get([...at('/jobs/oik-lead-sync'),...at('/jobs/poll-connectors')],(req,res,next)=>enabled()?requireCronSecret(req,res,next):next('route'),async(req,res)=>{await connectDB();res.json(await runSocialLeadSync());});
app.get(at('/jobs/oik-lead-automation'),(req,res,next)=>enabled()?requireCronSecret(req,res,next):res.sendStatus(404),async(req,res)=>{await connectDB();res.json(await runLeadAutomation());});
app.get(at('/jobs/oik-social-publish'),(req,res,next)=>enabled()?requireCronSecret(req,res,next):res.sendStatus(404),async(req,res)=>{await connectDB();res.json(await runScheduledSocialPosts(new Date()));});
// Signed website intake only; the rest of the legacy API remains gated.
app.post(at('/v1/oik/public/website-leads'), websiteLeadIntake);
app.post(at('/v1/oik/public/website-properties'), websitePropertyIntake);
app.post([...at('/webhooks/generic'), ...at('/webhooks/generic/:webhookKey'), ...at('/v1/leads/capture')], (req,res,next)=>{
 if(!enabled())return next('route');
 return websiteLeadIntake(req,res);
});
app.use((req,res,next)=>{
 if(!enabled())return next();
 const path=req.path.replace(/^\/backend(?=\/)/,'');
 if(/^\/v1\/(auth|oik)(\/|$)/.test(path))return next();
 if(/^\/jobs\//.test(path))return res.json({disabled:true,reason:'Legacy job disabled in OiK controlled mode'});
 return res.status(403).json({code:'OIK_WORKSPACE_REQUIRED',error:'Use the controlled OiK workspace at /oik'});
});
app.use(at('/v1/oik/public'),oikPublic);
app.use(at('/v1/oik'),oikRouter);

app.use(at('/embed'), publicCors, (_req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, embedRouter);
app.use(at('/v1/leads/capture'), publicCors, captureRouter);
app.use(at('/webhooks/meta'), metaWebhook);
app.use(at('/webhooks'), connectorsWebhook);
app.use(at('/jobs'), jobsRouter);
app.use(at('/v1/auth'), authRouter);
app.use(at('/v1/users'), requireAuth, usersRouter);
app.use(at('/v1/connectors'), connectorsRouter);
app.use(at('/v1/marketing'), requireAuth, marketingRouter);
app.use(at('/v1/leads'), requireAuth, leadsRouter);
app.use(at('/v1/lead-management'), requireAuth, leadManagementRouter);
app.use(at('/v1/opportunities'), requireAuth, opportunitiesRouter);
app.use(at('/v1/automation'), requireAuth, automationRouter);
app.use(at('/v1/mappings'), requireAuth, mappingsRouter);
app.use(at('/v1/ingestion'), requireAuth, ingestionRouter);
app.use(at('/v1/conversations'), requireAuth, conversationsRouter);
app.use(at('/v1/reports'), requireAuth, reportsRouter);
app.use(at('/v1/enterprise'), enterpriseRouter);
app.use(at('/v1/payment-gateways'), paymentGatewayRouter);
app.use(at('/v1/property-sync'), propertySyncRouter);
app.use(at('/v1/sales'), salesRouter);
app.use(at('/v1/accounting'), accountingRouter);
app.use(at('/v1/accounting/bank-reconciliation'), bankReconciliationRouter);
app.use(at('/v1/inventory'), inventoryRouter);
app.use(at('/v1/portal'), portalRouter);
app.use(at('/v1/portal-access'), portalAccessRouter);
app.use((err, _req, res, _next) => {
  if (err instanceof DomainError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err instanceof ZodError) return res.status(400).json({ error: 'Validation failed', details: err.issues });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});
export default app;
