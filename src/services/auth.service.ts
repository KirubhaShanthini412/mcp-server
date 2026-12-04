import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../config/env.config.js';

export interface JwtUser {
  userId: number;
  email: string;
  scopes: string[];
  jti: string;
}

interface JwkItem {
  kid?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

const jwksCache = new Map<string, crypto.KeyObject>();

function base64UrlToBuffer(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

function decodeBase64UrlJson<T = Record<string, any>>(str: string): T {
  return JSON.parse(base64UrlToBuffer(str).toString('utf8')) as T;
}

async function fetchJwksKey(kid?: string): Promise<crypto.KeyObject | null> {
  if (kid && jwksCache.has(kid)) {
    return jwksCache.get(kid) ?? null;
  }
  const res = await fetch(`${config.apiUrl}/.well-known/jwks.json`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed (${res.status})`);
  }
  const body = (await res.json()) as { keys?: JwkItem[] };
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwksCache.clear();
  for (const jwk of keys) {
    if (jwk?.kid && jwk?.n && jwk?.e) {
      const publicKey = crypto.createPublicKey({ key: jwk as crypto.JsonWebKeyInput['key'], format: 'jwk' });
      jwksCache.set(jwk.kid, publicKey);
    }
  }
  return kid ? jwksCache.get(kid) ?? null : Array.from(jwksCache.values())[0] ?? null;
}

export async function verifyOAuthJwt(rawToken: string, expectedAudience?: string): Promise<JwtUser> {
  const parts = String(rawToken || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid JWT format');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<Record<string, any>>(payloadB64);

  if (header?.alg !== 'RS256') {
    throw new Error('Unsupported JWT algorithm');
  }

  let publicKey = await fetchJwksKey(header?.kid);
  if (!publicKey) {
    jwksCache.clear();
    publicKey = await fetchJwksKey(header?.kid);
  }
  if (!publicKey) {
    throw new Error('Matching JWKS key not found');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = base64UrlToBuffer(sigB64);
  if (!verifier.verify(publicKey, signature)) {
    throw new Error('Invalid JWT signature');
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) {
    throw new Error('JWT token expired');
  }

  if (payload.iss && config.authServerUrl && String(payload.iss).replace(/\/+$/, '') !== config.authServerUrl) {
    if (String(payload.iss).replace(/\/+$/, '') !== config.apiUrl) {
      throw new Error('JWT issuer mismatch');
    }
  }

  if (expectedAudience && payload.aud) {
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    const normalizedExpected = expectedAudience.replace(/\/+$/, '');
    const matched = audList.some((a) => String(a).replace(/\/+$/, '') === normalizedExpected);
    if (!matched) {
      throw new Error('JWT audience mismatch');
    }
  }

  const scopes = String(payload.scope || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    userId: Number(payload.userId || Number(String(payload.sub || '').replace(/^user_/, ''))),
    email: String(payload.email || ''),
    scopes,
    jti: String(payload.jti || ''),
  };
}

export function buildLoginUrl(clientName?: string): string {
  const params = new URLSearchParams();
  params.set('connection', 'mcp');
  const resolvedClient = (clientName || config.clientOverride || '').trim();
  if (resolvedClient) {
    params.set('client', resolvedClient);
  }
  const base = config.webUrl ? `${config.webUrl}/login` : '/login';
  return `${base}?${params.toString()}`;
}

export function loadExplicitSavedToken(currentOAuthJti?: string): string {
  try {
    if (fs.existsSync(config.tokenFilePath)) {
      const raw = fs.readFileSync(config.tokenFilePath, 'utf8');
      const parsed = JSON.parse(raw) as { accessToken?: string; overriddenOAuthJti?: string };
      if (currentOAuthJti && parsed?.overriddenOAuthJti !== currentOAuthJti) {
        return '';
      }
      if (typeof parsed?.accessToken === 'string' && parsed.accessToken.trim()) {
        return parsed.accessToken.trim();
      }
    }
  } catch {
    // ignore read error
  }
  return '';
}

export function loadSavedToken(): string {
  const explicit = loadExplicitSavedToken();
  if (explicit) return explicit;
  return config.envToken || '';
}

export function saveToken(accessToken: string, metadata: Record<string, unknown> = {}): void {
  const dir = path.dirname(config.tokenFilePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    config.tokenFilePath,
    JSON.stringify(
      {
        accessToken: accessToken.trim(),
        savedAt: new Date().toISOString(),
        ...metadata,
      },
      null,
      2
    ),
    { mode: 0o600 }
  );
}

export function clearSavedToken(): void {
  try {
    if (fs.existsSync(config.tokenFilePath)) {
      fs.unlinkSync(config.tokenFilePath);
    }
  } catch {
    // ignore unlink errors
  }
}

export function resolveRequestToken(bearerFromRequest = ''): string {
  if (typeof bearerFromRequest === 'string' && bearerFromRequest.trim()) {
    return bearerFromRequest.trim();
  }
  return loadSavedToken();
}

export function openBrowser(url: string): boolean {
  if (!config.autoOpenBrowser) return false;
  try {
    const platform = process.platform;
    let cmd: string;
    let args: string[];
    if (platform === 'darwin') {
      cmd = 'open';
      args = [url];
    } else if (platform === 'win32') {
      cmd = 'cmd';
      args = ['/c', 'start', '', url];
    } else {
      cmd = 'xdg-open';
      args = [url];
    }
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}
