import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { ZodError } from 'zod';
import { requireApiKey } from './middleware/auth.js';
import leadsRouter from './routes/leads.js';
import metaWebhook from './routes/metaWebhook.js';
import jobsRouter from './routes/jobs.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet());

const origins = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
if (origins.length) app.use(cors({ origin: origins }));

// Keep the raw body: Meta signs it, and the signature must be checked against the exact bytes.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/webhooks/meta', metaWebhook);
app.use('/jobs', jobsRouter);
app.use('/v1/leads', requireApiKey, leadsRouter);

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// Express must render its own errors so a failed request cannot leave the function in a bad state.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
