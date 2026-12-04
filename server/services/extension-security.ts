import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Context, MiddlewareHandler } from 'hono';
import {
  loadSecrets,
  pinPairedExtensionId,
  resolveDataPaths,
} from '../db/client';

// ============================================================================
// Constants & Patterns
// ============================================================================

export const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

export const LOCALHOST_UI_ORIGINS = new Set<string>([
  'http://127.0.0.1:3001',
  'http://localhost:3001',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
]);

export const CHROME_EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})$/;

export const MAX_INGEST_FILE_BYTES = 500 * 1024 * 1024; // 500 MB
export const ALLOWED_INGEST_MEDIA_EXTS = new Set(['.mp4', '.webm', '.mov', '.gif']);
export const TEMP_DOWNLOAD_EXTS = [
  '.crdownload',
  '.part',
  '.tmp',
  '.partial',
  '.opdownload',
  '.download',
];
export const WINDOWS_RESERVED_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export class ExtensionSecurityError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 413;
  readonly code: string;
  readonly detailCode?: string;

  constructor(
    status: 400 | 401 | 403 | 404 | 413,
    code: string,
    message: string,
    detailCode?: string,
  ) {
    super(message);
    this.name = 'ExtensionSecurityError';
    this.status = status;
    this.code = code;
    this.detailCode = detailCode;
  }
}

// ============================================================================
// Constant-Time Token Verification
// ============================================================================

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) {
    // Perform dummy equal-length comparison to keep timing uniform
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    crypto.timingSafeEqual(ha, hb);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function extractChromeExtensionId(origin: string | undefined | null): string | null {
  if (!origin) return null;
  const match = CHROME_EXTENSION_ORIGIN_RE.exec(origin.trim());
  return match ? match[1]! : null;
}

export function isExtensionCorsAllowedPath(reqPath: string): boolean {
  return (
    reqPath === '/api/bridge/extension' ||
    reqPath.startsWith('/api/bridge/extension/') ||
    reqPath.startsWith('/api/artifacts/') ||
    reqPath.startsWith('/api/media/')
  );
}

function appendHeaderSafe(res: Response, key: string, value: string): Response {
  try {
    res.headers.set(key, value);
    return res;
  } catch {
    const clonedHeaders = new Headers(res.headers);
    clonedHeaders.set(key, value);
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: clonedHeaders,
    });
  }
}

function appendVaryOrigin(res: Response): Response {
  const existing = res.headers.get('vary');
  if (existing && existing.toLowerCase().includes('origin')) {
    return res;
  }
  const nextVal = existing ? `${existing}, Origin` : 'Origin';
  return appendHeaderSafe(res, 'Vary', nextVal);
}

// ============================================================================
// 1. Global Anti-DNS-Rebinding Host Guard (/api/*)
// ============================================================================

export function createHostGuardMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const rawHost = c.req.header('host')?.trim();
    if (rawHost) {
      if (!LOOPBACK_HOST_RE.test(rawHost)) {
        return c.json(
          {
            error: `Forbidden Host header "${rawHost}" (anti-DNS-rebinding loopback guard).`,
            code: 'INVALID_HOST',
          },
          403,
        );
      }
    } else {
      // Fallback check on parsed request URL host (supports Vitest app.request('/api/...'))
      try {
        const urlHost = new URL(c.req.url).host;
        if (urlHost && !LOOPBACK_HOST_RE.test(urlHost)) {
          return c.json(
            {
              error: `Forbidden request host "${urlHost}" (anti-DNS-rebinding loopback guard).`,
              code: 'INVALID_HOST',
            },
            403,
          );
        }
      } catch {
        return c.json({ error: 'Malformed request URL', code: 'INVALID_HOST' }, 400);
      }
    }
    await next();
  };
}

// ============================================================================
// 2. Strict Global Origin Allowlist & Chrome LNA/PNA CORS Middleware (/api/*)
// ============================================================================

