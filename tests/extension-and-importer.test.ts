import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import archiver from 'archiver';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../server/db/client';
import { exportBlueprintToN8n } from '../server/engine/n8n-exporter';
import { RunSseHub } from '../server/engine/sse-hub';
import { createApp } from '../server/index';
import { generateDemoContactSheetGrid, generateSampleTake } from '../server/services/ffmpeg-service';

const EXT_ID_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const EXT_ID_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const EXT_ORIGIN_A = `chrome-extension://${EXT_ID_A}`;
const EXT_ORIGIN_B = `chrome-extension://${EXT_ID_B}`;

const tempDirs: string[] = [];

function createIsolatedApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-ext-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'flowforge.sqlite');
  const db = openDatabase(dbPath);
  const app = createApp({ db, dataDir: dir, sseHub: new RunSseHub(), autoSeed: true });
  return { dir, dbPath, db, app };
}

/**
 * Builds a minimal valid uncompressed (STORE) ZIP buffer with exact custom entry
 * filename & externalFileAttributes so tests can exercise Zip-Slip & Unix symlinks.
 */
function buildRawZipWithSingleEntry(opts: {
  fileName: string;
  content: Buffer;
  externalFileAttributes?: number;
  versionMadeBy?: number;
}): Buffer {
  const nameBuf = Buffer.from(opts.fileName, 'utf-8');
  const data = opts.content;
  const crc = crc32(data);
  const versionMadeBy = opts.versionMadeBy ?? (3 << 8) | 20; // Unix (3) + ZIP 2.0
  const extAttr = opts.externalFileAttributes ?? 0o100644 << 16;

  // Local file header (30 bytes + name)
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0); // signature
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 6); // flags
  localHeader.writeUInt16LE(0, 8); // compression = STORE
  localHeader.writeUInt16LE(0, 10); // mod time
  localHeader.writeUInt16LE(0, 12); // mod date
  localHeader.writeUInt32LE(crc >>> 0, 14);
  localHeader.writeUInt32LE(data.length, 18); // compressed size
  localHeader.writeUInt32LE(data.length, 22); // uncompressed size
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28); // extra len

  const localRecord = Buffer.concat([localHeader, nameBuf, data]);
  const cdOffset = localRecord.length;

  // Central directory header (46 bytes + name)
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(versionMadeBy, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(0, 8);
  cdHeader.writeUInt16LE(0, 10);
  cdHeader.writeUInt16LE(0, 12);
  cdHeader.writeUInt16LE(0, 14);
  cdHeader.writeUInt32LE(crc >>> 0, 16);
  cdHeader.writeUInt32LE(data.length, 20);
  cdHeader.writeUInt32LE(data.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(0, 30); // extra len
  cdHeader.writeUInt16LE(0, 32); // comment len
  cdHeader.writeUInt16LE(0, 34); // disk number
  cdHeader.writeUInt16LE(0, 36); // internal attrs
  cdHeader.writeUInt32LE(extAttr >>> 0, 38); // external attrs
  cdHeader.writeUInt32LE(0, 42); // relative offset

  const cdRecord = Buffer.concat([cdHeader, nameBuf]);

  // End of central directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdRecord.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localRecord, cdRecord, eocd]);
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function buildArchiverZipBuffer(
  entries: Array<{ name: string; content: Buffer | string }>,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const archive = archiver('zip', { zlib: { level: 1 } });
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.on('error', reject);
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    for (const e of entries) {
      archive.append(e.content, { name: e.name });
    }
    void archive.finalize();
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup timing
    }
  }
});

