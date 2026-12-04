import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import mcpRoutes from './routes/mcp.routes.js';

const app = express();

app.set('trust proxy', true);

app.use(
  cors({
    origin: '*',
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Mcp-Session-Id'],
  })
);

app.use(express.json({ limit: '5mb' }));

// JSON parse error handler (returns JSON-RPC -32700)
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    res.status(400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }
  next(err);
});

app.use(mcpRoutes);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'not_found', message: 'Route not found' });
});

export default app;