export function createStrictCorsMiddleware(overrideDataDir?: string): MiddlewareHandler {
  return async (c, next) => {
    const origin = c.req.header('origin')?.trim();
    const reqPath = c.req.path;

    // No Origin header: same-origin, Vitest, curl, or loopback server-to-server n8n
    if (!origin) {
      if (c.req.method === 'OPTIONS') {
        return c.body(null, 204);
      }
      await next();
      return;
    }

    const isLocalUiOrigin = LOCALHOST_UI_ORIGINS.has(origin);
    const extId = extractChromeExtensionId(origin);

    // Block http(s):// origins on extension-authenticated endpoints (except localhost UI calling /status)
    const isExtActionEndpoint =
      reqPath.startsWith('/api/bridge/extension/') && reqPath !== '/api/bridge/extension/status';

    if (isLocalUiOrigin) {
      if (isExtActionEndpoint) {
        return c.json(
          {
            error: 'HTTP origins are not allowed on /api/bridge/extension/* action routes.',
            code: 'CORS_ORIGIN_FORBIDDEN',
          },
          403,
        );
      }

      if (c.req.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-FlowForge-Ext-Token, Range',
            'Access-Control-Expose-Headers':
              'Content-Disposition, Content-Range, Accept-Ranges, Content-Length',
            Vary: 'Origin',
          },
        });
      }

      await next();
      let res = c.res;
      res = appendHeaderSafe(res, 'Access-Control-Allow-Origin', origin);
      res = appendHeaderSafe(
        res,
        'Access-Control-Expose-Headers',
        'Content-Disposition, Content-Range, Accept-Ranges, Content-Length',
      );
      res = appendVaryOrigin(res);
      c.res = res;
      return;
    }

    if (extId) {
      if (!isExtensionCorsAllowedPath(reqPath)) {
        return c.json(
          {
            error: `Chrome extension origin is only permitted on /api/bridge/extension/* and /api/artifacts/*.`,
            code: 'CORS_EXTENSION_PATH_FORBIDDEN',
          },
          403,
        );
      }

      const secrets = loadSecrets(overrideDataDir);
      if (secrets.pairedExtensionId && secrets.pairedExtensionId !== extId) {
        return c.json(
          {
            error:
              'Extension ID does not match pairedExtensionId. Rotate or unpair token in FlowForge Settings first.',
            code: 'EXTENSION_ID_MISMATCH',
          },
          403,
        );
      }

      if (c.req.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, X-FlowForge-Ext-Token, Range',
            'Access-Control-Expose-Headers':
              'Content-Disposition, Content-Range, Accept-Ranges, Content-Length',
            'Access-Control-Allow-Private-Network': 'true',
            Vary: 'Origin',
          },
        });
      }

      await next();
      let res = c.res;
      res = appendHeaderSafe(res, 'Access-Control-Allow-Origin', origin);
      res = appendHeaderSafe(res, 'Access-Control-Allow-Private-Network', 'true');
      res = appendHeaderSafe(
        res,
        'Access-Control-Expose-Headers',
        'Content-Disposition, Content-Range, Accept-Ranges, Content-Length',
      );
      res = appendVaryOrigin(res);
      c.res = res;
      return;
    }

    // Any other cross-site Origin (e.g. https://evil.com) -> hard 403, NEVER wildcard!
    return c.json(
      {
        error: `Forbidden CORS Origin "${origin}".`,
        code: 'CORS_ORIGIN_FORBIDDEN',
      },
      403,
    );
  };
}

// ============================================================================
// 3. Extension Token Verification & Post-Auth Pinning
// ============================================================================

export function verifyExtensionRequest(
  c: Context,
  overrideDataDir?: string,
): { ok: true; extensionId: string | null } | { ok: false; status: 401 | 403; code: string; error: string } {
  const origin = c.req.header('origin')?.trim();
  const extId = extractChromeExtensionId(origin);

  // If Origin is present, it MUST be a valid chrome-extension://<32-a-p> origin
  if (origin && !extId) {
    return {
      ok: false,
      status: 403,
      code: 'EXTENSION_ORIGIN_REQUIRED',
      error: 'Extension endpoints reject non-extension Origin headers.',
    };
  }

  const providedToken = c.req.header('x-flowforge-ext-token')?.trim() ?? '';
  if (!providedToken) {
    return {
      ok: false,
      status: 401,
      code: 'MISSING_EXT_TOKEN',
      error: 'Missing X-FlowForge-Ext-Token header.',
    };
  }

  const secrets = loadSecrets(overrideDataDir);
  if (!timingSafeTokenEqual(providedToken, secrets.extensionPairingToken)) {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_EXT_TOKEN',
      error: 'Invalid X-FlowForge-Ext-Token.',
    };
  }

  // Pin pairedExtensionId ONLY AFTER valid token verification!
  if (extId) {
    if (!secrets.pairedExtensionId) {
      pinPairedExtensionId(extId, overrideDataDir);
    } else if (secrets.pairedExtensionId !== extId) {
      return {
        ok: false,
        status: 403,
        code: 'EXTENSION_ID_MISMATCH',
        error: 'Extension ID does not match pinned pairedExtensionId.',
      };
    }
  }

  return { ok: true, extensionId: extId ?? secrets.pairedExtensionId };
}

