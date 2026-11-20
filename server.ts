import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { platformRouter } from './src/server/routes/platform.ts';
import { aiRouter } from './src/server/routes/ai.ts';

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
      phase: 'Phase 1 — Multi-Tenant Core, Auth, Cloud SQL & Governance',
      timestamp: new Date().toISOString(),
    });
  });

  // Rate-limited API routes
  app.use('/api', apiRateLimit);
  app.use('/api', platformRouter);
  app.use('/api/ai', aiRouter);

  // Return JSON 404 for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniFlow AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start OmniFlow AI server:', err);
  process.exit(1);
});
