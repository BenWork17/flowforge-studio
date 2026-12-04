import type { DatabaseSync } from 'node:sqlite';
import {
  CASE_BLUEPRINTS,
  CASE_BLUEPRINT_LIST,
  type CommercialDisclosure,
  type ComplianceFlags,
  type EpisodeStateLedger,
  type ShotPromptDna,
} from '@shared/index';
import { withTransaction } from './client';
import { initializeSchema } from './schema';

export interface SeedSummary {
  seeded: boolean;
  resetPerformed: boolean;
  counts: {
    caseBlueprints: number;
    channels: number;
    bibles: number;
    bibleAssets: number;
    series: number;
    episodes: number;
    workflows: number;
    distributionJobs: number;
  };
}

export const DEMO_CHANNEL_IDS = ['ch_saigon_2099', 'ch_su_viet'] as const;
export const DEMO_WORKFLOW_IDS = [
  'wf_c1_suviet_doc',
  'wf_c2_sg2099_drama',
  'wf_c3_coffee_ugc',
] as const;

export interface ClearDemoResult {
  deletedChannels: number;
  deletedWorkflows: number;
  remainingChannels: number;
}

/**
 * Deletes ONLY seeded demo channels (`ch_saigon_2099`, `ch_su_viet`) and seeded demo
 * workflows (`wf_c1_suviet_doc`, `wf_c2_sg2099_drama`, `wf_c3_coffee_ugc`) while
 * preserving all user-created projects, channels, Visual Bibles, and workflows.
 */
export function clearDemoData(db: DatabaseSync): ClearDemoResult {
  initializeSchema(db);
  syncCaseBlueprints(db);

  let deletedChannels = 0;
  let deletedWorkflows = 0;

  withTransaction(db, () => {
    const delWf = db.prepare('DELETE FROM workflows WHERE id = ?');
    for (const wfId of DEMO_WORKFLOW_IDS) {
      deletedWorkflows += Number(delWf.run(wfId).changes ?? 0);
    }

    const delCh = db.prepare('DELETE FROM channels WHERE id = ?');
    for (const chId of DEMO_CHANNEL_IDS) {
      deletedChannels += Number(delCh.run(chId).changes ?? 0);
    }
  });

  const remainingChannels = (
    db.prepare('SELECT COUNT(*) AS count FROM channels').get() as { count: number }
  ).count;

  return {
    deletedChannels,
    deletedWorkflows,
    remainingChannels,
  };
}

