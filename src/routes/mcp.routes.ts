import { Router } from 'express';
import { MCP_ENDPOINT } from '../constants/apiPaths.js';
import { mcpAuthMiddleware } from '../middlewares/mcpAuth.middleware.js';
import {
  getAuthorizationServerMetadata,
  getProtectedResourceMetadata,
  healthCheck,
} from '../controllers/oauthDiscovery.controller.js';
import { handleMcpMethodNotAllowed, handleMcpPost } from '../controllers/mcp.controller.js';

const router = Router();

// Health & OAuth 2.1 Discovery
router.get(MCP_ENDPOINT.HEALTH, healthCheck);
router.get(MCP_ENDPOINT.OAUTH_PROTECTED_RESOURCE_MCP, getProtectedResourceMetadata);
router.get(MCP_ENDPOINT.OAUTH_PROTECTED_RESOURCE, getProtectedResourceMetadata);
router.get(MCP_ENDPOINT.OAUTH_AUTH_SERVER_METADATA, getAuthorizationServerMetadata);

// MCP Streamable HTTP Endpoint
router.get(MCP_ENDPOINT.MCP, handleMcpMethodNotAllowed);
router.post(MCP_ENDPOINT.MCP, mcpAuthMiddleware, handleMcpPost);

export default router;
