import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  buildLoginUrl,
  clearSavedToken,
  JwtUser,
  loadExplicitSavedToken,
  openBrowser,
  resolveRequestToken,
  saveToken,
} from './auth.service.js';
import { dbNexusApi, DbNexusApiError } from './dbNexusApi.service.js';

export interface ToolContext {
  clientName?: string;
  bearerToken?: string;
  jwtUser?: JwtUser | null;
}

export interface ToolResult {
  [x: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

const layoutSchema = z
  .object({
    tables: z
      .array(
        z.object({
          name: z.string(),
          posx: z.number().optional(),
          posy: z.number().optional(),
          color: z.string().optional(),
          columns: z
            .array(
              z.object({
                name: z.string(),
                type: z.string(),
                constraint: z.string().optional(),
              })
            )
            .optional(),
        })
      )
      .optional(),
    relations: z
      .array(
        z.object({
          from: z.string().describe('Source table.column'),
          to: z.string().describe('Target table.column'),
          color: z.string().optional(),
        })
      )
      .optional(),
    tableGroup: z
      .array(
        z.object({
          name: z.string(),
          color: z.string().optional(),
          posx: z.number().optional(),
          posy: z.number().optional(),
          isExpanded: z.boolean().optional(),
          tables: z.array(z.string()),
        })
      )
      .optional(),
    diagramProperties: z
      .array(
        z.object({
          zoomLevel: z.number().optional(),
          isGridView: z.boolean().optional(),
          isAllFields: z.boolean().optional(),
          isKeyOnly: z.boolean().optional(),
          isColumnNameOnly: z.boolean().optional(),
          isStraightLine: z.boolean().optional(),
          isSmoothLine: z.boolean().optional(),
        })
      )
      .optional(),
    diagramNotes: z
      .array(
        z.object({
          Notes_name: z.string().optional(),
          text: z.string().optional(),
          posx: z.number().optional(),
          posy: z.number().optional(),
          width: z.number().optional(),
          height: z.number().optional(),
          color: z.string().optional(),
          textColor: z.string().optional(),
        })
      )
      .optional(),
  })
  .passthrough()
  .optional()
  .describe('Optional visual canvas layout and diagram elements.');

function textResult(text: string, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {}),
  };
}

function authRequiredResult(clientName: string | undefined, reason?: string): ToolResult {
  const loginUrl = buildLoginUrl(clientName);
  const opened = openBrowser(loginUrl);
  return textResult(
    [
      reason || 'dbNexus authentication is required.',
      '',
      opened
        ? `Opened your browser to: ${loginUrl}`
        : `Please open this URL in your browser to authorize dbNexus: ${loginUrl}`,
      '',
      'Steps:',
      '1. Sign in with your email/password or Google/LinkedIn SSO.',
      '2. You will be redirected to /get-oauth where your OAuth token is generated.',
      '3. Copy the token and paste it here (or run set_auth_token with the token).',
    ].join('\n'),
    true
  );
}

function extractNormalizedLayout(args: Record<string, any>): Record<string, unknown> | undefined {
  let layout = args.layout;
  if (typeof layout === 'string') {
    try {
      layout = JSON.parse(layout);
    } catch {
      layout = undefined;
    }
  }
  const topGroups = args.tableGroup || args.tableGroups;
  const topNotes = args.diagramNotes || args.notes;
  if (topGroups || topNotes) {
    layout = {
      ...(layout && typeof layout === 'object' ? layout : {}),
      ...(topGroups ? { tableGroup: topGroups } : {}),
      ...(topNotes ? { diagramNotes: topNotes } : {}),
    };
  }
  return layout as Record<string, unknown> | undefined;
}

