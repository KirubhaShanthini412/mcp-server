import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerDbNexusTools, ToolContext } from './mcpTools.service.js';

export interface DbNexusMcpServerHandle {
  server: McpServer;
  setRequestContext: (ctx: Partial<ToolContext>) => void;
}

export function createDbNexusMcpServer(defaultContext: Partial<ToolContext> = {}): DbNexusMcpServerHandle {
  let requestContext: ToolContext = {
    clientName: defaultContext.clientName || '',
    bearerToken: defaultContext.bearerToken || '',
    jwtUser: defaultContext.jwtUser ?? null,
  };

  const server = new McpServer({
    name: 'dbnexus-mcp-server',
    version: '1.0.0',
  });

  registerDbNexusTools(server, () => ({
    ...requestContext,
    clientName: requestContext.clientName || server.server.getClientVersion()?.name || '',
  }));

  return {
    server,
    setRequestContext(ctx: Partial<ToolContext>) {
      requestContext = {
        ...requestContext,
        ...ctx,
      };
    },
  };
}
