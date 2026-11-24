import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { platformRouter } from './src/server/routes/platform.ts';
import { aiRouter } from './src/server/routes/ai.ts';
import { groceryRouter } from './src/server/routes/grocery.ts';
import { suppliersRouter } from './src/server/routes/suppliers.ts';
import { posRouter } from './src/server/routes/pos.ts';
import { loyaltyRouter } from './src/server/routes/loyalty.ts';
import { expiryRouter } from './src/server/routes/expiry.ts';
import { reportsRouter } from './src/server/routes/reports.ts';
import { experimentsRouter } from './src/server/routes/experiments.ts';
import { clinicQueueRouter } from './src/server/routes/clinicQueue.ts';
import { clinicAppointmentsRouter } from './src/server/routes/clinicAppointments.ts';
import { clinicSelfCheckinRouter } from './src/server/routes/clinicSelfCheckin.ts';
import { labOrdersRouter } from './src/server/routes/labOrders.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight in-memory sliding-window rate limiter for API routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function apiRateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const key = `${req.ip || 'local'}:${req.path}`;
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 120;
  const bucket = rateBuckets.get(key);

  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return next();
  }
  if (bucket.count >= maxRequests) {
    return res.status(429).json({ error: 'Rate limit exceeded. Please wait before retrying.' });
  }
  bucket.count += 1;
  return next();
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Basic security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Public health endpoint (does not leak credentials or internal DB connection strings)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'OmniFlow AI Platform',
      phase: 'Phase 1 + Grocery Catalog, Categories & Inventory Core',
      timestamp: new Date().toISOString(),
    });
  });

  // Rate-limited API routes
  app.use('/api', apiRateLimit);
  app.use('/api', platformRouter);
  app.use('/api/grocery', groceryRouter);
  app.use('/api/grocery', suppliersRouter);
  app.use('/api/grocery/pos', posRouter);
  app.use('/api/grocery/loyalty', loyaltyRouter);
  app.use('/api/grocery/expiry', expiryRouter);
  app.use('/api/grocery/reports', reportsRouter);
  app.use('/api/grocery/experiments', experimentsRouter);
  app.use('/api/clinic/queue', clinicQueueRouter);
  app.use('/api/clinic/appointments', clinicAppointmentsRouter);
  app.use('/api/clinic/self-checkin', clinicSelfCheckinRouter);
  app.use('/api/clinic/lab-orders', labOrdersRouter);
  app.use('/api/ai', aiRouter);

  // Return JSON 404 for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniFlow AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start OmniFlow AI server:', err);
  process.exit(1);
});