export async function handleToolCall(
  name: string,
  args: Record<string, any> = {},
  context: ToolContext = {}
): Promise<ToolResult> {
  const clientName = context.clientName || '';

  if (name === 'authorize') {
    const resolvedClient = (typeof args.client === 'string' && args.client.trim()) || clientName;
    const loginUrl = buildLoginUrl(resolvedClient);
    const shouldOpen = args.openBrowser !== false;
    const opened = shouldOpen ? openBrowser(loginUrl) : false;
    return textResult(
      [
        opened
          ? `Opened dbNexus authorization page in your browser: ${loginUrl}`
          : `Open this URL to authorize dbNexus: ${loginUrl}`,
        '',
        'After signing in, copy the OAuth token from /get-oauth and pass it to set_auth_token.',
      ].join('\n')
    );
  }

  if (name === 'set_auth_token') {
    const rawToken = typeof args.token === 'string' ? args.token.trim() : '';
    if (!rawToken) {
      return textResult('token is required.', true);
    }
    try {
      const check = await dbNexusApi.listDiagrams(rawToken);
      let tokenEmail = '';
      if (rawToken.startsWith('mcp_') && rawToken.slice(4).includes('.')) {
        try {
          const payloadPart = rawToken.slice(4).split('.')[1];
          const padded = payloadPart.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((payloadPart.length + 3) % 4);
          const decoded = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as { email?: string };
          tokenEmail = decoded?.email || '';
        } catch {
          // ignore decode error
        }
      }
      saveToken(rawToken, {
        clientName,
        email: tokenEmail,
        ...(context.jwtUser?.jti ? { overriddenOAuthJti: context.jwtUser.jti } : {}),
      });
      const count = Array.isArray(check?.data) ? check.data.length : 0;
      return textResult(
        `OAuth token verified${tokenEmail ? ` for ${tokenEmail}` : ''} and saved successfully. Found ${count} diagram(s) for your account.`
      );
    } catch (err: any) {
      if (err instanceof DbNexusApiError) {
        return textResult(`Token validation failed (${err.status}): ${err.message}`, true);
      }
      return textResult(`Token validation failed: ${err?.message || String(err)}`, true);
    }
  }

  if (name === 'logout') {
    clearSavedToken();
    return textResult('Cleared the locally saved dbNexus OAuth token.');
  }

  const explicitSavedToken = loadExplicitSavedToken(context.jwtUser?.jti);

  if (context.jwtUser && !explicitSavedToken) {
    const { userId, scopes = [] } = context.jwtUser;
    try {
      if (name === 'list_diagrams') {
        if (scopes.length > 0 && !scopes.includes('diagram:list')) {
          return textResult('Insufficient scope: diagram:list is required.', true);
        }
        const response = await dbNexusApi.listDiagramsInternal(userId, {
          search: args.search,
          page: args.page,
          limit: args.limit,
        });
        return textResult(JSON.stringify(response));
      }
      if (name === 'get_diagram') {
        if (scopes.length > 0 && !scopes.includes('diagram:read')) {
          return textResult('Insufficient scope: diagram:read is required.', true);
        }
        const targetId = args.diagramId ?? args.diagram_id;
        const response = await dbNexusApi.getDiagramInternal(userId, targetId);
        return textResult(JSON.stringify(response));
      }
      if (name === 'create_diagram') {
        if (scopes.length > 0 && !scopes.includes('diagram:create')) {
          return textResult('Insufficient scope: diagram:create is required.', true);
        }
        const layout = extractNormalizedLayout(args);
        const dbmlVal = args.diagramDbml ?? args.dbml_code;
        const payload = {
          name: args.name,
          ...(args.workspaceId !== undefined ? { workspaceId: args.workspaceId } : {}),
          ...(dbmlVal !== undefined ? { diagramDbml: dbmlVal } : {}),
          ...(layout !== undefined ? { layout } : {}),
        };
        const response = await dbNexusApi.createDiagramInternal(userId, payload);
        return textResult(JSON.stringify(response));
      }
      if (name === 'update_diagram') {
        if (scopes.length > 0 && !scopes.includes('diagram:update')) {
          return textResult('Insufficient scope: diagram:update is required.', true);
        }
        const layout = extractNormalizedLayout(args);
        const targetId = args.diagramId ?? args.diagram_id;
        const dbmlVal = args.diagramDbml ?? args.dbml_code;
        const payload = {
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(dbmlVal !== undefined ? { diagramDbml: dbmlVal } : {}),
          ...(layout !== undefined ? { layout } : {}),
        };
        const response = await dbNexusApi.updateDiagramInternal(userId, targetId, payload);
        return textResult(JSON.stringify(response));
      }
      if (name === 'delete_diagram') {
        if (scopes.length > 0 && !scopes.includes('diagram:delete')) {
          return textResult('Insufficient scope: diagram:delete is required.', true);
        }
        const targetId = args.diagramId ?? args.diagram_id;
        const response = await dbNexusApi.deleteDiagramInternal(userId, targetId);
        return textResult(JSON.stringify(response));
      }
    } catch (err: any) {
      if (err instanceof DbNexusApiError) {
        return textResult(`dbNexus API error (${err.status}): ${err.message}`, true);
      }
      return textResult(`Unexpected error: ${err?.message || String(err)}`, true);
    }
  }

  const token = explicitSavedToken || resolveRequestToken(context.bearerToken);
  if (!token) {
    return authRequiredResult(clientName, 'No dbNexus OAuth token is configured.');
  }

  try {
    let response: unknown;
    switch (name) {
      case 'list_diagrams':
        response = await dbNexusApi.listDiagrams(token, args.workspaceId);
        break;
      case 'get_diagram':
        response = await dbNexusApi.getDiagram(token, args.diagramId ?? args.diagram_id);
        break;
      case 'create_diagram': {
        const layout = extractNormalizedLayout(args);
        const dbmlVal = args.diagramDbml ?? args.dbml_code;
        const payload = {
          name: args.name,
          ...(args.workspaceId !== undefined ? { workspaceId: args.workspaceId } : {}),
          ...(dbmlVal !== undefined ? { diagramDbml: dbmlVal } : {}),
          ...(layout !== undefined ? { layout } : {}),
        };
        response = await dbNexusApi.createDiagram(token, payload);
        break;
      }
      case 'update_diagram': {
        const layout = extractNormalizedLayout(args);
        const targetId = args.diagramId ?? args.diagram_id;
        const dbmlVal = args.diagramDbml ?? args.dbml_code;
        const payload = {
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(dbmlVal !== undefined ? { diagramDbml: dbmlVal } : {}),
          ...(layout !== undefined ? { layout } : {}),
        };
        response = await dbNexusApi.updateDiagram(token, targetId, payload);
        break;
      }
      case 'delete_diagram':
        response = await dbNexusApi.deleteDiagram(token, args.diagramId ?? args.diagram_id);
        break;
      default:
        return textResult(`Unknown tool: ${name}`, true);
    }
    return textResult(JSON.stringify(response, null, 2));
  } catch (err: any) {
    if (err instanceof DbNexusApiError) {
      if (err.status === 401) {
        return authRequiredResult(clientName, `Authentication failed (${err.status}): ${err.message}`);
      }
      return textResult(`dbNexus API error (${err.status}): ${err.message}`, true);
    }
    return textResult(`Unexpected error: ${err?.message || String(err)}`, true);
  }
}

