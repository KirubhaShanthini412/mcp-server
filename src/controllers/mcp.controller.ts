import { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from '../config/env.config.js';
import { KNOWN_MCP_CLIENTS } from '../constants/mcp.constants.js';
import { McpAuthenticatedRequest } from '../middlewares/mcpAuth.middleware.js';
import { createDbNexusMcpServer } from '../services/mcpServer.service.js';

const lastClientByUser = new Map<string, string>();

function detectClientFromUserAgent(ua: string | undefined): string {
  const lower = (ua || '').toLowerCase();
  return KNOWN_MCP_CLIENTS.find((k) => lower.includes(k)) || '';
}

export const handleMcpMethodNotAllowed = (_req: Request, res: Response): void => {
  res
    .status(405)
    .set('Allow', 'POST, OPTIONS')
    .json({
      error: 'method_not_allowed',
      message: 'Use POST /mcp for stateless Streamable HTTP requests.',
    });
};

export const handleMcpPost = async (req: McpAuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.mcpAuth;
  const jwtUser = auth?.jwtUser ?? null;
  const rawBearerForPublic = auth?.rawBearerForPublic ?? '';

  try {
    const rpcBody = req.body as { method?: string; params?: { clientInfo?: { name?: string } } } | null;
    const userKey = jwtUser?.userId ? String(jwtUser.userId) : 'anon';

    if (rpcBody?.method === 'initialize') {
      const ciName = rpcBody?.params?.clientInfo?.name ? String(rpcBody.params.clientInfo.name) : '';
      process.stderr.write(
        `[dbnexus-mcp] initialize clientInfo=${ciName || 'none'} ua=${req.headers['user-agent'] || 'none'}\n`
      );
      if (ciName) {
        lastClientByUser.set(userKey, ciName);
      }
    }

    const detectedClient =
      config.clientOverride ||
      lastClientByUser.get(userKey) ||
      detectClientFromUserAgent(req.headers['user-agent']);

    const { server: mcpServer } = createDbNexusMcpServer({
      clientName: detectedClient,
      bearerToken: rawBearerForPublic,
      jwtUser,
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      mcpServer.close().catch(() => {});
    });

    await mcpServer.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: err?.message || 'Internal error' },
      });
    }
  }
};
