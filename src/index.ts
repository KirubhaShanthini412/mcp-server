#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import app from './app.js';
import { config } from './config/env.config.js';
import { createDbNexusMcpServer } from './services/mcpServer.service.js';

async function startStdioServer(): Promise<void> {
  const { server } = createDbNexusMcpServer({ clientName: config.clientOverride });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function startHttpServer(): void {
  app.listen(config.port, () => {
    const endpoint = config.publicUrl ? `${config.publicUrl}/mcp` : `port ${config.port} (/mcp)`;
    process.stderr.write(`[dbnexus-mcp] Express HTTP MCP server listening on ${endpoint}\n`);
  });
}

if (config.transport === 'http') {
  startHttpServer();
} else {
  startStdioServer().catch((err) => {
    process.stderr.write(`[dbnexus-mcp] Fatal stdio error: ${err?.stack || err}\n`);
    process.exit(1);
  });
}