export function createExtensionAuthMiddleware(overrideDataDir?: string): MiddlewareHandler {
  return async (c, next) => {
    const check = verifyExtensionRequest(c, overrideDataDir);
    if (!check.ok) {
      return c.json({ error: check.error, code: check.code }, check.status);
    }
    await next();
  };
}

// ============================================================================
// 4. Local-Origin-Only Sensitive Token Guard & n8n Enqueue Guard
// ============================================================================

export function assertLocalSensitiveRequest(
  c: Context,
): { ok: true } | { ok: false; status: 403; code: string; error: string } {
  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return {
      ok: false,
      status: 403,
      code: 'CROSS_SITE_BLOCKED',
      error: 'Cross-site requests (Sec-Fetch-Site: cross-site) cannot reveal or rotate pairing tokens.',
    };
  }

  const origin = c.req.header('origin')?.trim();
  if (origin && !LOCALHOST_UI_ORIGINS.has(origin)) {
    return {
      ok: false,
      status: 403,
      code: 'SENSITIVE_ORIGIN_FORBIDDEN',
      error: 'Only local FlowForge Studio UI origins may reveal, rotate, or unpair extension tokens.',
    };
  }

  const referer = c.req.header('referer')?.trim();
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!LOCALHOST_UI_ORIGINS.has(refOrigin)) {
        return {
          ok: false,
          status: 403,
          code: 'SENSITIVE_REFERER_FORBIDDEN',
          error: 'Non-localhost Referer rejected on token endpoint.',
        };
      }
    } catch {
      return {
        ok: false,
        status: 403,
        code: 'SENSITIVE_REFERER_FORBIDDEN',
        error: 'Malformed Referer rejected on token endpoint.',
      };
    }
  }

  return { ok: true };
}

export function assertN8nEnqueueAllowed(
  c: Context,
  overrideDataDir?: string,
): { ok: true } | { ok: false; status: 403; code: string; error: string } {
  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  const origin = c.req.header('origin')?.trim();
  const providedToken = c.req.header('x-flowforge-ext-token')?.trim() ?? '';

  if (providedToken) {
    const secrets = loadSecrets(overrideDataDir);
    if (timingSafeTokenEqual(providedToken, secrets.extensionPairingToken)) {
      return { ok: true };
    }
  }

  if (secFetchSite === 'cross-site') {
    return {
      ok: false,
      status: 403,
      code: 'CROSS_SITE_BLOCKED',
      error: 'Cross-site browser requests are blocked on /api/bridge/n8n/enqueue.',
    };
  }

  if (origin && !LOCALHOST_UI_ORIGINS.has(origin)) {
    return {
      ok: false,
      status: 403,
      code: 'CROSS_SITE_BLOCKED',
      error: `Non-localhost browser Origin "${origin}" is blocked on /api/bridge/n8n/enqueue.`,
    };
  }

  return { ok: true };
}

// ============================================================================
// 5. SSRF Validator for n8nResumeUrl
// ============================================================================

