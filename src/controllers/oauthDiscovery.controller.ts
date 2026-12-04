import { Request, Response } from 'express';
import { config } from '../config/env.config.js';
import { SUPPORTED_SCOPES } from '../constants/mcp.constants.js';
import { getRequestBaseUrl } from '../middlewares/mcpAuth.middleware.js';

export const healthCheck = (_req: Request, res: Response): void => {
  res.status(200).json({
    status: 'ok',
    service: 'dbnexus-mcp-server',
    transport: 'http',
  });
};

function resolveAuthBaseUrl(req: Request): string {
  if (config.authServerUrl) return config.authServerUrl;
  const baseUrl = getRequestBaseUrl(req);
  const backendPort = process.env.PORT || '4000';
  if (baseUrl.includes(`-${config.port}.`)) {
    return baseUrl.replace(`-${config.port}.`, `-${backendPort}.`);
  }
  if (baseUrl.endsWith(`:${config.port}`)) {
    return baseUrl.slice(0, -`:${config.port}`.length) + `:${backendPort}`;
  }
  return baseUrl;
}

export const getProtectedResourceMetadata = (req: Request, res: Response): void => {
  const baseUrl = getRequestBaseUrl(req);
  const authBase = resolveAuthBaseUrl(req);
  res.status(200).json({
    resource: `${baseUrl}/mcp`,
    authorization_servers: [authBase],
    scopes_supported: SUPPORTED_SCOPES,
    bearer_methods_supported: ['header'],
  });
};

export const getAuthorizationServerMetadata = (req: Request, res: Response): void => {
  const authBase = resolveAuthBaseUrl(req);
  res.status(200).json({
    issuer: authBase,
    authorization_endpoint: `${authBase}/oauth/authorize`,
    token_endpoint: `${authBase}/oauth/token`,
    jwks_uri: `${authBase}/.well-known/jwks.json`,
    revocation_endpoint: `${authBase}/oauth/revoke`,
    registration_endpoint: `${authBase}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: SUPPORTED_SCOPES,
  });
};
