import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';

const localEnv = path.resolve(process.cwd(), '.env');
const parentEnv = path.resolve(process.cwd(), '..', '.env');
if (fs.existsSync(parentEnv)) {
  dotenv.config({ path: parentEnv });
}
if (fs.existsSync(localEnv)) {
  dotenv.config({ path: localEnv, override: true });
}

export interface McpConfig {
  apiUrl: string;
  authServerUrl: string;
  webUrl: string;
  internalSecret: string;
  envToken: string;
  clientOverride: string;
  transport: 'http' | 'stdio';
  port: number;
  publicUrl: string;
  autoOpenBrowser: boolean;
  tokenFilePath: string;
}

function readArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const inline = process.argv.find((a) => a.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : undefined;
}

function normalizeOrigin(raw: string | undefined): string {
  const val = (raw || '').trim().replace(/\/+$/, '');
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  return `https://${val}`;
}

const backendPort = Number(process.env.PORT || 4000);
const mcpPort = Number(process.env.MCP_PORT || readArg('--port') || 4100);

const apiUrl =
  normalizeOrigin(
    process.env.APP_PUBLIC_URL ||
      process.env.BACKEND_URL ||
      process.env.DBNEXUS_API_URL ||
      readArg('--api-url')
  ) || `http://127.0.0.1:${backendPort}`;

export const config: McpConfig = {
  apiUrl,
  authServerUrl: normalizeOrigin(
    process.env.APP_PUBLIC_URL ||
      process.env.DBNEXUS_AUTH_URL ||
      process.env.BACKEND_URL ||
      process.env.DBNEXUS_API_URL
  ),
  webUrl: normalizeOrigin(
    process.env.FRONTEND_URL || process.env.DBNEXUS_WEB_URL || readArg('--web-url')
  ),
  internalSecret: process.env.INTERNAL_SECRET || process.env.MCP_INTERNAL_SECRET || 'dbnexus-mcp-internal-secret',
  envToken: (process.env.DBNEXUS_TOKEN || '').trim(),
  clientOverride: (process.env.MCP_CLIENT || readArg('--client') || '').trim(),
  transport: process.argv.includes('--http') || process.env.MCP_TRANSPORT === 'http' ? 'http' : 'stdio',
  port: mcpPort,
  publicUrl: normalizeOrigin(process.env.MCP_PUBLIC_URL || readArg('--public-url')),
  autoOpenBrowser: process.env.DBNEXUS_AUTO_OPEN_BROWSER !== 'false',
  tokenFilePath: process.env.DBNEXUS_TOKEN_FILE || path.join(os.homedir(), '.dbnexus', 'mcp-token.json'),
};