export function validateN8nResumeUrl(rawUrl: string, overrideDataDir?: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ExtensionSecurityError(400, 'INVALID_RESUME_URL', 'Malformed n8nResumeUrl.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ExtensionSecurityError(
      403,
      'SSRF_BLOCKED',
      `Disallowed protocol "${parsed.protocol}" in n8nResumeUrl (only http/https permitted).`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';

  let matchesConfiguredN8nHost = false;
  const secrets = loadSecrets(overrideDataDir);
  if (secrets.n8nWebhookUrl.trim().length > 0) {
    try {
      const configured = new URL(secrets.n8nWebhookUrl.trim());
      if (
        (configured.protocol === 'http:' || configured.protocol === 'https:') &&
        configured.hostname.toLowerCase() === host
      ) {
        matchesConfiguredN8nHost = true;
      }
    } catch {
      // ignore invalid configured n8nWebhookUrl
    }
  }

  if (!isLoopback && !matchesConfiguredN8nHost) {
    throw new ExtensionSecurityError(
      403,
      'SSRF_BLOCKED',
      `SSRF guard blocked n8nResumeUrl host "${host}". Only loopback (127.0.0.1/localhost/::1) or configured secrets.n8nWebhookUrl host is allowed.`,
    );
  }

  return parsed.toString();
}

// ============================================================================
// 6. Strict Allowlist Path Validator (Anti-Traversal / NTFS ADS / Symlink / Junction)
// ============================================================================

function normalizeCompare(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

export function assertPathSyntaxSafe(rawPath: string): void {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new ExtensionSecurityError(403, 'PATH_OUTSIDE_ALLOWLIST', 'Empty file path rejected.', 'EMPTY_PATH');
  }

  if (rawPath.includes('\0')) {
    throw new ExtensionSecurityError(403, 'PATH_OUTSIDE_ALLOWLIST', 'Null byte in path rejected.', 'NULL_BYTE');
  }

  // Reject UNC network paths (\\server\share or //server/share)
  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//')) {
    throw new ExtensionSecurityError(403, 'PATH_OUTSIDE_ALLOWLIST', 'UNC network path rejected.', 'UNC_PATH');
  }

  // Reject explicit parent-directory traversal segments
  const rawSegments = rawPath.split(/[\\/]+/).filter(Boolean);
  if (rawSegments.includes('..')) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Parent directory traversal ("..") rejected.',
      'PATH_TRAVERSAL',
    );
  }

  // NTFS Alternate Data Streams (ADS) defense: forbid ':' outside drive letter index 1 on win32
  if (process.platform === 'win32') {
    if (/^[A-Za-z]:[\\/]/.test(rawPath)) {
      if (rawPath.slice(2).includes(':')) {
        throw new ExtensionSecurityError(
          403,
          'PATH_OUTSIDE_ALLOWLIST',
          'NTFS Alternate Data Stream (":") rejected.',
          'NTFS_ADS',
        );
      }
    } else if (rawPath.includes(':')) {
      throw new ExtensionSecurityError(
        403,
        'PATH_OUTSIDE_ALLOWLIST',
        'NTFS Alternate Data Stream or invalid colon in path rejected.',
        'NTFS_ADS',
      );
    }
  } else if (rawPath.includes(':')) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Colon (":") in path rejected.',
      'NTFS_ADS',
    );
  }

  // Reject Windows reserved device names in ANY path segment (skip drive letter segment like "C:")
  for (const seg of rawSegments) {
    if (/^[A-Za-z]:$/.test(seg)) continue;
    if (WINDOWS_RESERVED_DEVICE_RE.test(seg)) {
      throw new ExtensionSecurityError(
        403,
        'PATH_OUTSIDE_ALLOWLIST',
        `Windows reserved device name "${seg}" rejected.`,
        'RESERVED_DEVICE',
      );
    }
  }
}

export function validateAllowedDownloadsDir(candidatePath: string): string {
  assertPathSyntaxSafe(candidatePath);
  const resolved = path.resolve(candidatePath.trim());
  const parsedRoot = path.parse(resolved).root;
  if (normalizeCompare(resolved) === normalizeCompare(parsedRoot)) {
    throw new ExtensionSecurityError(
      400,
      'INVALID_DOWNLOADS_DIR',
      'allowedDownloadsDir cannot be a filesystem/drive root.',
    );
  }
  const homeResolved = path.resolve(os.homedir());
  if (normalizeCompare(resolved) === normalizeCompare(homeResolved)) {
    throw new ExtensionSecurityError(
      400,
      'INVALID_DOWNLOADS_DIR',
      'allowedDownloadsDir cannot be the user home directory itself; choose a subfolder such as Downloads.',
    );
  }
  return resolved;
}

export function getAllowlistedRoots(overrideDataDir?: string): string[] {
  const paths = resolveDataPaths(overrideDataDir);
  const secrets = loadSecrets(overrideDataDir);
  const roots: string[] = [paths.watchFolderDir, paths.importsDir];

  if (secrets.allowedDownloadsDir.trim().length > 0) {
    try {
      const validated = validateAllowedDownloadsDir(secrets.allowedDownloadsDir);
      roots.push(validated);
    } catch {
      // Ignore unsafe configured allowedDownloadsDir rather than weakening allowlist
    }
  }

  return roots;
}

function isRealPathWithinRoot(realTarget: string, realRoot: string, allowExact = false): boolean {
  const normTarget = normalizeCompare(realTarget);
  const normRoot = normalizeCompare(realRoot);
  if (allowExact && normTarget === normRoot) return true;
  const rootWithSep = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
  return normTarget.startsWith(rootWithSep);
}

export interface ValidatedIngestFile {
  realPath: string;
  sizeBytes: number;
  ext: string;
}