export function seedDatabase(
  db: DatabaseSync,
  options?: { forceReset?: boolean; skipDemoSeed?: boolean },
): SeedSummary {
  initializeSchema(db);

  const forceReset = options?.forceReset ?? false;
  if (!forceReset && options?.skipDemoSeed) {
    syncCaseBlueprints(db);
    return {
      seeded: false,
      resetPerformed: false,
      counts: readCounts(db),
    };
  }

  const existingChannelCount = (
    db.prepare('SELECT COUNT(*) AS count FROM channels').get() as { count: number }
  ).count;

  if (!forceReset && existingChannelCount > 0) {
    // Still ensure all 6 case blueprints stay synced
    syncCaseBlueprints(db);
    return {
      seeded: false,
      resetPerformed: false,
      counts: readCounts(db),
    };
  }

  const now = new Date().toISOString();

  withTransaction(db, () => {
    if (forceReset) {
      db.exec(`
        DELETE FROM n8n_bridge_callbacks;
        DELETE FROM ai_assist_logs;
        DELETE FROM distribution_jobs;
        DELETE FROM node_executions;
        DELETE FROM workflow_runs;
        DELETE FROM batch_runs;
        DELETE FROM workflows;
        DELETE FROM render_takes;
        DELETE FROM shots;
        DELETE FROM scenes;
        DELETE FROM episodes;
        DELETE FROM series;
        DELETE FROM bible_assets;
        DELETE FROM visual_bibles;
        DELETE FROM platform_accounts;
        DELETE FROM channels;
        DELETE FROM case_blueprints;
      `);
    }

    syncCaseBlueprints(db);

    // ----------------------------------------------------------------------
    // 1. Channels (2 flagship Vietnamese multi-channel studios)
    // ----------------------------------------------------------------------
    const insertChannel = db.prepare(`
      INSERT INTO channels (
        id, name, slug, niche, language, default_aspect_ratio,
        default_case_id, target_platform, weekly_cadence_target,
        style_manifesto, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertChannel.run(
      'ch_saigon_2099',
      'Sài Gòn 2099',
      'sai-gon-2099',
      'Sci-Fi Cyberpunk Micro-Drama & Thương Mại Đô Thị Tương Lai',
      'vi-VN',
      '9:16',
      'C2',
      'youtube_shorts',
      3,
      'Mưa đêm neon ngọc lam & hổ phách, kiến trúc chung cư cũ hòa trộn hologram, nhịp dựng chặt 60 giây có cliffhanger nối tập.',
      now,
      now,
    );

    insertChannel.run(
      'ch_su_viet',
      'Sử Việt Điện Ảnh',
      'su-viet-dien-anh',
      'Lịch Sử Việt Nam & Tài Liệu Kể Chuyện Không Lộ Mặt (Audio-First)',
      'vi-VN',
      '16:9',
      'C1',
      'youtube_long',
      2,
      'Phong cách ánh sáng tranh sơn mài kết hợp ống kính 35mm anamorphic, giọng đọc trầm chuẩn thanh điệu tiếng Việt, kiểm chứng sử liệu chặt tại Gate 1.',
      now,
      now,
    );

    // ----------------------------------------------------------------------
    // 2. Platform Accounts (Multi-region separation for C5 Duplicate Guard)
    // ----------------------------------------------------------------------
    const insertAccount = db.prepare(`
      INSERT INTO platform_accounts (
        id, channel_id, platform, handle, region_code, language_code,
        auth_mode, account_ref, connected, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertAccount.run('acc_sg2099_yt_vn', 'ch_saigon_2099', 'youtube_shorts', '@Saigon2099Official', 'VN', 'vi-VN', 'manual_kit', 'yt_sg2099_vn', 0, now);
    insertAccount.run('acc_sg2099_tt_vn', 'ch_saigon_2099', 'tiktok', '@saigon2099.vn', 'VN', 'vi-VN', 'manual_kit', 'tt_sg2099_vn', 0, now);
    insertAccount.run('acc_sg2099_yt_en', 'ch_saigon_2099', 'youtube_shorts', '@Saigon2099GlobalEN', 'US', 'en-US', 'manual_kit', 'yt_sg2099_en', 0, now);

    insertAccount.run('acc_suviet_yt_vn', 'ch_su_viet', 'youtube_long', '@SuVietDienAnh', 'VN', 'vi-VN', 'manual_kit', 'yt_suviet_vn', 0, now);
    insertAccount.run('acc_suviet_shorts_vn', 'ch_su_viet', 'youtube_shorts', '@SuVietShorts', 'VN', 'vi-VN', 'manual_kit', 'yt_suviet_shorts_vn', 0, now);
    insertAccount.run('acc_suviet_yt_en', 'ch_su_viet', 'youtube_long', '@VietHistoryCinemaEN', 'US', 'en-US', 'manual_kit', 'yt_suviet_en', 0, now);

    // ----------------------------------------------------------------------
    // 3. Visual Bibles & Bible Assets (Characters, Locations, Product Plate)
    // ----------------------------------------------------------------------
    const insertBible = db.prepare(`
      INSERT INTO visual_bibles (
        id, channel_id, name, style_token, lighting_lock, color_palette_json,
        lens_grammar, audio_theme, negative_prompt_global, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertBible.run(
      'bible_saigon_2099',
      'ch_saigon_2099',
      'Visual Bible — Sài Gòn 2099',
      'Neo-Saigon cyberpunk rain-soaked realism, wet asphalt reflections, 35mm anamorphic film grain',
      'Teal-cyan neon rim light (#06b6d4) contrasted with warm amber street-food lanterns (#f59e0b)',
      JSON.stringify(['#0f172a', '#06b6d4', '#f59e0b', '#e11d48', '#e2e8f0']),
      '35mm anamorphic T2.0, center-safe vertical framing, slow dolly and micro handheld',
      'Dark synthwave pulse mixed with distant Saigon rain ambience, voiceover-first mix',
      'cartoon, oversaturated plastic skin, garbled Vietnamese street signs, watermark, morphing hands',
      now,
      now,
    );

    insertBible.run(
      'bible_su_viet',
      'ch_su_viet',
      'Visual Bible — Sử Việt Điện Ảnh',
      'Cinematic Vietnamese historical epic, lacquer-painting gold and vermilion accents, atmospheric river mist',
      'Golden hour low-angle shafts breaking through dense river fog, rim-lit armor and wooden hulls',
      JSON.stringify(['#1c1917', '#b45309', '#991b1b', '#d6d3d1', '#0f766e']),
      '50mm prime cinematic wide & medium B-roll, center-safe composition ready for 9:16 crop',
      'Traditional đàn tranh and trống đồng cinematic percussion (Lyria 3.5), clear Vietnamese baritone VO',
      'modern skyscrapers, anachronistic plastic, distorted faces, lips moving out of sync, watermark',
      now,
      now,
    );

    const insertAsset = db.prepare(`
      INSERT INTO bible_assets (
        id, bible_id, asset_type, name, role_tag, prompt_token,
        file_path, preview_url, grid_layout, parent_asset_id, lock_metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertAsset.run(
      'asset_linh_char',
      'bible_saigon_2099',
      'character',
      'Linh — Hacker Kênh Tẻ',
      'PROTAGONIST',
      'Vietnamese woman in her mid-20s with sharp eyes, short dark bob hair, translucent rain parka with cyan LED trim, silver bone-conduction earpiece',
      '',
      '',
      'none',
      null,
      JSON.stringify({
        colorHexes: ['#06b6d4', '#1e293b'],
        wardrobeLock: 'Áo khoác mưa trong suốt viền LED xanh ngọc, tai nghe cốt truyền bạc bên tai trái',
        packagingLocked: false,
      }),
      now,
    );

    insertAsset.run(
      'asset_khang_char',
      'bible_saigon_2099',
      'character',
      'Khang — Cựu Thám Tử Cơ Khí',
      'DEUTERAGONIST',
      'Weathered Vietnamese man in his late 30s, slate-grey leather trench coat, scratched brushed-titanium prosthetic right forearm',
      '',
      '',
      'none',
      null,
      JSON.stringify({
        colorHexes: ['#475569', '#f59e0b'],
        wardrobeLock: 'Áo măng-tô da xám tro, cánh tay phải hợp kim titan xước',
        packagingLocked: false,
      }),
      now,
    );

    insertAsset.run(
      'asset_cho_dem_loc',
      'bible_saigon_2099',
      'location',
      'Chợ Đêm Nổi Kênh Tẻ 2099',
      'PRIMARY_LOCATION',
      'Elevated neon canal market in Neo-Saigon 2099, floating noodle stalls beneath holographic highway arches in steady tropical rain',
      '',
      '',
      'none',
      null,
      JSON.stringify({
        colorHexes: ['#0f172a', '#06b6d4', '#f59e0b'],
        packagingLocked: false,
      }),
      now,
    );

    insertAsset.run(
      'asset_coffee_product_plate',
      'bible_saigon_2099',
      'product_plate',
      'Cà Phê Phin Lạnh Đắk Lắk — Lon 250ml (C3 Locked Plate)',
      'LOCKED_PRODUCT_PLATE',
      'Exact locked product from the reference image, matte basalt aluminum 250ml cold-brew coffee can, preserve original packaging unmodified',
      '',
      '',
      'none',
      null,
      JSON.stringify({
        colorHexes: ['#292524', '#d97706', '#fef3c7'],
        packagingLocked: true,
        brandLabelExactText: 'PHIN LẠNH ĐẮK LẮK 250ML',
      }),
      now,
    );

    insertAsset.run(
      'asset_bach_dang_loc',
      'bible_su_viet',
      'location',
      'Cửa Biển Bạch Đằng 938',
      'HISTORICAL_LOCATION',
      'Vast misty river estuary in 10th-century Vietnam, limestone karsts in background, dark swirling tidal currents at dawn',
      '',
      '',
      'none',
      null,
      JSON.stringify({
        colorHexes: ['#1c1917', '#b45309', '#0f766e'],
        packagingLocked: false,
      }),
      now,
    );

    insertAsset.run(
      'asset_coc_go_prop',
      'bible_su_viet',
      'prop',
      'Bãi Cọc Gỗ Lim Bịt Sắt',
      'SIGNATURE_PROP',
      'Massive sharpened ironwood stakes tipped with forged dark iron spikes emerging vertically from receding muddy river water',
      '',
      '',
      'none',
      null,
      JSON.stringify({
        colorHexes: ['#44403c', '#78350f'],
        packagingLocked: false,
      }),
      now,
    );

    // ----------------------------------------------------------------------
    // 4. Series & Episodes (with authentic State[N-1] -> State[N] Ledger)
    // ----------------------------------------------------------------------
    const insertSeries = db.prepare(`
      INSERT INTO series (
        id, channel_id, bible_id, title, premise, audio_mode, default_case_id,
        aspect_ratio, target_duration_sec, center_safe_framing,
        next_episode_tuning_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertSeries.run(
      'series_sg2099_s1',
      'ch_saigon_2099',
      'bible_saigon_2099',
      'Mùa 1: Tín Hiệu Kênh Tẻ',
      'Linh vô tình giải mã một con chip ký ức trôi dạt ở Chợ Đêm Nổi Kênh Tẻ, kích hoạt cuộc truy đuổi khắp Sài Gòn năm 2099.',
      'voiceover_first',
      'C2',
      '9:16',
      60,
      1,
      null,
      now,
      now,
    );

    insertSeries.run(
      'series_suviet_s1',
      'ch_su_viet',
      'bible_su_viet',
      'Những Trận Đánh Định Mệnh',
      'Chuỗi phim tài liệu điện ảnh ngắn tái hiện chiến thuật quân sự kinh điển của dân tộc Việt Nam theo chuẩn Audio-First.',
      'voiceover_first',
      'C1',
      '16:9',
      60,
      1,
      null,
      now,
      now,
    );

    const insertEpisode = db.prepare(`
      INSERT INTO episodes (
        id, series_id, episode_number, title, hook_text, synopsis, script_text,
        thumbnail_title, status, state_in_json, state_out_json, hook_json,
        anti_slop_report_json, human_audit_log_json, master_video_path, srt_path,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const sgEp1StateIn: EpisodeStateLedger = {
      episodeNumber: 0,
      worldStateSummary: 'Sài Gòn năm 2099 chìm trong tuần mưa axit nhẹ; lưới giám sát Quận 4 vừa chuyển sang chế độ phong tỏa mềm.',
      characters: [
        {
          name: 'Linh',
          location: 'Sạp linh kiện nổi Kênh Tẻ',
          wardrobe: 'Áo khoác mưa trong suốt viền LED xanh ngọc',
          physicalCondition: 'Khỏe mạnh, cảnh giác',
          emotionalArc: 'Tò mò nhưng thận trọng',
          propsHeld: ['Máy đọc dữ liệu cầm tay'],
        },
        {
          name: 'Khang',
          location: 'Cầu vượt bộ hành Quận 4',
          wardrobe: 'Áo măng-tô da xám tro, tay phải titan',
          physicalCondition: 'Vết xước cũ ở khớp cổ tay cơ khí',
          emotionalArc: 'Lạnh lùng truy tìm dấu vết tín hiệu',
          propsHeld: ['Máy quét tần số'],
        },
      ],
      activePlotThreads: [
        { id: 'pt_chip', summary: 'Nguồn gốc con chip ký ức mã hóa Kênh Tẻ', status: 'open' },
      ],
      continuityFacts: [
        'Mưa rơi liên tục, mặt nước phản chiếu bảng hiệu xanh ngọc và hổ phách.',
      ],
      cliffhangerHook: 'Một hộp đen chống nước dạt vào chân cầu cảng ngay lúc mất điện cục bộ.',
    };

    const sgEp1StateOut: EpisodeStateLedger = {
      episodeNumber: 1,
      worldStateSummary: 'Con chip ký ức vừa phát xung định vị 3 giây lên tầng mây Quận 4; drone tuần tra của Tập đoàn Vạn Tín bắt đầu đổ về Kênh Tẻ.',
      characters: [
        {
          name: 'Linh',
          location: 'Hẻm kỹ thuật sau Chợ Đêm Nổi Kênh Tẻ',
          wardrobe: 'Áo khoác mưa trong suốt viền LED xanh ngọc (gấu áo ướt bùn)',
          physicalCondition: 'Vết trầy nhẹ trên mu bàn tay trái',
          emotionalArc: 'Bàng hoàng khi thấy giọng nói người anh mất tích trong chip',
          propsHeld: ['Chip ký ức K-09 phát sáng xanh', 'Máy đọc dữ liệu cầm tay'],
        },
        {
          name: 'Khang',
          location: 'Mái tôn đối diện Chợ Đêm Nổi Kênh Tẻ',
          wardrobe: 'Áo măng-tô da xám tro, tay phải titan',
          physicalCondition: 'Đã khóa hướng di chuyển của Linh',
          emotionalArc: 'Chuyển từ nghi ngờ sang quyết định bảo vệ Linh trước drone',
          propsHeld: ['Thiết bị gây nhiễu EMP bỏ túi'],
        },
      ],
      activePlotThreads: [
        { id: 'pt_chip', summary: 'Chip K-09 chứa tọa độ hầm lưu trữ dưới lòng sông Sài Gòn', status: 'escalated' },
        { id: 'pt_drone', summary: 'Đội drone Vạn Tín đang quét nhiệt toàn bộ Quận 4', status: 'open' },
      ],
      continuityFacts: [
        'Linh đang giữ chip K-09 phát ánh sáng xanh lam nhạt.',
        'Khang đã kích hoạt chế độ gây nhiễu 15 giây để che dấu chân Linh.',
      ],
      cliffhangerHook: 'Đèn rọi của chiếc drone đầu tiên quét thẳng vào con hẻm Linh đang ẩn nấp.',
    };

    insertEpisode.run(
      'ep_sg2099_e1',
      'series_sg2099_s1',
      1,
      'Tập 1: Tín Hiệu Dưới Mưa Kênh Tẻ',
      'Ba giây sau khi cắm con chip này, cả Quận 4 tắt đèn.',
      'Linh nhặt được con chip ký ức K-09 tại Chợ Đêm Nổi Kênh Tẻ và vô tình đánh thức hệ thống truy vết drone năm 2099.',
      'Ba giây sau khi cắm con chip này, cả Quận 4 tắt đèn. Giữa màn mưa neon Kênh Tẻ năm 2099, Linh nhìn chằm chằm vào dòng tọa độ cổ hiện lên trên kính ngắm. Không phải dữ liệu rác — đó là bản ghi âm cuối cùng của anh trai cô từ bảy năm trước. Trên mái tôn đối diện, Khang thu gọn máy quét tần số khi phát hiện đội drone Vạn Tín đang lao xuống mặt kênh. Họ chỉ còn mười lăm giây trước khi đèn quét nhiệt khóa chặt con hẻm.',
      'QUẬN 4 TẮT ĐÈN',
      'mastered',
      JSON.stringify(sgEp1StateIn),
      JSON.stringify(sgEp1StateOut),
      null,
      null,
      JSON.stringify([
        {
          gate: 'G3_COMPLIANCE_PUBLISH',
          reviewer: 'Director Seed',
          decision: 'approved',
          notes: 'Đã kiểm tra thanh điệu voiceover và khớp liên tục trang phục.',
          checkedItems: ['voiceover_first', 'containsSyntheticMedia', 'privacyStatus_private'],
          timestamp: now,
        },
      ]),
      null,
      null,
      now,
      now,
    );

    insertEpisode.run(
      'ep_sg2099_e2',
      'series_sg2099_s1',
      2,
      'Tập 2: Mười Lăm Giây Khóa Nhiệt',
      'Đèn quét drone chạm gót giày, Khang ném thẳng quả cầu nhiễu.',
      'Khang chặn đầu đội drone Vạn Tín bằng thiết bị EMP trong 15 giây để kéo Linh xuống đường hầm kỹ thuật dẫn ra sông Sài Gòn.',
      'Đèn quét drone chạm gót giày, Khang ném thẳng quả cầu nhiễu xuống mặt nước. Ánh sáng xanh từ chip K-09 lập tức tắt lịm khi cả hai lao xuống nắp cống kỹ thuật bỏ hoang từ thế kỷ hai mươi mốt. Dưới lòng đất, bản đồ ba chiều chỉ thẳng về trạm bơm cũ nằm sâu dưới đáy sông Sài Gòn. Khang nhận ra cánh tay titan của mình cũng mang cùng mã seri với con chip trên tay Linh. Ai đó đã lập trình để cả hai phải gặp nhau đêm nay.',
      '15 GIÂY THOÁT HIỂM',
      'draft',
      JSON.stringify(sgEp1StateOut),
      null,
      null,
      null,
      JSON.stringify([]),
      null,
      null,
      now,
      now,
    );

    const suVietEp1StateIn: EpisodeStateLedger = {
      episodeNumber: 0,
      worldStateSummary: 'Mùa thu năm 938, thủy quân Nam Hán do Lưu Hoằng Tháo chỉ huy tiến sát cửa biển Bạch Đằng.',
      characters: [],
      activePlotThreads: [
        { id: 'pt_bach_dang', summary: 'Ngô Quyền tính toán quy luật thủy triều để đặt bẫy cọc gỗ lim', status: 'open' },
      ],
      continuityFacts: [
        'Phong cách kể chuyện không lộ mặt, sử liệu đối chiếu Đại Việt Sử Ký Toàn Thư.',
      ],
      cliffhangerHook: 'Làm sao một đội thuyền nhẹ đánh bại chiến hạm đóng bằng gỗ nặng gấp ba lần?',
    };

    const suVietEp1StateOut: EpisodeStateLedger = {
      episodeNumber: 1,
      worldStateSummary: 'Chiến thắng Bạch Đằng năm 938 mở ra kỷ nguyên độc lập tự chủ dài lâu cho nước Việt.',
      characters: [],
      activePlotThreads: [
        { id: 'pt_bach_dang', summary: 'Trận địa cọc ngầm lợi dụng con nước rút', status: 'resolved' },
      ],
      continuityFacts: [
        'Đã hoàn thiện bài học chiến thuật địa hình sông nước — chuyển tiếp sang phòng tuyến Như Nguyệt 1077.',
      ],
      cliffhangerHook: 'Hơn một trăm năm sau, bài toán địa hình sông nước tiếp tục lặp lại trên dòng Như Nguyệt.',
    };

    insertEpisode.run(
      'ep_suviet_e1',
      'series_suviet_s1',
      1,
      'Trận Bạch Đằng 938 — Thủy Triều Và Bãi Cọc',
      'Không cần đông quân hơn, Ngô Quyền dùng chính con nước để khóa chặt hạm đội.',
      'Phân tích chiến thuật thủy triều và cấu trúc bãi cọc gỗ lim bịt sắt trong trận Bạch Đằng năm 938.',
      'Không cần đông quân hơn, Ngô Quyền dùng chính con nước để khóa chặt hạm đội Nam Hán. Khi triều cường dâng cao vào buổi sáng, hàng nghìn cọc gỗ lim bịt sắt ẩn sâu dưới mặt sông đục ngầu không để lại một gợn sóng. Đội thuyền nhẹ Đại Việt giả vờ rút lui đúng nhịp thủy triều bắt đầu xuống nhanh vào buổi trưa. Chiến hạm nặng của Lưu Hoằng Tháo mắc cạn liên hoàn, bị khóa chặt giữa bãi cọc khi dòng nước rút phanh không kịp trở tay. Chỉ trong một buổi chiều, kỷ nguyên tự chủ ngàn năm của dân tộc được định đoạt bằng trí tuệ địa lý.',
      'BẪY THỦY TRIỀU 938',
      'mastered',
      JSON.stringify(suVietEp1StateIn),
      JSON.stringify(suVietEp1StateOut),
      null,
      null,
      JSON.stringify([
        {
          gate: 'G1_STORY_FACT',
          reviewer: 'Historical Editor',
          decision: 'approved',
          notes: 'Đã đối chiếu mốc năm 938 và chi tiết thủy triều cửa sông.',
          checkedItems: ['fact_verified', 'voiceover_first', 'lyria_clean_bgm'],
          timestamp: now,
        },
      ]),
      null,
      null,
      now,
      now,
    );

    insertEpisode.run(
      'ep_suviet_e2',
      'series_suviet_s1',
      2,
      'Phòng Tuyến Như Nguyệt 1077 — Bản Tuyên Ngôn Giữa Đêm Sông Cầu',
      'Một phòng tuyến dài gần trăm cây số giữ vững kinh thành suốt hai tháng mùa đông.',
      'Tái hiện cấu trúc chiến lũy tre gai, hào sâu và đòn tâm lý chiến bằng bài thơ Nam Quốc Sơn Hà của Lý Thường Kiệt.',
      'Một phòng tuyến dài gần trăm cây số giữ vững kinh thành suốt hai tháng mùa đông khắc nghiệt. Năm 1077, Lý Thường Kiệt chọn bờ nam sông Như Nguyệt dựng lũy đất cao kết hợp nhiều lớp rào tre dày đặc chắn mọi bến vượt. Bè mảng vượt sông của quân Tống liên tục vỡ trận trước những đợt phản công chớp nhoáng từ thủy binh cơ động. Giữa đêm sương lạnh, bốn câu thơ Nam Quốc Sơn Hà vang lên từ đền Trương Hống thổi bùng khí thế phản công quyết định. Nhờ kết hợp kiên cố phòng thủ với chủ động giảng hòa, Đại Việt chấm dứt chiến tranh mà vẫn giữ trọn bờ cõi.',
      'PHÒNG TUYẾN 1077',
      'draft',
      JSON.stringify(suVietEp1StateOut),
      null,
      null,
      null,
      JSON.stringify([]),
      null,
      null,
      now,
      now,
    );

    // ----------------------------------------------------------------------
    // 5. Starter Scenes & Shots for Episode 2 (ready for Studio & Bridge QA)
    // ----------------------------------------------------------------------
    const insertScene = db.prepare(`
      INSERT INTO scenes (
        id, episode_id, scene_number, location_asset_id, time_of_day, mood,
        summary, narration_text, duration_sec
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertScene.run(
      'scene_sg2099_e2_s1',
      'ep_sg2099_e2',
      1,
      'asset_cho_dem_loc',
      'rainy_night',
      'tense_cyberpunk',
      'Đèn rọi drone quét vào hẻm Kênh Tẻ, Khang ném cầu EMP xuống mặt kênh.',
      'Đèn quét drone chạm gót giày, Khang ném thẳng quả cầu nhiễu xuống mặt nước.',
      12,
    );

    const insertShot = db.prepare(`
      INSERT INTO shots (
        id, scene_id, episode_id, shot_code, shot_index, operation_mode,
        model_id, aspect_ratio, resolution, duration_sec, audio_mode,
        camera_movement, reference_asset_ids_json, start_frame_path, end_frame_path,
        extend_step_count, center_safe_framing, product_plate_locked,
        prompt_dna_json, status, selected_take_id, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const shot1Dna: ShotPromptDna = {
      subject:
        'Vietnamese woman Linh in translucent rain parka with cyan LED trim holding glowing blue chip K-09',
      action:
        'Turns sharply in wet narrow alley as red drone searchlight sweeps across rain puddles behind her',
      environment: 'Neo-Saigon 2099 Kenh Te floating night market alley, neon teal and amber reflections',
      camera: 'dolly_in',
      lighting: 'Teal neon rim light with dramatic sweeping red spotlight through tropical rain',
      styleToken: 'Neo-Saigon cyberpunk rain-soaked realism, 35mm anamorphic film grain',
      audioDirective: 'Ambient tropical rain and distant metallic drone hum only; no spoken dialogue or lip movement',
      negativePrompt: 'lip sync, talking mouth, watermark, garbled text, morphing fingers',
      compiledPrompt:
        '35mm anamorphic slow dolly-in shot of Vietnamese woman Linh in translucent rain parka with cyan LED trim holding glowing blue chip K-09, turning sharply in wet Neo-Saigon 2099 Kenh Te alley as red drone searchlight sweeps across rain puddles. Teal neon rim light, ambient rain SFX only, no spoken dialogue.',
      compiledAt: now,
    };

    const shot2Dna: ShotPromptDna = {
      subject:
        'Weathered Vietnamese man Khang in slate-grey leather trench coat with brushed-titanium right forearm',
      action:
        'Drops compact EMP sphere from corrugated roof into canal water, triggering a brief blue ripple spark',
      environment: 'Corrugated metal rooftop overlooking Neo-Saigon neon canal market in rain',
      camera: 'tilt_down',
      lighting: 'Warm amber street lanterns below contrasted with electric blue EMP flash',
      styleToken: 'Neo-Saigon cyberpunk rain-soaked realism, 35mm anamorphic film grain',
      audioDirective: 'Rain patter and crisp electronic EMP discharge sound effect only; no spoken dialogue',
      negativePrompt: 'lip sync, watermark, distorted hands, extra limbs',
      compiledPrompt:
        '35mm anamorphic smooth tilt-down shot of weathered Vietnamese man Khang in slate-grey leather trench coat with titanium right forearm dropping an EMP sphere into neon canal water in rain. Warm amber lanterns and brief electric blue pulse, ambient SFX only, no spoken dialogue.',
      compiledAt: now,
    };

    insertShot.run(
      'shot_sg2099_e2_01',
      'scene_sg2099_e2_s1',
      'ep_sg2099_e2',
      'E02-S01-SH01',
      0,
      'ingredients_to_video',
      'gemini-omni-1.2-flash',
      '9:16',
      '720p',
      6,
      'voiceover_first',
      'dolly_in',
      JSON.stringify(['asset_linh_char', 'asset_cho_dem_loc']),
      null,
      null,
      0,
      1,
      0,
      JSON.stringify(shot1Dna),
      'pending',
      null,
      0.84,
      now,
    );

    insertShot.run(
      'shot_sg2099_e2_02',
      'scene_sg2099_e2_s1',
      'ep_sg2099_e2',
      'E02-S01-SH02',
      1,
      'ingredients_to_video',
      'gemini-omni-1.2-flash',
      '9:16',
      '720p',
      6,
      'voiceover_first',
      'tilt_down',
      JSON.stringify(['asset_khang_char', 'asset_cho_dem_loc']),
      null,
      null,
      0,
      1,
      0,
      JSON.stringify(shot2Dna),
      'pending',
      null,
      0.84,
      now,
    );

    // ----------------------------------------------------------------------
    // 6. Starter Workflows instantiated from Pure Cases C1, C2, C3
    // ----------------------------------------------------------------------
    const insertWorkflow = db.prepare(`
      INSERT INTO workflows (
        id, name, description, case_id, channel_id, series_id, episode_id,
        upstream_ref_attached, launch_params_json, graph_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertWorkflow.run(
      'wf_c1_suviet_doc',
      'C1 · Sử Việt Điện Ảnh — Google Flow Audio-First Doc',
      'Workflow 8 node Google Flow-First: chốt Gemini 3.8 TTS & Lyria 3.5 trước rồi sinh B-Roll qua Google Flow (hoặc API Fallback).',
      'C1',
      'ch_su_viet',
      'series_suviet_s1',
      'ep_suviet_e2',
      0,
      JSON.stringify({
        topic: 'Phòng Tuyến Như Nguyệt 1077 — Bản Tuyên Ngôn Giữa Đêm Sông Cầu',
        durationSec: 60,
        videoModel: 'veo-3.1-lite-generate-001',
        centerSafeFraming: true,
      }),
      JSON.stringify(CASE_BLUEPRINTS.C1.defaultGraph),
      now,
      now,
    );

    insertWorkflow.run(
      'wf_c2_sg2099_drama',
      'C2 · Sài Gòn 2099 — Google Flow Serialized Micro-Drama',
      'Workflow 11 node khóa Visual Bible, Contact Sheet 2x2, Google Flow Ingredients/SceneBuilder + Chrome Side-Panel, Continuity Critic & Commit State[N].',
      'C2',
      'ch_saigon_2099',
      'series_sg2099_s1',
      'ep_sg2099_e2',
      0,
      JSON.stringify({
        episodeHook: 'Đèn quét drone chạm gót giày, Khang ném thẳng quả cầu nhiễu.',
        contactSheetGrid: '2x2',
        useFlowBridge: true,
      }),
      JSON.stringify(CASE_BLUEPRINTS.C2.defaultGraph),
      now,
      now,
    );

    insertWorkflow.run(
      'wf_c3_coffee_ugc',
      'C3 · Phin Lạnh Đắk Lắk — Google Flow UGC Hook Matrix (5×1×2)',
      'Workflow 8 node Google Flow-First chạy song song N Hooks || 1 Locked Product Body (Zero-Redescription) + kiểm FTC 16 CFR Part 465.',
      'C3',
      'ch_saigon_2099',
      'series_sg2099_s1',
      'ep_sg2099_e2',
      0,
      JSON.stringify({
        productName: 'Cà Phê Phin Lạnh Đắk Lắk — Bản Lon 250ml',
        hookCount: 5,
        ctaCount: 2,
        isCommercialAd: true,
      }),
      JSON.stringify(CASE_BLUEPRINTS.C3.defaultGraph),
      now,
      now,
    );

    // ----------------------------------------------------------------------
    // 7. Starter Distribution Jobs (YT hard private + Post-Mortem ready)
    // ----------------------------------------------------------------------
    const insertDist = db.prepare(`
      INSERT INTO distribution_jobs (
        id, episode_id, channel_id, platform_account_id, platform, language_code,
        region_code, title, description, hashtags_json, thumbnail_text, video_path,
        srt_path, publish_kit_zip_path, delivery_tier, privacy_status, status,
        scheduled_at, published_at, commercial_disclosure_json, compliance_flags_json,
        metrics_json, external_ref, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const defaultDisclosure: CommercialDisclosure = {
      isCommercialAd: false,
      brandContentToggle: false,
      hasAdHashtag: false,
      containsSyntheticMedia: true,
      isAigc: true,
      testimonialStyle: 'editorial_story',
      ymylCategory: 'none',
    };

    const passingFlags: ComplianceFlags = {
      passed: true,
      blockedReasons: [],
      warnings: [],
      vnWatermarkSafe: true,
      samePlatformDuplicateSafe: true,
      thumbnailWordCount: 4,
      youtubePrivacyEnforced: true,
    };

    insertDist.run(
      'dist_suviet_e1_yt',
      'ep_suviet_e1',
      'ch_su_viet',
      'acc_suviet_yt_vn',
      'youtube_long',
      'vi-VN',
      'VN',
      'Trận Bạch Đằng 938: Cách Ngô Quyền Khóa Chặt Hạm Đội Bằng Thủy Triều',
      'Phân tích chiến thuật địa hình cửa sông Bạch Đằng năm 938. Sản xuất chuẩn Audio-First với nhạc nền Lyria 3.5 sạch Content ID.',
      JSON.stringify(['#SuVietDienAnh', '#LichSuVietNam', '#BachDang938']),
      'BẪY THỦY TRIỀU 938',
      '',
      null,
      null,
      'tier3_publish_kit_zip',
      'private',
      'published',
      null,
      now,
      JSON.stringify(defaultDisclosure),
      JSON.stringify(passingFlags),
      JSON.stringify({
        views: 42800,
        ctrPct: 6.4,
        hookRate3sPct: 58.2,
        avgViewDurationPct: 49.5,
        dropOffSecond: 4.5,
        conversionCount: 0,
        recordedAt: now,
      }),
      'kit_suviet_e1',
      now,
      now,
    );

    insertDist.run(
      'dist_sg2099_e1_shorts',
      'ep_sg2099_e1',
      'ch_saigon_2099',
      'acc_sg2099_yt_vn',
      'youtube_shorts',
      'vi-VN',
      'VN',
      'Sài Gòn 2099 — Tập 1: Ba Giây Sau Khi Cắm Chip, Cả Quận 4 Tắt Đèn',
      'Mùa 1: Tín Hiệu Kênh Tẻ. Phim ngắn Sci-Fi Cyberpunk Việt Nam.',
      JSON.stringify(['#SaiGon2099', '#SciFiVN', '#MicroDrama']),
      'QUẬN 4 TẮT ĐÈN',
      '',
      null,
      null,
      'tier3_publish_kit_zip',
      'private',
      'draft',
      null,
      null,
      JSON.stringify(defaultDisclosure),
      JSON.stringify(passingFlags),
      null,
      null,
      now,
      now,
    );
  });

  return {
    seeded: true,
    resetPerformed: forceReset,
    counts: readCounts(db),
  };
}

function syncCaseBlueprints(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO case_blueprints (
      id, slug, name, vietnamese_title, tagline, node_count,
      default_aspect_ratio, default_audio_mode, default_graph_json,
      metadata_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      slug = excluded.slug,
      name = excluded.name,
      vietnamese_title = excluded.vietnamese_title,
      tagline = excluded.tagline,
      node_count = excluded.node_count,
      default_aspect_ratio = excluded.default_aspect_ratio,
      default_audio_mode = excluded.default_audio_mode,
      default_graph_json = excluded.default_graph_json,
      metadata_json = excluded.metadata_json,
      updated_at = excluded.updated_at
  `);

  for (const bp of CASE_BLUEPRINT_LIST) {
    upsert.run(
      bp.id,
      bp.slug,
      bp.name,
      bp.vietnameseTitle,
      bp.tagline,
      bp.nodeCount,
      bp.defaultAspectRatio,
      bp.defaultAudioMode,
      JSON.stringify(bp.defaultGraph),
      JSON.stringify({
        bestFor: bp.bestFor,
        topologySummary: bp.topologySummary,
        isParallel: bp.isParallel,
        usesVideoGeneration: bp.usesVideoGeneration,
        supportsUpstreamRefModule: bp.supportsUpstreamRefModule,
        recommendedTrack: bp.recommendedTrack,
        googleStack2026: bp.googleStack2026,
        complianceGuardrails: bp.complianceGuardrails,
        costRangeUsdLabel: bp.costRangeUsdLabel,
        typicalDurationSec: bp.typicalDurationSec,
        launchFields: bp.launchFields,
      }),
      now,
    );
  }
}

function readCounts(db: DatabaseSync): SeedSummary['counts'] {
  const count = (table: string): number =>
    (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

  return {
    caseBlueprints: count('case_blueprints'),
    channels: count('channels'),
    bibles: count('visual_bibles'),
    bibleAssets: count('bible_assets'),
    series: count('series'),
    episodes: count('episodes'),
    workflows: count('workflows'),
    distributionJobs: count('distribution_jobs'),
  };
}
