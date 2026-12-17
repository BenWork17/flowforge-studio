import type { DatabaseSync } from 'node:sqlite';

/**
 * Initializes all 17 relational tables for FlowForge Studio on built-in `node:sqlite`.
 *
 * Key architecture guarantees:
 * - `batch_runs` + `workflow_runs.batch_run_id` support multi-episode batch fan-out.
 * - `workflow_runs` intentionally omits any single `current_node_id` column so multiple
 *   parallel branches and simultaneous `paused_human` nodes are tracked accurately in `node_executions`.
 * - `distribution_jobs.privacy_status` defaults strictly to `'private'` (YouTube Nov 2, 2026 rule).
 */
export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      niche TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'vi-VN',
      default_aspect_ratio TEXT NOT NULL DEFAULT '9:16',
      default_case_id TEXT NOT NULL DEFAULT 'C2',
      target_platform TEXT NOT NULL DEFAULT 'youtube_shorts',
      weekly_cadence_target INTEGER NOT NULL DEFAULT 3,
      style_manifesto TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_accounts (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      handle TEXT NOT NULL,
      region_code TEXT NOT NULL DEFAULT 'VN',
      language_code TEXT NOT NULL DEFAULT 'vi-VN',
      auth_mode TEXT NOT NULL DEFAULT 'manual_kit',
      account_ref TEXT NOT NULL DEFAULT '',
      connected INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visual_bibles (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      style_token TEXT NOT NULL,
      lighting_lock TEXT NOT NULL DEFAULT '',
      color_palette_json TEXT NOT NULL DEFAULT '[]',
      lens_grammar TEXT NOT NULL DEFAULT '',
      audio_theme TEXT NOT NULL DEFAULT '',
      negative_prompt_global TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bible_assets (
      id TEXT PRIMARY KEY,
      bible_id TEXT NOT NULL REFERENCES visual_bibles(id) ON DELETE CASCADE,
      asset_type TEXT NOT NULL,
      name TEXT NOT NULL,
      role_tag TEXT NOT NULL DEFAULT '',
      prompt_token TEXT NOT NULL DEFAULT '',
      file_path TEXT NOT NULL DEFAULT '',
      preview_url TEXT NOT NULL DEFAULT '',
      grid_layout TEXT NOT NULL DEFAULT 'none',
      parent_asset_id TEXT REFERENCES bible_assets(id) ON DELETE SET NULL,
      lock_metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS series (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      bible_id TEXT REFERENCES visual_bibles(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      premise TEXT NOT NULL DEFAULT '',
      audio_mode TEXT NOT NULL DEFAULT 'voiceover_first',
      default_case_id TEXT NOT NULL DEFAULT 'C2',
      aspect_ratio TEXT NOT NULL DEFAULT '9:16',
      target_duration_sec INTEGER NOT NULL DEFAULT 60,
      center_safe_framing INTEGER NOT NULL DEFAULT 1,
      next_episode_tuning_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      episode_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      hook_text TEXT NOT NULL DEFAULT '',
      synopsis TEXT NOT NULL DEFAULT '',
      script_text TEXT NOT NULL DEFAULT '',
      thumbnail_title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      state_in_json TEXT NOT NULL,
      state_out_json TEXT,
      hook_json TEXT,
      anti_slop_report_json TEXT,
      human_audit_log_json TEXT NOT NULL DEFAULT '[]',
      master_video_path TEXT,
      srt_path TEXT,
      voiceover_path TEXT,
      voiceover_config_json TEXT,
      bgm_path TEXT,
      bgm_volume_db REAL NOT NULL DEFAULT -18,
      subtitles_ass_path TEXT,
      burned_master_video_path TEXT,
      finishing_config_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scenes (
      id TEXT PRIMARY KEY,
      episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      scene_number INTEGER NOT NULL,
      location_asset_id TEXT REFERENCES bible_assets(id) ON DELETE SET NULL,
      time_of_day TEXT NOT NULL DEFAULT 'night',
      mood TEXT NOT NULL DEFAULT 'cinematic',
      summary TEXT NOT NULL DEFAULT '',
      narration_text TEXT NOT NULL DEFAULT '',
      duration_sec REAL NOT NULL DEFAULT 12
    );

    CREATE TABLE IF NOT EXISTS shots (
      id TEXT PRIMARY KEY,
      scene_id TEXT NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
      episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      shot_code TEXT NOT NULL,
      shot_index INTEGER NOT NULL,
      operation_mode TEXT NOT NULL DEFAULT 'ingredients_to_video',
      model_id TEXT NOT NULL DEFAULT 'gemini-omni-1.2-flash',
      aspect_ratio TEXT NOT NULL DEFAULT '9:16',
      resolution TEXT NOT NULL DEFAULT '720p',
      duration_sec REAL NOT NULL DEFAULT 6,
      audio_mode TEXT NOT NULL DEFAULT 'voiceover_first',
      camera_movement TEXT NOT NULL DEFAULT 'dolly_in',
      reference_asset_ids_json TEXT NOT NULL DEFAULT '[]',
      start_frame_path TEXT,
      end_frame_path TEXT,
      narration_vi TEXT NOT NULL DEFAULT '',
      subtitle_text TEXT NOT NULL DEFAULT '',
      transition_type TEXT NOT NULL DEFAULT 'cut',
      branch_role TEXT NOT NULL DEFAULT 'main',
      extend_step_count INTEGER NOT NULL DEFAULT 0,
      center_safe_framing INTEGER NOT NULL DEFAULT 1,
      product_plate_locked INTEGER NOT NULL DEFAULT 0,
      prompt_dna_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      selected_take_id TEXT,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS render_takes (
      id TEXT PRIMARY KEY,
      shot_id TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
      take_number INTEGER NOT NULL,
      engine_track TEXT NOT NULL,
      model_id TEXT NOT NULL,
      resolution TEXT NOT NULL,
      duration_sec REAL NOT NULL,
      file_path TEXT NOT NULL,
      last_frame_path TEXT,
      trim_start_sec REAL NOT NULL DEFAULT 0,
      trim_end_sec REAL,
      keyframes_json TEXT,
      reroll_reason TEXT,
      status TEXT NOT NULL DEFAULT 'generated',
      visible_watermark_risk INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      flow_credits_used REAL NOT NULL DEFAULT 0,
      audit_report_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_blueprints (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      vietnamese_title TEXT NOT NULL,
      tagline TEXT NOT NULL,
      node_count INTEGER NOT NULL,
      default_aspect_ratio TEXT NOT NULL,
      default_audio_mode TEXT NOT NULL,
      default_graph_json TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      case_id TEXT NOT NULL,
      channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
      series_id TEXT REFERENCES series(id) ON DELETE SET NULL,
      episode_id TEXT REFERENCES episodes(id) ON DELETE SET NULL,
      upstream_ref_attached INTEGER NOT NULL DEFAULT 0,
      launch_params_json TEXT NOT NULL DEFAULT '{}',
      graph_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batch_runs (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      series_id TEXT REFERENCES series(id) ON DELETE SET NULL,
      episode_ids_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      max_concurrency INTEGER NOT NULL DEFAULT 4,
      completed_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      total_count INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      batch_run_id TEXT REFERENCES batch_runs(id) ON DELETE SET NULL,
      episode_id TEXT REFERENCES episodes(id) ON DELETE SET NULL,
      case_id TEXT NOT NULL,
      execution_mode TEXT NOT NULL DEFAULT 'dry_run',
      status TEXT NOT NULL DEFAULT 'pending',
      total_estimated_cost_usd REAL NOT NULL DEFAULT 0,
      total_flow_credits REAL NOT NULL DEFAULT 0,
      started_at TEXT,
      finished_at TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS node_executions (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      node_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempt INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 2,
      branch_taken TEXT,
      input_json TEXT,
      output_json TEXT,
      artifacts_json TEXT NOT NULL DEFAULT '[]',
      logs_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT,
      finished_at TEXT,
      error_message TEXT,
      UNIQUE(run_id, node_id)
    );

    CREATE TABLE IF NOT EXISTS distribution_jobs (
      id TEXT PRIMARY KEY,
      episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      platform_account_id TEXT REFERENCES platform_accounts(id) ON DELETE SET NULL,
      platform TEXT NOT NULL,
      language_code TEXT NOT NULL DEFAULT 'vi-VN',
      region_code TEXT NOT NULL DEFAULT 'VN',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      thumbnail_text TEXT NOT NULL DEFAULT '',
      video_path TEXT NOT NULL DEFAULT '',
      srt_path TEXT,
      publish_kit_zip_path TEXT,
      delivery_tier TEXT NOT NULL DEFAULT 'tier3_publish_kit_zip',
      privacy_status TEXT NOT NULL DEFAULT 'private',
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_at TEXT,
      published_at TEXT,
      commercial_disclosure_json TEXT NOT NULL,
      compliance_flags_json TEXT NOT NULL,
      metrics_json TEXT,
      external_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_assist_logs (
      id TEXT PRIMARY KEY,
      feature TEXT NOT NULL,
      mode TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT 'global',
      entity_id TEXT NOT NULL DEFAULT '',
      input_summary TEXT NOT NULL,
      output_summary TEXT NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS n8n_bridge_callbacks (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      n8n_execution_id TEXT NOT NULL,
      resume_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      resumed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS explainer_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      style_preset_id TEXT NOT NULL DEFAULT 'vox_editorial',
      aspect_ratio TEXT NOT NULL DEFAULT '16:9',
      fps INTEGER NOT NULL DEFAULT 60,
      resolution_tier TEXT NOT NULL DEFAULT '1080p',
      scenes_json TEXT NOT NULL DEFAULT '[]',
      audio_config_json TEXT NOT NULL DEFAULT '{}',
      output_video_path TEXT,
      burned_video_path TEXT,
      srt_path TEXT,
      ass_path TEXT,
      metrics_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_series_channel ON series(channel_id);
    CREATE INDEX IF NOT EXISTS idx_episodes_series ON episodes(series_id, episode_number);
    CREATE INDEX IF NOT EXISTS idx_shots_episode ON shots(episode_id, shot_index);
    CREATE INDEX IF NOT EXISTS idx_takes_shot ON render_takes(shot_id, take_number);
    CREATE INDEX IF NOT EXISTS idx_runs_workflow ON workflow_runs(workflow_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_runs_batch ON workflow_runs(batch_run_id);
    CREATE INDEX IF NOT EXISTS idx_node_exec_run ON node_executions(run_id, status);
    CREATE INDEX IF NOT EXISTS idx_dist_episode ON distribution_jobs(episode_id, platform);
    CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_assist_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_n8n_callbacks_run ON n8n_bridge_callbacks(run_id, status);
    CREATE INDEX IF NOT EXISTS idx_explainer_projects_updated ON explainer_projects(updated_at DESC);
  `);

  ensureSchemaMigrations(db);
}

interface ColumnMigrationSpec {
  table: 'shots' | 'render_takes' | 'episodes';
  column: string;
  definition: string;
}

const COLUMN_MIGRATIONS: readonly ColumnMigrationSpec[] = [
  // shots
  { table: 'shots', column: 'narration_vi', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'shots', column: 'subtitle_text', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'shots', column: 'transition_type', definition: "TEXT NOT NULL DEFAULT 'cut'" },
  { table: 'shots', column: 'branch_role', definition: "TEXT NOT NULL DEFAULT 'main'" },
  // render_takes
  { table: 'render_takes', column: 'trim_start_sec', definition: 'REAL NOT NULL DEFAULT 0' },
  { table: 'render_takes', column: 'trim_end_sec', definition: 'REAL' },
  { table: 'render_takes', column: 'keyframes_json', definition: 'TEXT' },
  { table: 'render_takes', column: 'reroll_reason', definition: 'TEXT' },
  // episodes
  { table: 'episodes', column: 'voiceover_path', definition: 'TEXT' },
  { table: 'episodes', column: 'voiceover_config_json', definition: 'TEXT' },
  { table: 'episodes', column: 'bgm_path', definition: 'TEXT' },
  { table: 'episodes', column: 'bgm_volume_db', definition: 'REAL NOT NULL DEFAULT -18' },
  { table: 'episodes', column: 'subtitles_ass_path', definition: 'TEXT' },
  { table: 'episodes', column: 'burned_master_video_path', definition: 'TEXT' },
  { table: 'episodes', column: 'finishing_config_json', definition: 'TEXT' },
];

/**
 * Idempotent schema migration helper using `PRAGMA table_info(...)` so existing
 * SQLite databases seamlessly gain all Tier-1 NLE finishing, multi-take trim,
 * keyframe QA, and audio columns without dropping user data.
 */
export function ensureSchemaMigrations(db: DatabaseSync): string[] {
  const added: string[] = [];
  const columnCache = new Map<string, Set<string>>();

  const getTableColumns = (table: string): Set<string> => {
    const cached = columnCache.get(table);
    if (cached) return cached;
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
    const cols = new Set(rows.map((r) => String(r.name ?? '').toLowerCase()).filter(Boolean));
    columnCache.set(table, cols);
    return cols;
  };

  for (const spec of COLUMN_MIGRATIONS) {
    const existingCols = getTableColumns(spec.table);
    if (existingCols.size === 0) {
      // Table does not exist yet
      continue;
    }
    if (!existingCols.has(spec.column.toLowerCase())) {
      db.exec(`ALTER TABLE ${spec.table} ADD COLUMN ${spec.column} ${spec.definition};`);
      existingCols.add(spec.column.toLowerCase());
      added.push(`${spec.table}.${spec.column}`);
    }
  }

  return added;
}
