import { NextFunction, Request, Response } from 'express';
import { config } from '../config/env.config.js';
import { JwtUser, verifyOAuthJwt } from '../services/auth.service.js';

export interface McpAuthContext {
  baseUrl: string;
  jwtUser: JwtUser | null;
  rawBearerForPublic: string;
}

export interface McpAuthenticatedRequest extends Request {
  mcpAuth?: McpAuthContext;
}

export function getRequestBaseUrl(req: Request): string {
  if (config.publicUrl) return config.publicUrl;
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
  return host ? `${proto}://${host}` : '';
}

function sendUnauthorized(res: Response, baseUrl: string, message: string): void {
  res
    .status(401)
    .set('WWW-Authenticate', `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"`)
    .json({
      error: 'unauthorized',
      error_description: message,
    });
}

export async function mcpAuthMiddleware(
  req: McpAuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const baseUrl = getRequestBaseUrl(req);
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!bearerToken) {
    sendUnauthorized(res, baseUrl, 'Missing Bearer token');
    return;
  }

  let jwtUser: JwtUser | null = null;
  let rawBearerForPublic = '';

  if (bearerToken.startsWith('mcp_') || bearerToken.startsWith('dbn_')) {
    rawBearerForPublic = bearerToken;
  } else {
    try {
      jwtUser = await verifyOAuthJwt(bearerToken, `${baseUrl}/mcp`);
    } catch (err: any) {
      sendUnauthorized(res, baseUrl, err?.message || 'Invalid or expired JWT token');
      return;
    }
  }

  req.mcpAuth = {
    baseUrl,
    jwtUser,
    rawBearerForPublic,
  };

  next();
}
