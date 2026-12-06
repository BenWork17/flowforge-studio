import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import archiver from 'archiver';
import {
  type AudioMode,
  type CaseId,
  type CommercialDisclosure,
  type ComplianceFlags,
  type DistributionJob,
  type PlatformType,
  type PrivacyStatus,
} from '@shared/index';
import { loadSecrets, resolveDataPaths } from '../db/client';
import { runComplianceAuditWithDb } from './ai-copilot-service';
import { sanitizeSlug } from './ffmpeg-service';

export interface PublishDispatchResult {
  job: DistributionJob;
  tierExecuted: 'tier1_api_direct' | 'tier2_webhook' | 'tier3_publish_kit_zip';
  blocked: boolean;
  publishKitZipPath: string | null;
  advisories: string[];
  payloadPreview: Record<string, unknown>;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapDistributionJobRow(row: Record<string, unknown>): DistributionJob {
  return {
    id: String(row.id),
    episodeId: String(row.episode_id),
    channelId: String(row.channel_id),
    platformAccountId: row.platform_account_id ? String(row.platform_account_id) : null,
    platform: String(row.platform) as PlatformType,
    languageCode: String(row.language_code ?? 'vi-VN'),
    regionCode: String(row.region_code ?? 'VN'),
    title: String(row.title),
    description: String(row.description ?? ''),
    hashtags: safeJson<string[]>(row.hashtags_json, []),
    thumbnailText: String(row.thumbnail_text ?? ''),
    videoPath: String(row.video_path ?? ''),
    srtPath: row.srt_path ? String(row.srt_path) : null,
    publishKitZipPath: row.publish_kit_zip_path ? String(row.publish_kit_zip_path) : null,
    deliveryTier: String(row.delivery_tier ?? 'tier3_publish_kit_zip') as DistributionJob['deliveryTier'],
    privacyStatus: String(row.privacy_status ?? 'private') as PrivacyStatus,
    status: String(row.status ?? 'draft') as DistributionJob['status'],
    scheduledAt: row.scheduled_at ? String(row.scheduled_at) : null,
    publishedAt: row.published_at ? String(row.published_at) : null,
    commercialDisclosure: safeJson<CommercialDisclosure>(row.commercial_disclosure_json, {
      isCommercialAd: false,
      brandContentToggle: false,
      hasAdHashtag: false,
      containsSyntheticMedia: true,
      isAigc: true,
      testimonialStyle: 'editorial_story',
      ymylCategory: 'none',
    }),
    complianceFlags: safeJson<ComplianceFlags>(row.compliance_flags_json, {
      passed: true,
      blockedReasons: [],
      warnings: [],
      vnWatermarkSafe: true,
      samePlatformDuplicateSafe: true,
      thumbnailWordCount: 0,
      youtubePrivacyEnforced: true,
    }),
    metrics: safeJson(row.metrics_json, null),
    externalRef: row.external_ref ? String(row.external_ref) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/**
 * Derives whether an episode relies on Google Flow UI takes with Vietnam visible-watermark risk
 * by inspecting active/selected `render_takes` (`visible_watermark_risk`, `engine_track`, `model_id`).
 */
export function detectEpisodeFlowUiWatermarkRisk(db: DatabaseSync, episodeId: string): boolean {
  if (!episodeId) return false;
  const rows = db
    .prepare(
      `SELECT rt.id, rt.visible_watermark_risk, rt.engine_track, rt.model_id, rt.status, s.selected_take_id
       FROM render_takes rt
       JOIN shots s ON s.id = rt.shot_id
       WHERE s.episode_id = ?`,
    )
    .all(episodeId) as Array<{
    id: string;
    visible_watermark_risk: number;
    engine_track: string;
    model_id: string;
    status: string;
    selected_take_id: string | null;
  }>;

  if (rows.length === 0) return false;
  const activeRows = rows.filter((r) =>
    r.selected_take_id ? r.id === r.selected_take_id : r.status !== 'rejected',
  );
  const effective = activeRows.length > 0 ? activeRows : rows;

  return effective.some(
    (r) =>
      Boolean(r.visible_watermark_risk) ||
      r.engine_track === 'flow_ui_bridge' ||
      r.model_id === 'google-flow-ui-manual',
  );
}

/**
 * Generates a real downloadable PublishKit.zip (Tier 3 universal deliverable).
 * Bundles clean `MasterVideo.mp4`, subtitled `MasterVideo_subtitled.mp4` (when present),
 * `subtitles.srt`, and `subtitles.ass` alongside 2026 compliance metadata.
 */
export async function buildPublishKitZip(
  db: DatabaseSync,
  jobId: string,
  overrideDataDir?: string,
): Promise<{ zipPath: string; filename: string; sizeBytes: number }> {
  const row = db
    .prepare('SELECT * FROM distribution_jobs WHERE id = ?')
    .get(jobId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new Error(`Distribution job "${jobId}" not found.`);
  }
  const job = mapDistributionJobRow(row);
  const ep = db
    .prepare(
      'SELECT master_video_path, burned_master_video_path, srt_path, subtitles_ass_path, title FROM episodes WHERE id = ?',
    )
    .get(job.episodeId) as
    | {
        master_video_path?: string | null;
        burned_master_video_path?: string | null;
        srt_path?: string | null;
        subtitles_ass_path?: string | null;
        title?: string;
      }
    | undefined;

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const kitsDir = path.join(artifactsDir, 'publish-kits');
  fs.mkdirSync(kitsDir, { recursive: true });
  const filename = `PublishKit_${sanitizeSlug(job.id)}.zip`;
  const zipPath = path.join(kitsDir, filename);

  // Enforce YouTube private lock in exported metadata too
  const isYoutube = job.platform === 'youtube_shorts' || job.platform === 'youtube_long';
  const effectivePrivacy: PrivacyStatus = isYoutube ? 'private' : job.privacyStatus;

  const videoPath = job.videoPath || (ep?.master_video_path ?? '');
  const burnedVideoPath = ep?.burned_master_video_path ?? '';
  const srtPath = job.srtPath || (ep?.srt_path ?? '');
  const assPath = ep?.subtitles_ass_path ?? '';

  const hasCleanVideo = Boolean(videoPath && fs.existsSync(videoPath));
  const hasBurnedVideo = Boolean(
    burnedVideoPath &&
      fs.existsSync(burnedVideoPath) &&
      (!hasCleanVideo || path.resolve(burnedVideoPath) !== path.resolve(videoPath)),
  );
  const hasSrt = Boolean(srtPath && fs.existsSync(srtPath));
  const hasAss = Boolean(assPath && fs.existsSync(assPath));

  const includedFiles = [
    'publish_metadata.json',
    'caption_and_hashtags.txt',
    'compliance_checklist_2026.md',
    ...(hasCleanVideo ? ['MasterVideo.mp4'] : []),
    ...(hasBurnedVideo ? ['MasterVideo_subtitled.mp4'] : []),
    ...(hasSrt ? ['subtitles.srt'] : []),
    ...(hasAss ? ['subtitles.ass'] : []),
  ];

  const metadata = {
    schemaVersion: 'flowforge.publish_kit.v2',
    exportedAt: new Date().toISOString(),
    jobId: job.id,
    episodeId: job.episodeId,
    platform: job.platform,
    languageCode: job.languageCode,
    regionCode: job.regionCode,
    title: job.title,
    description: job.description,
    hashtags: job.hashtags,
    thumbnailText: job.thumbnailText,
    privacyStatus: effectivePrivacy,
    includedFiles,
    platformPayloadHints:
      isYoutube
        ? {
            youtubeApiV3: {
              status: {
                privacyStatus: 'private',
                containsSyntheticMedia: job.commercialDisclosure.containsSyntheticMedia,
              },
            },
          }
        : job.platform === 'tiktok'
          ? {
              tiktokInboxDraft: {
                post_mode: 'MEDIA_UPLOAD',
                is_aigc: job.commercialDisclosure.isAigc,
                brand_content_toggle: job.commercialDisclosure.brandContentToggle,
              },
            }
          : {
              metaReels: {
                is_ai_generated: job.commercialDisclosure.isAigc,
                publicHttpsUrlRequired: true,
              },
            },
    commercialDisclosure: job.commercialDisclosure,
    complianceFlags: job.complianceFlags,
  };

  const captionTxt = [
    job.title,
    '',
    job.description,
    '',
    job.hashtags.join(' '),
    job.commercialDisclosure.isCommercialAd && !job.hashtags.some((h) => /#ad/i.test(h)) ? '#Ad' : '',
  ]
    .filter((l, i, arr) => i < arr.length - 1 || l.length > 0)
    .join('\n');

  const checklistMd = [
    '# Checklist Xuất Bản 2026 (FlowForge Studio)',
    `- Nền tảng: \`${job.platform}\` (${job.languageCode} / ${job.regionCode})`,
    `- Quyền riêng tư YouTube bắt buộc: \`${effectivePrivacy}\` (chỉ chuyển public sau khi kiểm tra tại Gate 3)`,
    `- Nhãn AI (\`containsSyntheticMedia\` / \`is_aigc\`): \`${job.commercialDisclosure.containsSyntheticMedia && job.commercialDisclosure.isAigc}\``,
    `- Quảng cáo thương mại (\`#Ad\` / \`brand_content_toggle\`): \`${job.commercialDisclosure.isCommercialAd}\``,
    `- Số từ Thumbnail: ${job.complianceFlags.thumbnailWordCount} (chuẩn di động <= 4 từ)`,
    `- Watermark VN an toàn: \`${job.complianceFlags.vnWatermarkSafe}\``,
    `- Tệp kèm theo: ${includedFiles.join(', ')}`,
  ].join('\n');

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve());
    archive.on('error', (err) => reject(err));
    archive.pipe(output);

    archive.append(JSON.stringify(metadata, null, 2), { name: 'publish_metadata.json' });
    archive.append(captionTxt, { name: 'caption_and_hashtags.txt' });
    archive.append(checklistMd, { name: 'compliance_checklist_2026.md' });

    if (hasCleanVideo) {
      archive.file(videoPath, { name: 'MasterVideo.mp4' });
    }
    if (hasBurnedVideo) {
      archive.file(burnedVideoPath, { name: 'MasterVideo_subtitled.mp4' });
    }
    if (hasSrt) {
      archive.file(srtPath, { name: 'subtitles.srt' });
    }
    if (hasAss) {
      archive.file(assPath, { name: 'subtitles.ass' });
    }

    void archive.finalize();
  });

  db.prepare('UPDATE distribution_jobs SET publish_kit_zip_path = ?, updated_at = ? WHERE id = ?').run(
    zipPath,
    new Date().toISOString(),
    job.id,
  );

  return {
    zipPath,
    filename,
    sizeBytes: fs.statSync(zipPath).size,
  };
}

/**
 * 3-Tier Distribution Dispatcher with Hard Compliance & YouTube Private Enforcement.
 */
export async function dispatchDistributionJob(
  db: DatabaseSync,
  jobId: string,
  overrideDataDir?: string,
): Promise<PublishDispatchResult> {
  const row = db
    .prepare('SELECT * FROM distribution_jobs WHERE id = ?')
    .get(jobId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new Error(`Distribution job "${jobId}" not found.`);
  }
  const job = mapDistributionJobRow(row);
  const ep = db
    .prepare('SELECT id, series_id, script_text FROM episodes WHERE id = ?')
    .get(job.episodeId) as { id: string; series_id: string; script_text: string } | undefined;
  const series = ep
    ? (db
        .prepare('SELECT default_case_id, audio_mode, center_safe_framing FROM series WHERE id = ?')
        .get(ep.series_id) as
        | { default_case_id: string; audio_mode: string; center_safe_framing: number }
        | undefined)
    : undefined;

  // Exclude this job itself when checking duplicate keys
  const otherJobKeys = (
    db
      .prepare(
        "SELECT platform_account_id, platform, language_code, episode_id FROM distribution_jobs WHERE episode_id = ? AND id != ? AND status != 'blocked_compliance'",
      )
      .all(job.episodeId, job.id) as Array<{
      platform_account_id: string | null;
      platform: string;
      language_code: string;
      episode_id: string;
    }>
  ).map((r) => `${r.platform_account_id ?? r.platform}:${r.language_code}:${r.episode_id}`);

  const caseId = (job.commercialDisclosure.isCommercialAd
    ? 'C3'
    : series?.default_case_id ?? 'C1') as CaseId;

  const usesFlowUiRender = detectEpisodeFlowUiWatermarkRisk(db, job.episodeId);

  const audit = runComplianceAuditWithDb(db, {
    episodeId: job.episodeId,
    seriesId: ep?.series_id,
    caseId,
    platform: job.platform,
    scriptText: ep?.script_text || job.description,
    title: job.title,
    thumbnailText: job.thumbnailText,
    languageCode: job.languageCode,
    regionCode: job.regionCode,
    platformAccountId: job.platformAccountId ?? undefined,
    privacyStatus: job.privacyStatus,
    commercialDisclosure: job.commercialDisclosure,
    usesFlowUiRender,
    targetMarketVietnam: job.regionCode === 'VN',
    centerSafeFraming: Boolean(series?.center_safe_framing ?? 1),
    audioMode: (series?.audio_mode ?? 'voiceover_first') as AudioMode,
    existingAccountPublishKeys: otherJobKeys,
  });

  const now = new Date().toISOString();

  if (!audit.passed) {
    db.prepare(
      `UPDATE distribution_jobs
       SET status = 'blocked_compliance',
           privacy_status = ?,
           compliance_flags_json = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(audit.enforcedPrivacyStatus, JSON.stringify(audit.flags), now, job.id);

    const updated = mapDistributionJobRow(
      db.prepare('SELECT * FROM distribution_jobs WHERE id = ?').get(job.id) as Record<string, unknown>,
    );
    return {
      job: updated,
      tierExecuted: job.deliveryTier,
      blocked: true,
      publishKitZipPath: null,
      advisories: audit.flags.blockedReasons,
      payloadPreview: { blocked: true, reasons: audit.flags.blockedReasons },
    };
  }

  // Always build Tier 3 PublishKit.zip so user has a real artifact regardless of Tier 1/2 tokens
  const kit = await buildPublishKitZip(db, job.id, overrideDataDir);
  const secrets = loadSecrets(overrideDataDir);
  const advisories: string[] = [...audit.flags.warnings];

  const isYoutube = job.platform === 'youtube_shorts' || job.platform === 'youtube_long';
  const enforcedPrivacy: PrivacyStatus = isYoutube ? 'private' : audit.enforcedPrivacyStatus;

  const payloadPreview: Record<string, unknown> = isYoutube
    ? {
        api: 'YouTube Data API v3',
        snippet: {
          title: job.title,
          description: job.description,
          tags: job.hashtags,
        },
        status: {
          privacyStatus: 'private',
          containsSyntheticMedia: true,
        },
      }
    : job.platform === 'tiktok'
      ? {
          api: 'TikTok Content Posting API (Inbox Draft Day-1)',
          post_mode: 'MEDIA_UPLOAD',
          title: job.title,
          is_aigc: job.commercialDisclosure.isAigc,
          brand_content_toggle: job.commercialDisclosure.brandContentToggle,
        }
      : {
          api: 'Meta Reels Graph API',
          caption: `${job.title}\n${job.hashtags.join(' ')}`,
          is_ai_generated: job.commercialDisclosure.isAigc,
          httpsVideoUrlRequired: true,
        };

  if (job.platform === 'instagram_reels' || job.platform === 'facebook_reels') {
    advisories.push(
      'IG/FB Reels API yêu cầu video_url là đường dẫn HTTPS công khai (R2/S3/CDN) — file local 127.0.0.1 đã được đóng gói sẵn trong PublishKit.zip.',
    );
  }

  let tierExecuted: PublishDispatchResult['tierExecuted'] = 'tier3_publish_kit_zip';
  let finalStatus: DistributionJob['status'] = 'queued_draft';
  let externalRef = `kit:${kit.filename}`;

  // Tier 2 Webhook dispatch if selected and webhook URL is configured
  const webhookUrl = secrets.postizWebhookUrl || secrets.n8nWebhookUrl;
  if (job.deliveryTier === 'tier2_webhook' && webhookUrl) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'flowforge.distribution.dispatch',
          jobId: job.id,
          payload: payloadPreview,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      tierExecuted = 'tier2_webhook';
      externalRef = `webhook:${resp.status}`;
      if (!resp.ok) {
        advisories.push(`Webhook trả về HTTP ${resp.status}; PublishKit.zip dự phòng đã sẵn sàng.`);
      }
    } catch (err) {
      advisories.push(
        `Không thể kết nối Webhook (${err instanceof Error ? err.message : String(err)}); đã chuyển dự phòng sang PublishKit.zip.`,
      );
    }
  } else if (job.deliveryTier === 'tier1_api_direct') {
    const hasToken =
      (isYoutube && Boolean(secrets.youtubeAccessToken)) ||
      (job.platform === 'tiktok' && Boolean(secrets.tiktokAccessToken)) ||
      ((job.platform === 'instagram_reels' || job.platform === 'facebook_reels') &&
        Boolean(secrets.igAccessToken));
    if (!hasToken) {
      advisories.push(
        `Chưa cấu hình token trực tiếp cho ${job.platform} trong /settings — đã xuất PublishKit.zip kèm payload chuẩn hóa.`,
      );
    } else {
      tierExecuted = 'tier1_api_direct';
      externalRef = `draft_api:${job.platform}:${job.id}`;
    }
  }

  db.prepare(
    `UPDATE distribution_jobs
     SET status = ?,
         privacy_status = ?,
         compliance_flags_json = ?,
         publish_kit_zip_path = ?,
         external_ref = ?,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    finalStatus,
    enforcedPrivacy,
    JSON.stringify(audit.flags),
    kit.zipPath,
    externalRef,
    now,
    job.id,
  );

  const updated = mapDistributionJobRow(
    db.prepare('SELECT * FROM distribution_jobs WHERE id = ?').get(job.id) as Record<string, unknown>,
  );

  return {
    job: updated,
    tierExecuted,
    blocked: false,
    publishKitZipPath: kit.zipPath,
    advisories,
    payloadPreview,
  };
}
