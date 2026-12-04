import { config } from '../config/env.config.js';

export class DbNexusApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, message: string, body: unknown = null) {
    super(message);
    this.name = 'DbNexusApiError';
    this.status = status;
    this.body = body;
  }
}

async function request<T = any>(
  method: string,
  reqPath: string,
  headers: Record<string, string>,
  body?: unknown
): Promise<T> {
  const url = `${config.apiUrl}${reqPath}`;
  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  };
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err: any) {
    throw new DbNexusApiError(0, `Failed to reach dbNexus API at ${config.apiUrl}: ${err?.message || String(err)}`);
  }

  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { message: text };
  }

  if (!res.ok) {
    const msg = parsed?.message || parsed?.error_description || `HTTP ${res.status}`;
    throw new DbNexusApiError(res.status, msg, parsed);
  }

  return parsed as T;
}

export interface ListDiagramsInternalParams {
  search?: string;
  page?: number;
  limit?: number;
}

export const dbNexusApi = {
  // Public API v1 (Bearer mcp_... / dbn_... token)
  listDiagrams(token: string, workspaceId?: number) {
    const qs = workspaceId ? `?workspaceId=${encodeURIComponent(String(workspaceId))}` : '';
    return request('GET', `/public/v1/diagrams${qs}`, { Authorization: `Bearer ${token}` });
  },

  getDiagram(token: string, diagramId: string | number) {
    return request('GET', `/public/v1/diagrams/${encodeURIComponent(String(diagramId))}`, {
      Authorization: `Bearer ${token}`,
    });
  },

  createDiagram(token: string, payload: Record<string, unknown>) {
    return request('POST', '/public/v1/diagrams', { Authorization: `Bearer ${token}` }, payload);
  },

  updateDiagram(token: string, diagramId: string | number, payload: Record<string, unknown>) {
    return request(
      'PUT',
      `/public/v1/diagrams/${encodeURIComponent(String(diagramId))}`,
      { Authorization: `Bearer ${token}` },
      payload
    );
  },

  deleteDiagram(token: string, diagramId: string | number) {
    return request('DELETE', `/public/v1/diagrams/${encodeURIComponent(String(diagramId))}`, {
      Authorization: `Bearer ${token}`,
    });
  },

  // Internal MCP API (for OAuth 2.1 RS256 JWT mode)
  listDiagramsInternal(userId: number, { search, page, limit }: ListDiagramsInternalParams = {}) {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (page) params.set('page', String(page));
    if (limit) params.set('limit', String(limit));
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request('GET', `/api/mcp/diagrams${qs}`, {
      'X-Internal-MCP-Key': config.internalSecret,
      'X-DbNexus-User': `user_${userId}`,
    });
  },

  getDiagramInternal(userId: number, diagramId: string | number) {
    return request('GET', `/api/mcp/diagrams/${encodeURIComponent(String(diagramId))}`, {
      'X-Internal-MCP-Key': config.internalSecret,
      'X-DbNexus-User': `user_${userId}`,
    });
  },

  createDiagramInternal(userId: number, payload: Record<string, unknown>) {
    return request(
      'POST',
      '/api/mcp/diagrams',
      {
        'X-Internal-MCP-Key': config.internalSecret,
        'X-DbNexus-User': `user_${userId}`,
      },
      payload
    );
  },

  updateDiagramInternal(userId: number, diagramId: string | number, payload: Record<string, unknown>) {
    return request(
      'PUT',
      `/api/mcp/diagrams/${encodeURIComponent(String(diagramId))}`,
      {
        'X-Internal-MCP-Key': config.internalSecret,
        'X-DbNexus-User': `user_${userId}`,
      },
      payload
    );
  },

  deleteDiagramInternal(userId: number, diagramId: string | number) {
    return request('DELETE', `/api/mcp/diagrams/${encodeURIComponent(String(diagramId))}`, {
      'X-Internal-MCP-Key': config.internalSecret,
      'X-DbNexus-User': `user_${userId}`,
    });
  },
};
