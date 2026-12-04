import type { DatabaseSync } from 'node:sqlite';
import { resolveDataPaths } from '../db/client';
import { validateN8nResumeUrl } from './extension-security';
import { toArtifactUrlIfWithin } from './ffmpeg-service';

export interface N8nCallbackDispatchResult {
  callbackId: string;
  n8nExecutionId: string;
  resumeUrl: string;
  status: 'resumed' | 'failed';
  httpStatus?: number;
  error?: string;
}

/**
 * Fires any waiting `n8n_bridge_callbacks` rows for `runId` after the director
 * resumes or completes a FlowForge run (from Chrome Side-Panel, /bridge, or /studio).
 * Gracefully catches network/HTTP failures so FlowForge resume never fails.
 */
export async function dispatchN8nCallbacksForRun(
  db: DatabaseSync,
  runId: string,
  overrideDataDir?: string,
  extraPayload?: Record<string, unknown>,
): Promise<N8nCallbackDispatchResult[]> {
  const waitingRows = db
    .prepare(
      `SELECT id, run_id, node_id, n8n_execution_id, resume_url, payload_json
       FROM n8n_bridge_callbacks
       WHERE run_id = ? AND status = 'waiting'`,
    )
    .all(runId) as Array<{
    id: string;
    run_id: string;
    node_id: string;
    n8n_execution_id: string;
    resume_url: string;
    payload_json: string;
  }>;

  if (waitingRows.length === 0) return [];

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const runRow = db
    .prepare('SELECT id, workflow_id, episode_id, case_id, status FROM workflow_runs WHERE id = ?')
    .get(runId) as
    | {
        id: string;
        workflow_id: string;
        episode_id: string | null;
        case_id: string;
        status: string;
      }
    | undefined;

  const takes = runRow?.episode_id
    ? (db
        .prepare(
          `SELECT rt.id, rt.shot_id, rt.take_number, rt.file_path, rt.last_frame_path,
                  rt.duration_sec, rt.resolution, rt.status, s.shot_code
           FROM render_takes rt
           JOIN shots s ON s.id = rt.shot_id
           WHERE s.episode_id = ?
           ORDER BY s.shot_index ASC, rt.take_number DESC`,
        )
        .all(runRow.episode_id) as Array<Record<string, unknown>>)
    : [];

  const formattedTakes = takes.map((t) => ({
    takeId: String(t.id),
    shotId: String(t.shot_id),
    shotCode: String(t.shot_code),
    takeNumber: Number(t.take_number),
    status: String(t.status),
    resolution: String(t.resolution),
    durationSec: Number(t.duration_sec),
    videoUrl: toArtifactUrlIfWithin(artifactsDir, String(t.file_path)) ?? '',
    lastFrameUrl: toArtifactUrlIfWithin(
      artifactsDir,
      t.last_frame_path ? String(t.last_frame_path) : null,
    ),
  }));

  const results: N8nCallbackDispatchResult[] = [];

  for (const row of waitingRows) {
    const now = new Date().toISOString();
    let safeUrl: string;
    try {
      // Defense-in-depth SSRF check right before outbound POST
      safeUrl = validateN8nResumeUrl(row.resume_url, overrideDataDir);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      db.prepare(
        `UPDATE n8n_bridge_callbacks
         SET status = 'failed', payload_json = ?, resumed_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify({ error: msg, blockedAt: now }), now, row.id);
      results.push({
        callbackId: row.id,
        n8nExecutionId: row.n8n_execution_id,
        resumeUrl: row.resume_url,
        status: 'failed',
        error: msg,
      });
      continue;
    }

    const callbackBody = {
      source: 'flowforge-studio',
      callbackId: row.id,
      runId,
      nodeId: row.node_id,
      n8nExecutionId: row.n8n_execution_id,
      caseId: runRow?.case_id ?? null,
      runStatus: runRow?.status ?? 'completed',
      episodeId: runRow?.episode_id ?? null,
      takes: formattedTakes,
      resumedAt: now,
      ...(extraPayload ?? {}),
    };

    try {
      const response = await fetch(safeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FlowForge-Callback-Id': row.id,
        },
        body: JSON.stringify(callbackBody),
        signal: AbortSignal.timeout(10_000),
      });

      if (response.ok) {
        db.prepare(
          `UPDATE n8n_bridge_callbacks
           SET status = 'resumed', payload_json = ?, resumed_at = ?
           WHERE id = ?`,
        ).run(
          JSON.stringify({ httpStatus: response.status, resumedAt: now, takeCount: formattedTakes.length }),
          now,
          row.id,
        );
        results.push({
          callbackId: row.id,
          n8nExecutionId: row.n8n_execution_id,
          resumeUrl: safeUrl,
          status: 'resumed',
          httpStatus: response.status,
        });
      } else {
        const errText = await response.text().catch(() => '');
        db.prepare(
          `UPDATE n8n_bridge_callbacks
           SET status = 'failed', payload_json = ?, resumed_at = ?
           WHERE id = ?`,
        ).run(
          JSON.stringify({ httpStatus: response.status, error: errText.slice(0, 400), failedAt: now }),
          now,
          row.id,
        );
        results.push({
          callbackId: row.id,
          n8nExecutionId: row.n8n_execution_id,
          resumeUrl: safeUrl,
          status: 'failed',
          httpStatus: response.status,
          error: `HTTP ${response.status}`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      db.prepare(
        `UPDATE n8n_bridge_callbacks
         SET status = 'failed', payload_json = ?, resumed_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify({ error: msg, failedAt: now }), now, row.id);
      results.push({
        callbackId: row.id,
        n8nExecutionId: row.n8n_execution_id,
        resumeUrl: safeUrl,
        status: 'failed',
        error: msg,
      });
    }
  }

  return results;
}
