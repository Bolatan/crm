import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { ZodError } from 'zod';
import authRouter from './routes/auth.js';
import leadsRouter from './routes/leads.js';
import captureRouter from './routes/capture.js';
import metaWebhook from './routes/metaWebhook.js';
import connectorsWebhook from './routes/connectorsWebhook.js';
import connectorsRouter from './routes/connectors.js';
import mappingsRouter from './routes/mappings.js';
import ingestionRouter from './routes/ingestion.js';
import conversationsRouter from './routes/conversations.js';
import embedRouter from './routes/embed.js';
import jobsRouter from './routes/jobs.js';
import { restoreBackendUrl } from './middleware/vercelPath.js';
import { requireAuth } from './middleware/session.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet());
const origins = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (origins.length) app.use(cors({ origin: origins, credentials: true }));

app.use(restoreBackendUrl);
app.use(express.json({ limit: '4mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.get('/health', (_req, res) => res.json({ ok: true }));

// Every router answers with and without the /backend prefix (Vercel rewrite vs. local dev).
const at = (path) => [`/backend${path}`, path];

// Public embed widget & public capture endpoint allow cross-origin embedding from customer sites.
const publicCors = cors({ origin: '*' });
app.use(at('/embed'), publicCors, (_req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, embedRouter);
app.use(at('/v1/leads/capture'), publicCors, captureRouter);

// Not behind a login: each has its own protection (signature, cron secret) or is meant to be public.
app.use(at('/webhooks/meta'), metaWebhook);
app.use(at('/webhooks'), connectorsWebhook);
app.use(at('/jobs'), jobsRouter);
app.use(at('/v1/auth'), authRouter);
app.use(at('/v1/connectors'), connectorsRouter);

// Everything else requires a signed-in user.
app.use(at('/v1/leads'), requireAuth, leadsRouter);
app.use(at('/v1/mappings'), requireAuth, mappingsRouter);
app.use(at('/v1/ingestion'), requireAuth, ingestionRouter);
app.use(at('/v1/conversations'), requireAuth, conversationsRouter);

app.use((err, _req, res, _next) => {
  if (err instanceof ZodError) return res.status(400).json({ error: 'Validation failed', details: err.issues });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