describe('Hardened Extension Security, Auto-Ingest, n8n Wait-Webhook & Flow Importer', () => {
  it('enforces anti-DNS-rebinding Host guard, strict CORS allowlist, and Chrome LNA/PNA headers', async () => {
    const { db, app } = createIsolatedApp();
    try {
      // 1. Host guard blocks non-loopback Host headers (DNS rebinding)
      const evilHost = await app.request('/api/health', {
        headers: { Host: 'evil.com' },
      });
      expect(evilHost.status).toBe(403);
      expect(((await evilHost.json()) as { code: string }).code).toBe('INVALID_HOST');

      const evilHostPort = await app.request('/api/health', {
        headers: { Host: 'evil.com:3001' },
      });
      expect(evilHostPort.status).toBe(403);

      // Allows localhost, 127.0.0.1:3001, [::1]:3001
      expect((await app.request('/api/health', { headers: { Host: 'localhost' } })).status).toBe(200);
      expect((await app.request('/api/health', { headers: { Host: '127.0.0.1:3001' } })).status).toBe(200);
      expect((await app.request('/api/health', { headers: { Host: '[::1]:3001' } })).status).toBe(200);

      // 2. Strict CORS blocks arbitrary cross-site Origin (never emits Access-Control-Allow-Origin: *)
      const evilCors = await app.request('/api/health', {
        headers: { Origin: 'https://evil.com' },
      });
      expect(evilCors.status).toBe(403);
      expect(evilCors.headers.get('access-control-allow-origin')).toBeNull();

      // 3. Allows chrome-extension://<32-a-p-id> ONLY on /api/bridge/extension/* and /api/artifacts/*
      const extOnSettings = await app.request('/api/settings', {
        headers: { Origin: EXT_ORIGIN_A },
      });
      expect(extOnSettings.status).toBe(403);
      expect(((await extOnSettings.json()) as { code: string }).code).toBe('CORS_EXTENSION_PATH_FORBIDDEN');

      const extPreflight = await app.request('/api/bridge/extension/queue', {
        method: 'OPTIONS',
        headers: {
          Origin: EXT_ORIGIN_A,
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      expect(extPreflight.status).toBe(204);
      expect(extPreflight.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_A);
      expect(extPreflight.headers.get('access-control-allow-private-network')).toBe('true');
      expect(extPreflight.headers.get('vary')).toContain('Origin');

      const extArtifactPreflight = await app.request('/api/artifacts/demo.png', {
        method: 'OPTIONS',
        headers: { Origin: EXT_ORIGIN_A },
      });
      expect(extArtifactPreflight.status).toBe(204);
      expect(extArtifactPreflight.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_A);
      expect(extArtifactPreflight.headers.get('access-control-allow-private-network')).toBe('true');
    } finally {
      db.close();
    }
  });

  it('enforces 256-bit token auth, post-auth pairedExtensionId pinning, Rotate/Unpair, masked settings, and Sec-Fetch-Site guard', async () => {
    const { db, app } = createIsolatedApp();
    try {
      // Reveal token from localhost succeeds
      const revealRes = await app.request('/api/settings/extension-token/reveal', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin' },
      });
      expect(revealRes.status).toBe(200);
      const { token } = (await revealRes.json()) as { token: string; tokenMasked: string };
      expect(token).toMatch(/^[0-9a-f]{64}$/);

      // GET /api/settings and PUT /api/settings NEVER leak raw pairing token
      const settingsGetText = await (await app.request('/api/settings')).text();
      expect(settingsGetText).not.toContain(token);
      const settingsObj = JSON.parse(settingsGetText) as Record<string, unknown>;
      expect(String(settingsObj.extensionPairingTokenMasked)).toContain('••••');
      expect(settingsObj.pairedExtensionId).toBeNull();

      const settingsPutText = await (
        await app.request('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxConcurrency: 3 }),
        })
      ).text();
      expect(settingsPutText).not.toContain(token);

      // Sec-Fetch-Site: cross-site rejected on reveal and rotate
      const crossReveal = await app.request('/api/settings/extension-token/reveal', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      expect(crossReveal.status).toBe(403);

      const crossRotate = await app.request('/api/settings/extension-token/rotate', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      expect(crossRotate.status).toBe(403);

      // Missing token -> 401; wrong token -> 403 and MUST NOT pin pairedExtensionId!
      const missingTok = await app.request('/api/bridge/extension/queue', {
        headers: { Origin: EXT_ORIGIN_A },
      });
      expect(missingTok.status).toBe(401);

      const wrongTok = await app.request('/api/bridge/extension/queue', {
        headers: { Origin: EXT_ORIGIN_A, 'X-FlowForge-Ext-Token': '0'.repeat(64) },
      });
      expect(wrongTok.status).toBe(403);

      const afterWrong = (await (await app.request('/api/settings')).json()) as {
        pairedExtensionId: string | null;
      };
      expect(afterWrong.pairedExtensionId).toBeNull();

      // Valid token from EXT_ORIGIN_A pins pairedExtensionId to EXT_ID_A
      const hbOk = await app.request('/api/bridge/extension/heartbeat', {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN_A,
          'Content-Type': 'application/json',
          'X-FlowForge-Ext-Token': token,
        },
        body: JSON.stringify({
          extensionVersion: '1.0.0',
          activeTabUrl: 'https://flow.google/',
          armedState: { armed: true, shotCode: 'E02-S01-SH01' },
        }),
      });
      expect(hbOk.status).toBe(200);
      expect(((await hbOk.json()) as { pairedExtensionId: string }).pairedExtensionId).toBe(EXT_ID_A);

      // Different extension EXT_ORIGIN_B with same token is REJECTED (403 EXTENSION_ID_MISMATCH)
      const otherExtRes = await app.request('/api/bridge/extension/queue', {
        headers: { Origin: EXT_ORIGIN_B, 'X-FlowForge-Ext-Token': token },
      });
      expect(otherExtRes.status).toBe(403);
      expect(((await otherExtRes.json()) as { code: string }).code).toBe('EXTENSION_ID_MISMATCH');

      // Unpair resets pin -> EXT_ORIGIN_B can now pair
      const unpairRes = await app.request('/api/settings/extension-token/unpair', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:3001' },
      });
      expect(unpairRes.status).toBe(200);

      const extBAfterUnpair = await app.request('/api/bridge/extension/queue', {
        headers: { Origin: EXT_ORIGIN_B, 'X-FlowForge-Ext-Token': token },
      });
      expect(extBAfterUnpair.status).toBe(200);

      // Rotate generates fresh token, invalidates old token, and resets pin
      const rotateRes = await app.request('/api/settings/extension-token/rotate', {
        method: 'POST',
        headers: { Origin: 'http://localhost:5173' },
      });
      expect(rotateRes.status).toBe(200);
      const { token: rotatedToken, pairedExtensionId: rotatedPin } = (await rotateRes.json()) as {
        token: string;
        pairedExtensionId: string | null;
      };
      expect(rotatedToken).not.toBe(token);
      expect(rotatedPin).toBeNull();

      const oldTokenCheck = await app.request('/api/bridge/extension/queue', {
        headers: { Origin: EXT_ORIGIN_A, 'X-FlowForge-Ext-Token': token },
      });
      expect(oldTokenCheck.status).toBe(403);

      const newTokenCheck = await app.request('/api/bridge/extension/queue', {
        headers: { Origin: EXT_ORIGIN_A, 'X-FlowForge-Ext-Token': rotatedToken },
      });
      expect(newTokenCheck.status).toBe(200);
    } finally {
      db.close();
    }
  });

  it('blocks NTFS ADS, traversal (..), UNC, reserved device names, junctions/symlinks, and out-of-allowlist files on auto-ingest', async () => {
    const { dir, db, app } = createIsolatedApp();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-outside-'));
    tempDirs.push(outsideDir);

    try {
      const { token } = (await (
        await app.request('/api/settings/extension-token/reveal', { method: 'POST' })
      ).json()) as { token: string };

      const startRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: 'wf_c2_sg2099_drama',
          episodeId: 'ep_sg2099_e2',
          executionMode: 'dry_run',
        }),
      });
      const runId = ((await startRes.json()) as { run: { id: string } }).run.id;

      const inboxDir = path.join(dir, 'flow-inbox');
      const outsideMp4 = path.join(outsideDir, 'secret_outside.mp4');
      fs.writeFileSync(outsideMp4, Buffer.from('not-allowed-outside-file'));

      // Create an NTFS junction (Windows) or symlink (POSIX) inside flow-inbox pointing outside
      const junctionPath = path.join(inboxDir, 'escape_link');
      let junctionCreated = false;
      try {
        fs.symlinkSync(outsideDir, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
        junctionCreated = true;
      } catch {
        junctionCreated = false;
      }

      const forbiddenPaths = [
        path.join(inboxDir, 'secrets.txt:fake.mp4'), // NTFS ADS
        'secrets.txt:fake.mp4', // relative NTFS ADS
        `${inboxDir}${path.sep}..${path.sep}evil.mp4`, // literal .. traversal
        path.join(inboxDir, '..', 'flowforge.sqlite'), // out-of-allowlist non-media file
        '\\\\attacker-host\\share\\clip.mp4', // UNC network path
        path.join(inboxDir, 'CON.mp4'), // Windows reserved device name
        path.join(inboxDir, 'NUL.mp4'), // Windows reserved device name
        outsideMp4, // real file outside allowlisted roots
        ...(junctionCreated ? [path.join(junctionPath, 'secret_outside.mp4')] : []),
      ];

      for (const badPath of forbiddenPaths) {
        const res = await app.request('/api/bridge/extension/auto-ingest', {
          method: 'POST',
          headers: {
            Origin: EXT_ORIGIN_A,
            'Content-Type': 'application/json',
            'X-FlowForge-Ext-Token': token,
          },
          body: JSON.stringify({ runId, filePath: badPath }),
        });
        expect(res.status, `Expected 403 for "${badPath}"`).toBe(403);
        const body = (await res.json()) as { code: string };
        expect(body.code, `Expected PATH_OUTSIDE_ALLOWLIST for "${badPath}"`).toBe('PATH_OUTSIDE_ALLOWLIST');
      }

      // Reject drive root or homedir as allowedDownloadsDir in PUT /api/settings
      const rootDir = path.parse(dir).root;
      const rootRes = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowedDownloadsDir: rootDir }),
      });
      expect(rootRes.status).toBe(400);

      const homeRes = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowedDownloadsDir: os.homedir() }),
      });
      expect(homeRes.status).toBe(400);
    } finally {
      db.close();
    }
  });

  it('auto-ingests a real FFmpeg MP4 from allowlisted folder -> last_frame.png + nextShot -> reassign -> undo-ingest -> approve -> resume end-to-end', async () => {
    const { dir, db, app } = createIsolatedApp();
    try {
      const { token } = (await (
        await app.request('/api/settings/extension-token/reveal', { method: 'POST' })
      ).json()) as { token: string };

      const startRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: 'wf_c2_sg2099_drama',
          episodeId: 'ep_sg2099_e2',
          executionMode: 'dry_run',
        }),
      });
      expect(startRes.status).toBe(201);
      const runId = ((await startRes.json()) as { run: { id: string } }).run.id;

      // Create real FFmpeg MP4 inside allowlisted data/flow-inbox/
      const inboxMp4 = path.join(dir, 'flow-inbox', 'google_flow_shot01.mp4');
      await generateSampleTake({
        outPath: inboxMp4,
        label: 'FLOW AUTO CATCH',
        aspectRatio: '9:16',
        resolutionTier: '360p',
        durationSec: 2,
      });

      // 1. Auto-ingest via extension endpoint
      const ingestRes = await app.request('/api/bridge/extension/auto-ingest', {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN_A,
          'Content-Type': 'application/json',
          'X-FlowForge-Ext-Token': token,
        },
        body: JSON.stringify({
          runId,
          shotId: 'shot_sg2099_e2_01',
          filePath: inboxMp4,
          downloadId: 101,
          sourceUrl: 'https://storage.googleapis.com/flow-output/clip.mp4',
        }),
      });
      expect(ingestRes.status).toBe(201);
      expect(ingestRes.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_A);
      expect(ingestRes.headers.get('access-control-allow-private-network')).toBe('true');

      const ingested = (await ingestRes.json()) as {
        take: { id: string; shotId: string };
        videoUrl: string;
        lastFrameUrl: string;
        metrics: { width: number; durationSec: number };
        nextShot: { id: string; shotCode: string } | null;
      };
      expect(ingested.videoUrl).toMatch(/^\/api\/artifacts\/.*\.mp4$/);
      expect(ingested.lastFrameUrl).toMatch(/^\/api\/artifacts\/.*\.png$/);
      expect(ingested.metrics.width).toBeGreaterThan(0);
      expect(ingested.metrics.durationSec).toBeGreaterThan(0);
      expect(ingested.nextShot?.id).toBe('shot_sg2099_e2_02');

      // Verify extension can fetch lastFrameUrl with LNA/CORS headers (fixes raw Response header drop!)
      const frameRes = await app.request(ingested.lastFrameUrl, {
        headers: { Origin: EXT_ORIGIN_A },
      });
      expect(frameRes.status).toBe(200);
      expect(frameRes.headers.get('content-type')).toBe('image/png');
      expect(frameRes.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_A);
      expect(frameRes.headers.get('access-control-allow-private-network')).toBe('true');

      // 2. Reassign caught take to shot_sg2099_e2_02
      const reassignRes = await app.request(
        `/api/bridge/extension/takes/${ingested.take.id}/reassign`,
        {
          method: 'POST',
          headers: {
            Origin: EXT_ORIGIN_A,
            'Content-Type': 'application/json',
            'X-FlowForge-Ext-Token': token,
          },
          body: JSON.stringify({ targetShotId: 'shot_sg2099_e2_02' }),
        },
      );
      expect(reassignRes.status).toBe(200);
      const reassigned = (await reassignRes.json()) as {
        reassigned: boolean;
        targetShotId: string;
        take: { shotId: string };
      };
      expect(reassigned.reassigned).toBe(true);
      expect(reassigned.targetShotId).toBe('shot_sg2099_e2_02');
      expect(reassigned.take.shotId).toBe('shot_sg2099_e2_02');

      // 3. Undo ingest deletes take + reverts shot status
      const undoRes = await app.request(
        `/api/bridge/extension/takes/${ingested.take.id}/undo-ingest`,
        {
          method: 'POST',
          headers: {
            Origin: EXT_ORIGIN_A,
            'X-FlowForge-Ext-Token': token,
          },
        },
      );
      expect(undoRes.status).toBe(200);
      const undone = (await undoRes.json()) as { undone: boolean; shotStatus: string };
      expect(undone.undone).toBe(true);
      expect(undone.shotStatus).toBe('awaiting_flow_bridge');

      // 4. Re-ingest, Approve, and Resume run directly from extension endpoint (auto-resolving nodeId!)
      const ingest2 = (await (
        await app.request('/api/bridge/extension/auto-ingest', {
          method: 'POST',
          headers: {
            Origin: EXT_ORIGIN_A,
            'Content-Type': 'application/json',
            'X-FlowForge-Ext-Token': token,
          },
          body: JSON.stringify({ runId, shotId: 'shot_sg2099_e2_01', filePath: inboxMp4 }),
        })
      ).json()) as { take: { id: string } };

      const approveRes = await app.request(
        `/api/bridge/extension/takes/${ingest2.take.id}/approve`,
        {
          method: 'POST',
          headers: { Origin: EXT_ORIGIN_A, 'X-FlowForge-Ext-Token': token },
        },
      );
      expect(approveRes.status).toBe(200);

      const resumeRes = await app.request(`/api/bridge/extension/runs/${runId}/resume`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN_A,
          'Content-Type': 'application/json',
          'X-FlowForge-Ext-Token': token,
        },
        body: JSON.stringify({ decision: 'approved', notes: 'Approved in Side Panel' }),
      });
      expect(resumeRes.status).toBe(200);
      const resumed = (await resumeRes.json()) as { run: { status: string } };
      expect(resumed.run.status).toBe('completed');
    } finally {
      db.close();
    }
  });

  it('guards /api/bridge/n8n/enqueue against cross-site & SSRF, fires real loopback resume callback, and validates exported Wait nodes + C4 gate', async () => {
    const { db, app } = createIsolatedApp();
    const receivedCallbacks: Array<{ url: string; body: Record<string, unknown> }> = [];

    const mockN8nServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        try {
          receivedCallbacks.push({
            url: req.url ?? '/',
            body: JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>,
          });
        } catch {
          receivedCallbacks.push({ url: req.url ?? '/', body: {} });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ resumed: true }));
      });
    });

    await new Promise<void>((resolve) => mockN8nServer.listen(0, '127.0.0.1', () => resolve()));
    const address = mockN8nServer.address() as { port: number };
    const localResumeUrl = `http://127.0.0.1:${address.port}/webhook-waiting/exec-9001`;

    try {
      // 1. Cross-site browser Origin blocked
      const crossOrigin = await app.request('/api/bridge/n8n/enqueue', {
        method: 'POST',
        headers: { Origin: 'https://evil.com', 'Content-Type': 'application/json' },
        body: JSON.stringify({ n8nExecutionId: 'exec-x', n8nResumeUrl: localResumeUrl }),
      });
      expect(crossOrigin.status).toBe(403);

      // 2. Non-loopback SSRF URLs blocked (cloud metadata & external host)
      for (const badUrl of [
        'http://169.254.169.254/latest/meta-data/',
        'https://evil.example.com/steal',
        'http://10.0.0.5/internal',
      ]) {
        const ssrfRes = await app.request('/api/bridge/n8n/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ n8nExecutionId: 'exec-ssrf', n8nResumeUrl: badUrl }),
        });
        expect(ssrfRes.status).toBe(403);
        expect(((await ssrfRes.json()) as { code: string }).code).toBe('SSRF_BLOCKED');
      }

      // 3. Valid loopback enqueue + real callback delivery on run resume!
      const startRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: 'wf_c2_sg2099_drama',
          episodeId: 'ep_sg2099_e2',
          executionMode: 'dry_run',
        }),
      });
      const runId = ((await startRes.json()) as { run: { id: string } }).run.id;

      const enqRes = await app.request('/api/bridge/n8n/enqueue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId,
          nodeId: 'c2_flow_bridge',
          n8nExecutionId: 'exec-9001',
          n8nResumeUrl: localResumeUrl,
          flowMode: 'flow_ingredients',
        }),
      });
      expect(enqRes.status).toBe(201);
      const enqBody = (await enqRes.json()) as { callbackId: string; status: string };
      expect(enqBody.status).toBe('waiting');

      const resumeRes = await app.request(`/api/runs/${runId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'c2_flow_bridge',
          decision: 'approved',
          reviewer: 'Director n8n Test',
          notes: 'Wake n8n Wait node',
          checkedItems: [],
        }),
      });
      expect(resumeRes.status).toBe(200);
      expect(receivedCallbacks).toHaveLength(1);
      expect(receivedCallbacks[0]!.url).toBe('/webhook-waiting/exec-9001');
      expect(receivedCallbacks[0]!.body.runId).toBe(runId);
      expect(receivedCallbacks[0]!.body.n8nExecutionId).toBe('exec-9001');

      const dbCb = db
        .prepare('SELECT status, resumed_at FROM n8n_bridge_callbacks WHERE id = ?')
        .get(enqBody.callbackId) as { status: string; resumed_at: string | null };
      expect(dbCb.status).toBe('resumed');
      expect(dbCb.resumed_at).toBeTruthy();

      // 4. Verify exported n8n Wait nodes OMIT webhookSuffix & C4 preserves c4_director_cut as Wait node!
      const c4N8n = exportBlueprintToN8n('C4');
      const waitNodes = c4N8n.nodes.filter((n) => n.type === 'n8n-nodes-base.wait');
      expect(waitNodes.length).toBe(3); // c4_pass1_proxy, c4_director_cut, c4_pass2_master!
      for (const wn of waitNodes) {
        const opts = (wn.parameters.options ?? {}) as Record<string, unknown>;
        expect(opts.webhookSuffix).toBeUndefined();
        expect(wn.parameters.resume).toBe('webhook');
      }
      const directorCutNode = c4N8n.nodes.find((n) => n.notes?.includes('"c4_director_cut"'));
      expect(directorCutNode?.type).toBe('n8n-nodes-base.wait');

      const shotDirectorNode = c4N8n.nodes.find((n) => n.notes?.includes('"c4_shot_director"'));
      expect(shotDirectorNode?.type).toBe('n8n-nodes-base.httpRequest');
      expect(shotDirectorNode?.parameters.url).toBe(
        'http://127.0.0.1:3001/api/ai/prompt/validate-and-repair',
      );

      // Dedicated `FlowBridge Enqueue` node holds `/api/bridge/n8n/enqueue` + `$execution.resumeUrl`
      // without clobbering predecessor `c4_shot_director` or `c4_director_cut`!
      const pass1EnqueueNode = c4N8n.nodes.find((n) =>
        n.notes?.includes('FlowForge dedicated Bridge Enqueue for "c4_pass1_proxy"'),
      );
      expect(pass1EnqueueNode?.type).toBe('n8n-nodes-base.httpRequest');
      expect(pass1EnqueueNode?.parameters.url).toBe('http://127.0.0.1:3001/api/bridge/n8n/enqueue');
      expect(String(pass1EnqueueNode?.parameters.jsonBody ?? '')).toContain('$execution.resumeUrl');

      const pass1WaitNode = c4N8n.nodes.find((n) =>
        n.notes?.includes('FlowForge node "c4_pass1_proxy"'),
      );
      expect(pass1WaitNode?.type).toBe('n8n-nodes-base.wait');
      expect(c4N8n.connections[shotDirectorNode!.name]?.main[0]?.[0]?.node).toBe(
        pass1EnqueueNode!.name,
      );
      expect(c4N8n.connections[pass1EnqueueNode!.name]?.main[0]?.[0]?.node).toBe(
        pass1WaitNode!.name,
      );

      const pass2EnqueueNode = c4N8n.nodes.find((n) =>
        n.notes?.includes('FlowForge dedicated Bridge Enqueue for "c4_pass2_master"'),
      );
      const pass2WaitNode = c4N8n.nodes.find((n) =>
        n.notes?.includes('FlowForge node "c4_pass2_master"'),
      );
      expect(pass2EnqueueNode?.type).toBe('n8n-nodes-base.httpRequest');
      expect(pass2EnqueueNode?.parameters.url).toBe('http://127.0.0.1:3001/api/bridge/n8n/enqueue');
      expect(String(pass2EnqueueNode?.parameters.jsonBody ?? '')).toContain('$execution.resumeUrl');
      expect(pass2WaitNode?.type).toBe('n8n-nodes-base.wait');
      expect(c4N8n.connections[directorCutNode!.name]?.main[0]?.[0]?.node).toBe(
        pass2EnqueueNode!.name,
      );
      expect(c4N8n.connections[pass2EnqueueNode!.name]?.main[0]?.[0]?.node).toBe(
        pass2WaitNode!.name,
      );
    } finally {
      mockN8nServer.close();
      db.close();
    }
  });

  it('blocks Zip-Slip and Unix symlink ZIP entries, imports synthetic Takeout ZIP with real FFmpeg MP4 + prompt sidecar, and imports allowlisted local folder', async () => {
    const { dir, db, app } = createIsolatedApp();
    const outsideFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-unallowed-folder-'));
    tempDirs.push(outsideFolder);

    try {
      // 1. Zip-Slip (../evil.mp4) MUST be blocked
      const zipSlipBuf = buildRawZipWithSingleEntry({
        fileName: '../evil.mp4',
        content: Buffer.from('evil'),
      });
      const slipForm = new FormData();
      slipForm.append('file', new File([new Uint8Array(zipSlipBuf)], 'slip.zip', { type: 'application/zip' }));
      const slipRes = await app.request('/api/bridge/import/takeout-zip', {
        method: 'POST',
        body: slipForm,
      });
      expect(slipRes.status).toBe(400);
      expect(((await slipRes.json()) as { code: string }).code).toBe('ZIP_SLIP_BLOCKED');

      // 2. Unix symlink entry (0o120000) MUST be blocked
      const symlinkZipBuf = buildRawZipWithSingleEntry({
        fileName: 'Takeout/Google Flow/media/link.mp4',
        content: Buffer.from('/etc/passwd'),
        externalFileAttributes: 0o120777 << 16,
      });
      const symForm = new FormData();
      symForm.append('file', new File([new Uint8Array(symlinkZipBuf)], 'symlink.zip', { type: 'application/zip' }));
      const symRes = await app.request('/api/bridge/import/takeout-zip', {
        method: 'POST',
        body: symForm,
      });
      expect(symRes.status).toBe(400);
      expect(((await symRes.json()) as { code: string }).code).toBe('ZIP_SYMLINK_BLOCKED');

      // 3. Valid synthetic Google Flow Takeout ZIP (real FFmpeg MP4 + JSON prompt sidecar + ingredient PNG)
      const scratchDir = path.join(dir, 'imports', 'scratch_src');
      fs.mkdirSync(scratchDir, { recursive: true });
      const sampleMp4 = path.join(scratchDir, 'clip_01.mp4');
      await generateSampleTake({
        outPath: sampleMp4,
        label: 'TAKEOUT CLIP 01',
        aspectRatio: '16:9',
        resolutionTier: '360p',
        durationSec: 2,
      });
      const samplePng = path.join(scratchDir, 'ingredient_01.png');
      await generateDemoContactSheetGrid({
        outPngPath: samplePng,
        gridLayout: '2x2',
        subjectLabel: 'FLOW REF',
      });

      const validTakeoutZip = await buildArchiverZipBuffer([
        {
          name: 'Takeout/Google Flow/projects.json',
          content: JSON.stringify([{ title: 'Saigon Neon Takeout Project' }]),
        },
        {
          name: 'Takeout/Google Flow/media/clip_01.mp4',
          content: fs.readFileSync(sampleMp4),
        },
        {
          name: 'Takeout/Google Flow/media/clip_01_metadata.json',
          content: JSON.stringify({
            title: 'Canal Market Opening',
            generationParameters: {
              prompt: 'Cinematic dolly in across rain-soaked Neo-Saigon canal market at night',
              negativePrompt: 'blurry, watermark',
              modelName: 'veo-3.1-lite',
            },
          }),
        },
        {
          name: 'Takeout/Google Flow/media/ingredient_01.png',
          content: fs.readFileSync(samplePng),
        },
      ]);

      const validForm = new FormData();
      validForm.append('file', new File([new Uint8Array(validTakeoutZip)], 'Takeout_Flow.zip', { type: 'application/zip' }));
      validForm.append('seriesId', 'series_sg2099_s1');

      const zipImportRes = await app.request('/api/bridge/import/takeout-zip', {
        method: 'POST',
        body: validForm,
      });
      expect(zipImportRes.status).toBe(201);
      const zipBody = (await zipImportRes.json()) as {
        sourceType: string;
        episodeTitle: string;
        totalClipsImported: number;
        importedBibleAssetsCount: number;
        importedClips: Array<{
          shotId: string;
          videoUrl: string;
          lastFrameUrl: string | null;
          promptHydrated: boolean;
          compiledPrompt: string;
          aspectRatio: string;
        }>;
      };
      expect(zipBody.sourceType).toBe('takeout_zip');
      expect(zipBody.episodeTitle).toBe('Saigon Neon Takeout Project');
      expect(zipBody.totalClipsImported).toBe(1);
      expect(zipBody.importedBibleAssetsCount).toBe(1);
      expect(zipBody.importedClips[0]!.promptHydrated).toBe(true);
      expect(zipBody.importedClips[0]!.compiledPrompt).toContain('Neo-Saigon canal market');
      expect(zipBody.importedClips[0]!.lastFrameUrl).toMatch(/^\/api\/artifacts\/.*\.png$/);
      expect(zipBody.importedClips[0]!.aspectRatio).toBe('16:9');

      // 4. Local folder import: blocks unallowed directory, succeeds for allowlisted data/imports/batch/
      const blockedFolderRes = await app.request('/api/bridge/import/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: outsideFolder }),
      });
      expect(blockedFolderRes.status).toBe(403);
      expect(((await blockedFolderRes.json()) as { code: string }).code).toBe('PATH_OUTSIDE_ALLOWLIST');

      const allowedBatchDir = path.join(dir, 'imports', 'flow_batch_01');
      fs.mkdirSync(allowedBatchDir, { recursive: true });
      fs.copyFileSync(sampleMp4, path.join(allowedBatchDir, 'scene_a.mp4'));
      fs.writeFileSync(
        path.join(allowedBatchDir, 'scene_a.json'),
        JSON.stringify({ prompt: 'Drone sweep over misty Bach Dang river at dawn' }),
      );

      const folderRes = await app.request('/api/bridge/import/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folderPath: allowedBatchDir,
          seriesId: 'series_suviet_s1',
          createNewEpisodeTitle: 'Imported Bach Dang Batch',
        }),
      });
      expect(folderRes.status).toBe(201);
      const folderBody = (await folderRes.json()) as {
        sourceType: string;
        episodeTitle: string;
        totalClipsImported: number;
        importedClips: Array<{ promptHydrated: boolean; lastFrameUrl: string | null }>;
      };
      expect(folderBody.sourceType).toBe('local_folder');
      expect(folderBody.episodeTitle).toBe('Imported Bach Dang Batch');
      expect(folderBody.totalClipsImported).toBe(1);
      expect(folderBody.importedClips[0]!.promptHydrated).toBe(true);
      expect(folderBody.importedClips[0]!.lastFrameUrl).toMatch(/^\/api\/artifacts\/.*\.png$/);

      // 5. Multi-clip upload endpoint (supports browser webkitdirectory)
      const uploadForm = new FormData();
      uploadForm.append('files', new File([new Uint8Array(fs.readFileSync(sampleMp4))], 'flow_clip_01.mp4', { type: 'video/mp4' }));
      uploadForm.append(
        'files',
        new File(
          [JSON.stringify({ prompt: 'Uploaded webkitdirectory Flow clip prompt' })],
          'flow_clip_01.json',
          { type: 'application/json' },
        ),
      );
      uploadForm.append('seriesId', 'series_suviet_s1');
      const uploadRes = await app.request('/api/bridge/import/upload-clips', {
        method: 'POST',
        body: uploadForm,
      });
      expect(uploadRes.status).toBe(201);
      const uploadBody = (await uploadRes.json()) as {
        sourceType: string;
        totalClipsImported: number;
        importedClips: Array<{ promptHydrated: boolean; compiledPrompt: string }>;
      };
      expect(uploadBody.sourceType).toBe('upload_clips');
      expect(uploadBody.totalClipsImported).toBe(1);
      expect(uploadBody.importedClips[0]!.promptHydrated).toBe(true);
      expect(uploadBody.importedClips[0]!.compiledPrompt).toContain('webkitdirectory');
    } finally {
      db.close();
    }
  });
});