export function validateIngestFilePath(
  rawFilePath: string,
  overrideDataDir?: string,
): ValidatedIngestFile {
  assertPathSyntaxSafe(rawFilePath);

  const lowerName = path.basename(rawFilePath).toLowerCase();
  if (TEMP_DOWNLOAD_EXTS.some((t) => lowerName.endsWith(t))) {
    throw new ExtensionSecurityError(
      400,
      'TEMP_DOWNLOAD_FILE',
      `Temporary browser download "${path.basename(rawFilePath)}" is not finished yet.`,
    );
  }

  const ext = path.extname(lowerName);
  if (!ALLOWED_INGEST_MEDIA_EXTS.has(ext)) {
    throw new ExtensionSecurityError(
      400,
      'UNSUPPORTED_MEDIA_EXT',
      `Unsupported media extension "${ext || '(none)'}". Allowed: .mp4, .webm, .mov, .gif.`,
    );
  }

  const resolved = path.resolve(rawFilePath);
  if (!fs.existsSync(resolved)) {
    // Check if it was even inside allowlisted roots before returning 404 vs 403
    const roots = getAllowlistedRoots(overrideDataDir);
    const matchesAnyRoot = roots.some((root) => {
      try {
        const realRoot = fs.existsSync(root) ? fs.realpathSync.native(root) : path.resolve(root);
        return isRealPathWithinRoot(resolved, realRoot, false);
      } catch {
        return false;
      }
    });
    if (!matchesAnyRoot) {
      throw new ExtensionSecurityError(
        403,
        'PATH_OUTSIDE_ALLOWLIST',
        'File path is outside allowlisted roots (data/flow-inbox, data/imports, or configured allowedDownloadsDir).',
        'OUTSIDE_ROOTS',
      );
    }
    throw new ExtensionSecurityError(404, 'FILE_NOT_FOUND', `File not found: ${path.basename(resolved)}`);
  }

  const lstat = fs.lstatSync(resolved);
  if (lstat.isSymbolicLink()) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Symbolic links are forbidden for auto-ingest.',
      'SYMLINK',
    );
  }
  if (!lstat.isFile()) {
    throw new ExtensionSecurityError(400, 'NOT_A_FILE', 'Target path must be a regular file.');
  }
  if (lstat.size <= 0 || lstat.size > MAX_INGEST_FILE_BYTES) {
    throw new ExtensionSecurityError(
      413,
      'FILE_SIZE_INVALID',
      `File size (${lstat.size} bytes) must be between 1 byte and ${MAX_INGEST_FILE_BYTES} bytes (500 MB).`,
    );
  }

  // Canonical containment check via fs.realpathSync.native() (defeats NTFS junctions & reparse points!)
  const realTarget = fs.realpathSync.native(resolved);
  const roots = getAllowlistedRoots(overrideDataDir);
  let contained = false;
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      const realRoot = fs.realpathSync.native(root);
      if (isRealPathWithinRoot(realTarget, realRoot, false)) {
        contained = true;
        break;
      }
    } catch {
      // skip unreadable root
    }
  }

  if (!contained) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'File path resolves outside allowlisted directories (data/flow-inbox, data/imports, allowedDownloadsDir). Update Allowed Downloads Dir in Settings or use multipart upload.',
      'OUTSIDE_ROOTS',
    );
  }

  return {
    realPath: realTarget,
    sizeBytes: lstat.size,
    ext,
  };
}

export function validateAllowedFolderPath(rawFolderPath: string, overrideDataDir?: string): string {
  assertPathSyntaxSafe(rawFolderPath);
  const resolved = path.resolve(rawFolderPath);

  if (!fs.existsSync(resolved)) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Folder does not exist or is outside allowlisted roots.',
      'OUTSIDE_ROOTS',
    );
  }

  const lstat = fs.lstatSync(resolved);
  if (lstat.isSymbolicLink()) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Symbolic link folders are forbidden.',
      'SYMLINK',
    );
  }
  if (!lstat.isDirectory()) {
    throw new ExtensionSecurityError(400, 'NOT_A_DIRECTORY', 'Target folderPath must be a directory.');
  }

  const realDir = fs.realpathSync.native(resolved);
  const roots = getAllowlistedRoots(overrideDataDir);
  let contained = false;
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      const realRoot = fs.realpathSync.native(root);
      if (isRealPathWithinRoot(realDir, realRoot, true)) {
        contained = true;
        break;
      }
    } catch {
      // ignore
    }
  }

  if (!contained) {
    throw new ExtensionSecurityError(
      403,
      'PATH_OUTSIDE_ALLOWLIST',
      'Folder resolves outside allowlisted roots (data/flow-inbox, data/imports, allowedDownloadsDir).',
      'OUTSIDE_ROOTS',
    );
  }

  return realDir;
}

/**
 * Copies a downloaded file with Windows Defender EBUSY/EPERM/EACCES retry backoff (4x350ms).
 */
export async function copyFileWithRetry(
  srcPath: string,
  destPath: string,
  maxAttempts = 4,
  delayMs = 350,
): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      fs.copyFileSync(srcPath, destPath);
      return;
    } catch (err) {
      lastError = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastError;
}
