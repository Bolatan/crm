import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { ZodError } from 'zod';
import leadsRouter from './routes/leads.js';
import captureRouter from './routes/capture.js';
import metaWebhook from './routes/metaWebhook.js';
import jobsRouter from './routes/jobs.js';

const app=express();
app.disable('x-powered-by');
app.use(helmet());
const origins=(process.env.CORS_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean);
if(origins.length)app.use(cors({origin:origins}));
app.use(express.json({limit:'1mb',verify:(req,_res,buf)=>{req.rawBody=buf;}}));
app.get('/health',(_req,res)=>res.json({ok:true}));
app.use('/backend/webhooks/meta',metaWebhook);
app.use('/backend/jobs',jobsRouter);
app.use('/backend/v1/leads/capture',captureRouter);
app.use('/backend/v1/leads',leadsRouter);
// Also retain the short paths for local development and direct API hosting.
app.use('/webhooks/meta',metaWebhook);
app.use('/jobs',jobsRouter);
app.use('/v1/leads/capture',captureRouter);
app.use('/v1/leads',leadsRouter);
app.use((err,_req,res,_next)=>{
 if(err instanceof ZodError)return res.status(400).json({error:'Validation failed',details:err.issues});
 if(err?.type==='entity.parse.failed')return res.status(400).json({error:'Invalid JSON'});
 console.error(err);res.status(500).json({error:'Internal server error'});
});
export default app;