export function registerDbNexusTools(server: McpServer, getContext: () => ToolContext): void {
  server.tool(
    'authorize',
    'Start dbNexus authentication. Opens or returns the dbNexus login URL (?connection=mcp) where the user signs in and copies their OAuth token.',
    {
      openBrowser: z
        .boolean()
        .optional()
        .describe('Whether to open the login URL in the default browser (default: true).'),
      client: z
        .string()
        .optional()
        .describe('Optional AI client name (e.g. gemini, claude, chatgpt, perplexity, antigravity, cursor, copilot).'),
    },
    (args) => handleToolCall('authorize', args, getContext())
  );

  server.tool(
    'set_auth_token',
    'Validate and save the dbNexus OAuth token (mcp_... or dbn_...) copied from /get-oauth so subsequent diagram calls work automatically.',
    {
      token: z.string().describe('OAuth token copied from the dbNexus /get-oauth page.'),
    },
    (args) => handleToolCall('set_auth_token', args, getContext())
  );

  server.tool(
    'logout',
    'Clear the locally stored dbNexus OAuth token.',
    {},
    () => handleToolCall('logout', {}, getContext())
  );

  server.tool(
    'list_diagrams',
    'List all database diagrams created by the authenticated dbNexus user. Supports optional search, page, limit, or workspaceId.',
    {
      search: z.string().optional().describe('Optional diagram name filter.'),
      page: z.number().int().optional().describe('Optional page number (default 1).'),
      limit: z.number().int().optional().describe('Optional items per page (default 20).'),
      workspaceId: z.number().int().optional().describe('Optional workspace ID to filter diagrams.'),
    },
    (args) => handleToolCall('list_diagrams', args, getContext())
  );

  server.tool(
    'get_diagram',
    'Fetch a single database diagram by its ID (e.g. "diag_123" or numeric ID), including its DBML.',
    {
      diagramId: z
        .union([z.number().int(), z.string()])
        .optional()
        .describe('Diagram ID (numeric or diag_<id>) to retrieve.'),
      diagram_id: z
        .union([z.number().int(), z.string()])
        .optional()
        .describe('Alias for diagramId.'),
    },
    (args) => handleToolCall('get_diagram', args, getContext())
  );

  server.tool(
    'create_diagram',
    'Create a new dbNexus diagram using DBML code and/or structured canvas layout. Pass layout.tableGroup (with name, tables, color, posx, posy) for table groups and layout.diagramNotes (with Notes_name, text, posx, posy, width, height, color, textColor) for sticky notes.',
    {
      name: z.string().describe('Diagram title.'),
      workspaceId: z.number().int().optional().describe('Optional target workspace ID.'),
      diagramDbml: z.string().optional().describe('Optional DBML schema source code.'),
      dbml_code: z.string().optional().describe('Alias for diagramDbml.'),
      layout: layoutSchema,
      tableGroup: z.array(z.any()).optional().describe('Optional top-level alias for layout.tableGroup.'),
      tableGroups: z.array(z.any()).optional().describe('Optional top-level alias for layout.tableGroup.'),
      diagramNotes: z.array(z.any()).optional().describe('Optional top-level alias for layout.diagramNotes.'),
      notes: z.array(z.any()).optional().describe('Optional top-level alias for layout.diagramNotes.'),
    },
    (args) => handleToolCall('create_diagram', args, getContext())
  );

  server.tool(
    'update_diagram',
    'Update an existing dbNexus diagram (name, DBML code, and/or layout including layout.tableGroup and layout.diagramNotes).',
    {
      diagramId: z.number().int().optional().describe('Numeric ID of the diagram to update.'),
      diagram_id: z.union([z.number().int(), z.string()]).optional().describe('Alias for diagramId.'),
      name: z.string().optional().describe('Optional new diagram title.'),
      diagramDbml: z.string().optional().describe('Optional updated DBML schema source code.'),
      dbml_code: z.string().optional().describe('Alias for diagramDbml.'),
      layout: layoutSchema,
      tableGroup: z.array(z.any()).optional().describe('Optional top-level alias for layout.tableGroup.'),
      tableGroups: z.array(z.any()).optional().describe('Optional top-level alias for layout.tableGroup.'),
      diagramNotes: z.array(z.any()).optional().describe('Optional top-level alias for layout.diagramNotes.'),
      notes: z.array(z.any()).optional().describe('Optional top-level alias for layout.diagramNotes.'),
    },
    (args) => handleToolCall('update_diagram', args, getContext())
  );

  server.tool(
    'delete_diagram',
    'Delete a dbNexus diagram by its numeric ID.',
    {
      diagramId: z.number().int().optional().describe('Numeric ID of the diagram to delete.'),
      diagram_id: z.union([z.number().int(), z.string()]).optional().describe('Alias for diagramId.'),
    },
    (args) => handleToolCall('delete_diagram', args, getContext())
  );
}
