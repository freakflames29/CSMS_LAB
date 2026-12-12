import http from 'node:http';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import { initDatabase } from './db/database.js';
import { chargerRepo } from './db/repositories.js';
import { seedDatabaseIfEmpty } from './db/seed.js';
import { openApiSpec } from './docs/openapi.js';
import { setupOcppGateway } from './ocpp/gateway.js';
import { apiRouter } from './routes/api.js';
import { ocpiRouter } from './routes/ocpi.js';

initDatabase();
const seeded = seedDatabaseIfEmpty();
chargerRepo.markAllOffline();

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, {
  customSiteTitle: 'CSMS & OCPI 2.2.1 Swagger Docs',
}));
app.get('/docs', (_req, res) => {
  res.redirect('/api-docs');
});

app.use('/api', apiRouter);
app.use('/ocpi', ocpiRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Invalid JSON request body' });
    return;
  }
  console.error('[HTTP] Unhandled server error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

const server = http.createServer(app);
const wss = setupOcppGateway(server);

const port = Number(process.env.PORT) || 8080;

server.listen(port, () => {
  console.log(
    `[CSMS] Server listening on http://localhost:${port} (seeded=${seeded})`
  );
  console.log(
    `[CSMS] OCPP WebSocket gateway active at ws://localhost:${port}/ocpp/:chargePointId`
  );
});

function shutdown(signal: string): void {
  console.log(`[CSMS] Received ${signal}, shutting down gracefully...`);
  wss.close(() => {
    server.close(() => {
      process.exit(0);
    });
    server.closeAllConnections?.();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
