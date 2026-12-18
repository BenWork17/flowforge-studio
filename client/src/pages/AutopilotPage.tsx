import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Layers,
  MonitorPlay,
  Plus,
  RefreshCw,
  Rocket,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  AspectRatio,
  AudioMode,
  AutopilotCharacterDraft,
  AutopilotMode,
  AutopilotPlanResponse,
  AutopilotShotDraft,
  BibleAssetType,
  CameraMovement,
  CaseId,
  NextEpisodeContextResponse,
  ShotOperationMode,
} from '@shared/index';
import {
  compileCleanFlowPrompt,
  findPromptJargonLeaks,
  sanitizeFlowPrompt,
} from '@shared/prompt-sanitizer';
import { api, resolveArtifactUrl, type BibleWithAssets } from '@/lib/api';
import { navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

interface IdeaPreset {
  id: string;
  title: string;
  badge: string;
  caseId: CaseId;
  aspectRatio: AspectRatio;
  durationSec: number;
  shotCount: number;
  audioMode: AudioMode;
  mood: string;
  topic: string;
}

const IDEA_PRESETS: IdeaPreset[] = [
  {
    id: 'drama_ceo',
    title: 'Drama Tổng Tài',
    badge: '9:16 · C2',
    caseId: 'C2',
    aspectRatio: '9:16',
    durationSec: 45,
    shotCount: 5,
    audioMode: 'voiceover_first',
    mood: 'kịch tính, lãng mạn, căng thẳng cảm xúc',
    topic:
      'Phim tình cảm drama tổng tài lạnh lùng và cô trợ lý kiên cường phát hiện bí mật chiếc nhẫn bạc khi ký hợp đồng hôn nhân trong đêm mưa tại Sài Gòn',
  },
  {
    id: 'history_doc',
    title: 'Lịch Sử Kể Chuyện',
    badge: '16:9 · C1',
    caseId: 'C1',
    aspectRatio: '16:9',
    durationSec: 60,
    shotCount: 6,
    audioMode: 'voiceover_first',
    mood: 'hào hùng, trang trọng, giàu chiều sâu lịch sử',
    topic:
      'Giải mã chiến thuật cọc ngầm kinh điển trên sông Bạch Đằng năm 938 giúp Ngô Quyền xoay chuyển hoàn toàn cục diện lịch sử',
  },
  {
    id: 'product_ugc',
    title: 'Quảng Cáo UGC',
    badge: '9:16 · C3',
    caseId: 'C3',
    aspectRatio: '9:16',
    durationSec: 30,
    shotCount: 4,
    audioMode: 'voiceover_first',
    mood: 'chân thực, tươi sáng, dễ tin cậy và chốt đơn',
    topic:
      'Quảng cáo UGC serum rau má dưỡng ẩm phục hồi da nhạy cảm — review cận cảnh kết cấu giọt serum và trải nghiệm thực tế sau 7 ngày',
  },
  {
    id: 'cinematic_trailer',
    title: 'Trailer Điện Ảnh',
    badge: '16:9 · C6',
    caseId: 'C6',
    aspectRatio: '16:9',
    durationSec: 45,
    shotCount: 5,
    audioMode: 'lyria_bpm_grid',
    mood: 'dồn dập, hoành tráng, điện ảnh cao trào',
    topic:
      'Trailer phim hành động khoa học viễn tưởng về phi hành đoàn chạy đua thời gian giải cứu trạm năng lượng quỹ đạo trước cơn bão mặt trời',
  },
];

const AUTOPILOT_CASE_OPTIONS: Array<{ id: CaseId; label: string }> = [
  { id: 'C2', label: 'C2 · Phim ngắn giữ nhân vật (Series nối tập)' },
  { id: 'C1', label: 'C1 · Kể chuyện / Tài liệu (Audio-First)' },
  { id: 'C3', label: 'C3 · Quảng cáo sản phẩm UGC (Khóa bao bì)' },
  { id: 'C6', label: 'C6 · Trailer / MV khớp nhịp BPM' },
];

const CAMERA_LABELS: Record<CameraMovement, string> = {
  static: 'Cố định chân máy (static)',
  dolly_in: 'Đẩy máy chậm vào chủ thể (slow dolly-in)',
  dolly_out: 'Lùi máy mở rộng khung (smooth dolly-out)',
  pan_left: 'Lia ngang sang trái (gentle pan left)',
  pan_right: 'Lia ngang sang phải (gentle pan right)',
  tilt_up: 'Nghiêng máy lên trên (slow tilt up)',
  tilt_down: 'Nghiêng máy xuống dưới (smooth tilt-down)',
  orbit_slow: 'Quay vòng chậm quanh chủ thể (slow orbit)',
  orbit_360_rapid: 'Quay vòng nhanh 360° (cấm dùng cho C3)',
  handheld_micro: 'Cầm tay rung nhẹ chân thực (subtle handheld)',
  zoom_in: 'Zoom chậm cận cảm xúc (slow push-in)',
  zoom_out: 'Zoom lùi toàn cảnh (gradual pull-back)',
};

const FLOW_OP_MODE_LABELS: Record<ShotOperationMode, string> = {
  ingredients_to_video: 'Ingredients (Giữ ảnh nhân vật)',
  first_last_frame: 'Frames Match-Cut (Khung đầu/cuối)',
  text_to_video: 'Text-to-Video (Từ mô tả)',
  extend_video: 'Extend Video (Nối dài cảnh)',
  standalone_upscale: 'Upscale 1080p/4K',
  center_safe_crop: 'Cắt khung Center-Safe (C5)',
  flow_scenebuilder: 'Flow Scenebuilder',
  flow_jump_to: 'Flow Jump To',
  flow_insert_remove: 'Flow Insert / Remove',
  flow_camera_controls: 'Flow Camera Controls',
  flow_relighting: 'Flow Relighting',
};

const ASSET_TYPE_VI: Record<BibleAssetType, string> = {
  character: 'Nhân vật',
  location: 'Bối cảnh',
  prop: 'Đạo cụ',
  style_plate: 'Phong cách',
  product_plate: 'Sản phẩm (C3)',
  contact_sheet: 'Contact Sheet',
  sliced_tile: 'Ảnh đã cắt',
};

const SAMPLE_MOCHI_LONGFORM_SCRIPT = `[Hồi 1: Con Điểm 0 Định Mệnh]
[Người kể]: Chiều thứ Năm nắng vàng rực rỡ trên xóm nhỏ yên bình, nhưng trên đầu cậu bé Nam dường như đang có cả một đám mây đen kéo tới.
[Bé Nam]: Chết rồi, chết thật rồi! Bài kiểm tra Toán lại bị điểm 0 tròn trĩnh, mẹ mà biết chắc cắt luôn tiền ăn vặt cả tháng mất!
[Người kể]: Nam đẩy phăng cánh cửa phòng ngủ áp mái, giơ cao tờ giấy kiểm tra đỏ chót khiến chú chó mập Mochi đang ngủ trưa trên chiếu tatami giật mình bật tung lên không trung.
[Mochi]: Á á! Cậu chủ ơi, có động đất hay đĩa bay tới xâm chiếm Trái Đất thế? Sao mặt cậu trắng bệch như tờ giấy vậy?
[Bé Nam]: Còn đáng sợ hơn cả đĩa bay nữa Mochi ơi! Ngày mai cô giáo kiểm tra lại cả chương Toán, tớ học mãi mà công thức cứ bay vèo ra ngoài cửa sổ!

[Hồi 2: Bảo Bối Lò Nướng Bánh Mì Ghi Nhớ]
[Mochi]: Chuyện nhỏ như con thỏ! Để Mochi lấy bảo bối xịn nhất trong chiếc túi thần kỳ màu xanh ra cứu nguy cho cậu chủ nhé!
[Người kể]: Mochi mỉm cười đầy tự hào, thò đôi chân mũm mĩm vào túi xanh trước ngực rồi rút ra một chiếc lò nướng mini màu vàng pastel lấp lánh ánh sao.
[Mochi]: Tèn ten! Lò Nướng Bánh Mì Ghi Nhớ phiên bản thế kỷ hai hai! Chỉ cần ép lát bánh mì nóng hổi lên trang vở là mọi chữ số sẽ in hệt vào mặt bánh.
[Người kể]: Đôi bàn chân nhỏ nhắn của Mochi nhẹ nhàng ấn lát bánh mì vàng ươm xuống trang vở Toán; tức thì những công thức dài ngoằng phát sáng rực rỡ rồi nhảy lên mặt bánh.
[Bé Nam]: Ôi trời ơi, thơm lừng mùi bơ sữa mà lại còn hiện rõ từng phép tính! Ăn một miếng là nhớ như in luôn thật hả Mochi?
[Mochi]: Chuẩn không cần chỉnh! Nhưng nghe kỹ nhé: cậu chỉ được ép đúng vở Toán thôi, tuyệt đối đừng ăn bừa thứ khác kẻo đầu óc rối tung đấy!

[Hồi 3: Rắc Rối Siêu Nhân Trong Giờ Kiểm Tra]
[Người kể]: Nghe lời dặn xong xuôi, Nam hào hứng ăn hết ba lát bánh mì ghi nhớ rồi tiện tay vớ luôn cuốn truyện tranh Siêu Nhân Vũ Trụ ép thêm một lát nữa cho vui miệng.
[Mochi]: Khoan đã Nam ơi, đó là truyện tranh siêu nhân chứ đâu phải sách Toán! Cậu mà ăn miếng đó là mai gặp chuyện lớn đấy!
[Người kể]: Sáng hôm sau tại lớp học ngập nắng, Nam cầm bút viết công thức Toán nhanh như chớp khiến cả lớp tròn xoe mắt kinh ngạc.
[Bé Nam]: Haha, mấy bài phân số này dễ ợt! Cứ đà này điểm mười nằm gọn trong lòng bàn tay mình rồi!
[Người kể]: Đúng lúc chạm tới câu cuối cùng, lát bánh mì truyện tranh đột ngột phát tác: Nam đứng bật dậy trên ghế, chống nạnh tạo dáng Siêu Nhân Vũ Trụ khiến cả lớp phá lên cười nghiêng ngả.
[Mochi]: Trời đất ơi, ngoài hành lang tớ còn nghe tiếng cậu hô chưởng siêu nhân! Đã bảo đừng ăn bánh mì truyện tranh rồi mà cậu chủ hậu đậu này!

[Hồi 4: Chiếc Chuông Tím Lúc Hoàng Hôn]
[Người kể]: May mắn thay bài làm vẫn đạt chín điểm đỏ rực, chiều hôm đó Nam ôm bụng no căng cười tít mắt ăn mừng bánh rán cùng Mochi trên chiếu tatami.
[Người kể]: Khi hoàng hôn nhuộm tím khung cửa sổ áp mái, chiếc chuông vàng trên cổ Mochi chợt lóe lên tia sáng tím lạ thường hướng về một bóng tai mèo máy bí ẩn dưới con hẻm nhỏ.`;

const LONGFORM_STYLE_OPTIONS: Array<{
  id: 'anime_2d_doraemon' | 'drama_cinema' | 'history_doc' | 'product_ugc' | 'custom';
  label: string;
}> = [
  { id: 'anime_2d_doraemon', label: 'Hoạt Hình 2D Kiểu Doraemon' },
  { id: 'drama_cinema', label: 'Phim Drama Điện Ảnh 35mm' },
  { id: 'history_doc', label: 'Lịch Sử / Tài Liệu Kể Chuyện' },
  { id: 'product_ugc', label: 'Quảng Cáo / Review Sản Phẩm' },
  { id: 'custom', label: 'Tự Do (Nhập Style riêng)' },
];

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function AutopilotPage(): React.ReactElement {
  const route = useRoute();
  const channels = useStudioStore((s) => s.channels);
  const health = useStudioStore((s) => s.health);
  const settings = useStudioStore((s) => s.settings);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const refreshWorkflows = useStudioStore((s) => s.refreshWorkflows);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [mode, setMode] = useState<AutopilotMode>('new_series');
  const [uiMode, setUiMode] = useState<'new_series' | 'next_episode' | 'long_script'>('new_series');
  const [selectedSeriesId, setSelectedSeriesId] = useState('');
  const [longScriptText, setLongScriptText] = useState('');
  const [longScriptSeriesTitle, setLongScriptSeriesTitle] = useState('');
  const [longScriptEpisodeTitle, setLongScriptEpisodeTitle] = useState('');
  const [longScriptStylePreset, setLongScriptStylePreset] = useState<
    'anime_2d_doraemon' | 'drama_cinema' | 'history_doc' | 'product_ugc' | 'custom'
  >('anime_2d_doraemon');
  const [longScriptMaxShots, setLongScriptMaxShots] = useState(18);
  const [longScriptWpm, setLongScriptWpm] = useState(145);
  const [longScriptAttachSeriesId, setLongScriptAttachSeriesId] = useState('');
  const [topic, setTopic] = useState(IDEA_PRESETS[0]!.topic);
  const [caseId, setCaseId] = useState<CaseId>('C2');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [durationSec, setDurationSec] = useState(45);
  const [shotCount, setShotCount] = useState(5);
  const [mood, setMood] = useState(IDEA_PRESETS[0]!.mood);
  const [audioMode, setAudioMode] = useState<AudioMode>('voiceover_first');
  const [customNotes, setCustomNotes] = useState('');

  // Collapsed toggles
  const [showExternalAi, setShowExternalAi] = useState(false);
  const [showStyleDna, setShowStyleDna] = useState(false);
  const [externalPromptPreview, setExternalPromptPreview] = useState('');
  const [externalJsonInput, setExternalJsonInput] = useState('');
  const [loadingExternalPrompt, setLoadingExternalPrompt] = useState(false);
  const [parsingExternal, setParsingExternal] = useState(false);
  const [copiedExternalPrompt, setCopiedExternalPrompt] = useState(false);

  const [bibles, setBibles] = useState<BibleWithAssets[]>([]);
  const [nextEpContext, setNextEpContext] = useState<NextEpisodeContextResponse | null>(null);
  const [loadingNextEpCtx, setLoadingNextEpCtx] = useState(false);

  const [plan, setPlan] = useState<AutopilotPlanResponse | null>(null);
  const [planning, setPlanning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitProgress, setCommitProgress] = useState('');

  const [pendingFiles, setPendingFiles] = useState<Record<string, File>>({});
  const [pendingPreviews, setPendingPreviews] = useState<Record<string, string>>({});
  const previewsRef = useRef<Record<string, string>>({});
  previewsRef.current = pendingPreviews;

  const [generatingImgKey, setGeneratingImgKey] = useState<string | null>(null);
  const [imgNoticeByKey, setImgNoticeByKey] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [rewriteInputs, setRewriteInputs] = useState<Record<number, string>>({});
  const [rewritingShotIdx, setRewritingShotIdx] = useState<number | null>(null);

  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const geminiConfigured = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );

  const allSeries = useMemo(
    () =>
      channels.flatMap((ch) =>
        ch.series.map((ser) => ({
          ...ser,
          channelId: ch.id,
          channelName: ch.name,
          channelNiche: ch.niche,
          channelLanguage: ch.language,
        })),
      ),
    [channels],
  );

  const selectedSeries = useMemo(
    () => allSeries.find((s) => s.id === selectedSeriesId) ?? allSeries[0] ?? null,
    [allSeries, selectedSeriesId],
  );

  const selectedSeriesBible = useMemo(() => {
    if (!selectedSeries) return null;
    if (selectedSeries.bibleId) {
      return bibles.find((b) => b.id === selectedSeries.bibleId) ?? null;
    }
    return bibles.find((b) => b.channelId === selectedSeries.channelId) ?? null;
  }, [bibles, selectedSeries]);

  const latestSeriesEpisode = useMemo(() => {
    if (!selectedSeries || selectedSeries.episodes.length === 0) return null;
    return [...selectedSeries.episodes].sort((a, b) => b.episodeNumber - a.episodeNumber)[0] ?? null;
  }, [selectedSeries]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(previewsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    void refreshChannels();
    api
      .getBibles()
      .then((list) => setBibles(list))
      .catch(() => {});
  }, [refreshChannels]);

  useEffect(() => {
    const qMode = route.params.get('mode');
    const qSeriesId = route.params.get('seriesId');
    const qCaseId = route.params.get('caseId') as CaseId | null;
    if (qMode === 'next_episode') {
      setMode('next_episode');
      setUiMode('next_episode');
    } else if (qMode === 'long_script') {
      setUiMode('long_script');
    }
    if (qSeriesId) {
      setSelectedSeriesId(qSeriesId);
      setLongScriptAttachSeriesId(qSeriesId);
    }
    if (qCaseId && (['C1', 'C2', 'C3', 'C6'] as CaseId[]).includes(qCaseId)) {
      setCaseId(qCaseId);
    }
  }, [route.params]);

  useEffect(() => {
    if (mode !== 'next_episode' || !selectedSeries?.id) {
      setNextEpContext(null);
      return;
    }
    let cancelled = false;
    setLoadingNextEpCtx(true);
    api
      .getSeriesNextEpisodeContext(selectedSeries.id)
      .then((ctx) => {
        if (!cancelled) setNextEpContext(ctx);
      })
      .catch(() => {
        if (!cancelled) setNextEpContext(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingNextEpCtx(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedSeries?.id]);

  useEffect(() => {
    if (mode !== 'next_episode') return;
    if (!selectedSeriesId && allSeries[0]?.id) {
      setSelectedSeriesId(allSeries[0].id);
      return;
    }
    if (!selectedSeries) return;
    if ((['C1', 'C2', 'C3', 'C6'] as CaseId[]).includes(selectedSeries.defaultCaseId)) {
      setCaseId(selectedSeries.defaultCaseId);
    }
    setAspectRatio(selectedSeries.aspectRatio);
    setAudioMode(selectedSeries.audioMode);
    if (selectedSeries.targetDurationSec >= 15 && selectedSeries.targetDurationSec <= 180) {
      setDurationSec(selectedSeries.targetDurationSec);
    }
    const prevCliff =
      latestSeriesEpisode?.stateOut?.cliffhangerHook ||
      latestSeriesEpisode?.stateIn?.cliffhangerHook ||
      selectedSeries.premise;
    setTopic(
      prevCliff
        ? `Nối tiếp tập ${(latestSeriesEpisode?.episodeNumber ?? 0) + 1} của "${selectedSeries.title}": ${prevCliff}`
        : `Viết tiếp tập ${(latestSeriesEpisode?.episodeNumber ?? 0) + 1} cho series "${selectedSeries.title}"`,
    );
  }, [mode, selectedSeriesId, selectedSeries, latestSeriesEpisode, allSeries]);

  const applyPreset = (preset: IdeaPreset): void => {
    setMode('new_series');
    setUiMode('new_series');
    setTopic(preset.topic);
    setCaseId(preset.caseId);
    setAspectRatio(preset.aspectRatio);
    setDurationSec(preset.durationSec);
    setShotCount(preset.shotCount);
    setMood(preset.mood);
    setAudioMode(preset.audioMode);
  };

  const handleLoadMochiSampleScript = (): void => {
    setLongScriptText(SAMPLE_MOCHI_LONGFORM_SCRIPT);
    setLongScriptSeriesTitle('Mochi — Chú Chó Chuông Thần Kỳ');
    setLongScriptEpisodeTitle('Tập 1: Chiếc Bánh Mì Ghi Nhớ (Bản Đầy Đủ 4 Hồi)');
    setLongScriptStylePreset('anime_2d_doraemon');
    setAspectRatio('16:9');
    setLongScriptMaxShots(18);
    setLongScriptWpm(145);
    const mochiSeries = allSeries.find((s) => /mochi/i.test(s.title));
    if (mochiSeries) setLongScriptAttachSeriesId(mochiSeries.id);
    pushToast({ tone: 'success', title: 'Đã nạp mẫu kịch bản Tập 1 Mochi đầy đủ (4 Hồi · 18 cảnh)' });
  };

  const handleSplitLongFormScript = async (): Promise<void> => {
    if (longScriptText.trim().length < 20) {
      pushToast({ tone: 'warning', title: 'Hãy dán kịch bản đầy đủ (hoặc bấm nạp mẫu Mochi)' });
      return;
    }
    setPlanning(true);
    try {
      const attachedSeries = allSeries.find((s) => s.id === longScriptAttachSeriesId);
      const res = await api.autopilotSplitScript({
        scriptText: longScriptText.trim(),
        seriesTitle: longScriptSeriesTitle.trim() || attachedSeries?.title || undefined,
        episodeTitle: longScriptEpisodeTitle.trim() || undefined,
        episodeNumber: attachedSeries ? attachedSeries.episodes.length + 1 : 1,
        caseId,
        aspectRatio,
        stylePreset: longScriptStylePreset,
        wordsPerMinute: longScriptWpm,
        maxShots: longScriptMaxShots,
        existingSeriesId: attachedSeries?.id,
        existingChannelId: attachedSeries?.channelId,
      });
      resetPendingFiles();
      setPlan(res);
      const totalSec = Math.round(res.shots.reduce((acc, s) => acc + s.durationSec, 0));
      setDurationSec(Math.max(15, Math.min(900, totalSec)));
      pushToast({
        tone: 'success',
        title: `Đã tách kịch bản thành ${res.shots.length} cảnh (~${Math.floor(totalSec / 60)}p${String(totalSec % 60).padStart(2, '0')}s)!`,
        description: 'Kiểm tra từng cảnh bên dưới rồi bấm đẩy sang Google Flow hoặc Antigravity Neon XHigh.',
      });
      window.setTimeout(() => {
        workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tách kịch bản tập dài thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setPlanning(false);
    }
  };

  const buildPlanRequest = () => ({
    mode,
    topic: topic.trim(),
    caseId,
    aspectRatio,
    durationSec,
    shotCount,
    mood: mood.trim() || 'kịch tính, giàu cảm xúc điện ảnh',
    audioMode,
    language: 'vi-VN',
    existingSeriesId: mode === 'next_episode' ? selectedSeries?.id : undefined,
    existingChannelId: mode === 'next_episode' ? selectedSeries?.channelId : undefined,
    customNotes: customNotes.trim() || undefined,
  });

  const resetPendingFiles = (): void => {
    for (const url of Object.values(pendingPreviews)) {
      URL.revokeObjectURL(url);
    }
    setPendingFiles({});
    setPendingPreviews({});
    setImgNoticeByKey({});
    setRewriteInputs({});
  };

  const handleGeneratePlan = async (): Promise<void> => {
    if (topic.trim().length < 2) {
      pushToast({ tone: 'warning', title: 'Hãy nhập ý tưởng hoặc chọn 1 mẫu nhanh' });
      return;
    }
    if (mode === 'next_episode' && !selectedSeries) {
      pushToast({ tone: 'warning', title: 'Chưa có Series nào để viết tiếp' });
      return;
    }
    setPlanning(true);
    try {
      const res = await api.autopilotPlan(buildPlanRequest());
      resetPendingFiles();
      setPlan(res);
      pushToast({
        tone: res.warning ? 'warning' : 'success',
        title:
          res.modeUsed === 'live_gemini'
            ? `AI Live (${res.modelUsed}) đã lên trọn bộ ${res.shots.length} cảnh!`
            : `Smart Offline đã lên trọn bộ ${res.shots.length} cảnh!`,
        description: res.warning || 'Chỉnh sửa nhân vật, lời bình & từng cảnh bên dưới.',
      });
      window.setTimeout(() => {
        workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tạo kế hoạch AI',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setPlanning(false);
    }
  };

  const handleCopyExternalPrompt = async (): Promise<void> => {
    if (topic.trim().length < 2) {
      pushToast({ tone: 'warning', title: 'Nhập ý tưởng trước khi lấy prompt chuẩn' });
      return;
    }
    setLoadingExternalPrompt(true);
    try {
      const res = await api.autopilotExternalPrompt(buildPlanRequest());
      setExternalPromptPreview(res.promptText);
      await navigator.clipboard.writeText(res.promptText);
      setCopiedExternalPrompt(true);
      pushToast({ tone: 'success', title: 'Đã sao chép Prompt chuẩn cho ChatGPT / Gemini Web' });
      window.setTimeout(() => setCopiedExternalPrompt(false), 2000);
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo prompt ngoài thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setLoadingExternalPrompt(false);
    }
  };

  const handleParseExternalImport = async (): Promise<void> => {
    if (!externalJsonInput.trim()) return;
    setParsingExternal(true);
    try {
      const res = await api.autopilotParseImport({
        rawText: externalJsonInput,
        fallbackRequest: buildPlanRequest(),
      });
      resetPendingFiles();
      setPlan(res);
      setShowExternalAi(false);
      pushToast({ tone: 'success', title: `Đã nạp ${res.shots.length} cảnh & ${res.characters.length} nhân vật từ JSON` });
      window.setTimeout(() => {
        workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không đọc được JSON đã dán',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setParsingExternal(false);
    }
  };

  const updateCharacter = (tempKey: string, patch: Partial<AutopilotCharacterDraft>): void => {
    setPlan((prev) =>
      prev
        ? { ...prev, characters: prev.characters.map((c) => (c.tempKey === tempKey ? { ...c, ...patch } : c)) }
        : prev,
    );
  };

  const handleAddCharacter = (): void => {
    if (!plan) return;
    const tempKey = `char_custom_${Date.now().toString(36)}`;
    setPlan({
      ...plan,
      characters: [
        ...plan.characters,
        {
          tempKey,
          name: `Nhân vật mới ${plan.characters.length + 1}`,
          assetType: 'character',
          roleTag: 'NHÂN VẬT PHỤ',
          promptToken: '',
          imagePrompt: `Photorealistic 35mm cinema reference portrait, ${plan.styleToken}, ${plan.lightingLock}.`,
          wardrobeLock: '',
        },
      ],
    });
  };

  const handleRemoveCharacter = (tempKey: string): void => {
    if (!plan) return;
    if (pendingPreviews[tempKey]) URL.revokeObjectURL(pendingPreviews[tempKey]!);
    setPendingFiles((prev) => {
      const next = { ...prev };
      delete next[tempKey];
      return next;
    });
    setPendingPreviews((prev) => {
      const next = { ...prev };
      delete next[tempKey];
      return next;
    });
    setPlan({
      ...plan,
      characters: plan.characters.filter((c) => c.tempKey !== tempKey),
      shots: plan.shots.map((s) => ({
        ...s,
        referenceTempKeys: s.referenceTempKeys.filter((k) => k !== tempKey),
      })),
    });
  };

  const handleSelectCharacterImage = (tempKey: string, file: File | undefined): void => {
    if (!file) return;
    if (pendingPreviews[tempKey]) URL.revokeObjectURL(pendingPreviews[tempKey]!);
    const objUrl = URL.createObjectURL(file);
    setPendingFiles((prev) => ({ ...prev, [tempKey]: file }));
    setPendingPreviews((prev) => ({ ...prev, [tempKey]: objUrl }));
    pushToast({ tone: 'success', title: `Đã gắn ảnh "${file.name}"` });
  };

  const handleClearPendingImage = (tempKey: string): void => {
    if (pendingPreviews[tempKey]) URL.revokeObjectURL(pendingPreviews[tempKey]!);
    setPendingFiles((prev) => {
      const next = { ...prev };
      delete next[tempKey];
      return next;
    });
    setPendingPreviews((prev) => {
      const next = { ...prev };
      delete next[tempKey];
      return next;
    });
  };

  const handleGenerateCharacterImage = async (char: AutopilotCharacterDraft): Promise<void> => {
    if (!plan) return;
    setGeneratingImgKey(char.tempKey);
    try {
      const promptToUse = sanitizeFlowPrompt(
        char.imagePrompt ||
          `Photorealistic 35mm film reference portrait of ${char.name}: ${char.promptToken}. ${plan.styleToken}. ${plan.lightingLock}.`,
      );
      const res = await api.autopilotGenerateImage({
        tempKey: char.tempKey,
        name: char.name,
        prompt: promptToUse,
        aspectRatio: plan.aspectRatio,
      });
      if (res.ok && res.imageUrl) {
        updateCharacter(char.tempKey, {
          tempImageUrl: res.imageUrl,
          tempImagePath: res.tempImagePath ?? undefined,
          imagePrompt: res.cleanCopyPrompt || promptToUse,
        });
        handleClearPendingImage(char.tempKey);
        setImgNoticeByKey((prev) => ({ ...prev, [char.tempKey]: '' }));
        pushToast({ tone: 'success', title: `Đã sinh ảnh cho "${char.name}"` });
      } else {
        setImgNoticeByKey((prev) => ({
          ...prev,
          [char.tempKey]: res.notice || res.error || 'Chưa có GEMINI_API_KEY để sinh ảnh tự động.',
        }));
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Sinh ảnh thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setGeneratingImgKey(null);
    }
  };

  const updateShot = (index: number, patch: Partial<AutopilotShotDraft>): void => {
    setPlan((prev) =>
      prev ? { ...prev, shots: prev.shots.map((s, idx) => (idx === index ? { ...s, ...patch } : s)) } : prev,
    );
  };

  const toggleShotRef = (shotIdx: number, tempKey: string): void => {
    if (!plan) return;
    const shot = plan.shots[shotIdx];
    if (!shot) return;
    const has = shot.referenceTempKeys.includes(tempKey);
    const nextRefs = has
      ? shot.referenceTempKeys.filter((k) => k !== tempKey)
      : [...shot.referenceTempKeys, tempKey].slice(0, 6);
    const nextFlowMode: ShotOperationMode =
      nextRefs.length > 0 && shot.flowMode === 'first_last_frame'
        ? 'ingredients_to_video'
        : shot.flowMode;
    updateShot(shotIdx, { referenceTempKeys: nextRefs, flowMode: nextFlowMode });
  };

  const handleAddShot = (): void => {
    if (!plan) return;
    const nextNum = plan.shots.length + 1;
    const epTag = `E${String(plan.episodeNumber).padStart(2, '0')}`;
    const shotCode = `${epTag}-SH${String(nextNum).padStart(2, '0')}`;
    const firstChar = plan.characters[0];
    const defaultPrompt = compileCleanFlowPrompt({
      aspectRatio: plan.aspectRatio,
      cameraMovement: 'dolly_in',
      subject: firstChar?.promptToken || 'Lead character in dramatic close-up',
      action: 'reacting emotionally as tension rises in the scene',
      environment: 'cohesive cinematic setting matching the series Visual Bible',
      lighting: plan.lightingLock,
      styleToken: plan.styleToken,
      audioMode: plan.audioMode,
      centerSafeFraming: true,
    });
    setPlan({
      ...plan,
      shots: [
        ...plan.shots,
        {
          shotCode,
          title: `Cảnh quay mới ${nextNum}`,
          vietnameseNarration: '',
          subject: firstChar?.promptToken || 'Lead character',
          action: 'reacting emotionally as tension rises',
          environment: 'cohesive cinematic setting',
          cameraMovement: 'dolly_in',
          lighting: plan.lightingLock,
          flowMode: firstChar ? 'ingredients_to_video' : 'text_to_video',
          durationSec: 6,
          audioMode: plan.audioMode,
          referenceTempKeys: firstChar ? [firstChar.tempKey] : [],
          compiledPrompt: defaultPrompt,
        },
      ],
    });
  };

  const handleRemoveShot = (index: number): void => {
    if (!plan || plan.shots.length <= 1) {
      pushToast({ tone: 'warning', title: 'Cần giữ lại ít nhất 1 cảnh quay' });
      return;
    }
    setPlan({ ...plan, shots: plan.shots.filter((_, idx) => idx !== index) });
  };

  const handleRewriteShot = async (index: number): Promise<void> => {
    if (!plan) return;
    const shot = plan.shots[index];
    const instruction = (rewriteInputs[index] ?? '').trim();
    if (!shot || !instruction) return;
    setRewritingShotIdx(index);
    try {
      const safeCharacters = plan.characters.map((c, cIdx) => ({
        ...c,
        tempKey: c.tempKey.trim() || `asset_${cIdx + 1}`,
        name: c.name.trim() || `${ASSET_TYPE_VI[c.assetType] ?? 'Tài sản'} ${cIdx + 1}`,
      }));
      const safeSubject =
        shot.subject.trim() ||
        safeCharacters[0]?.promptToken.trim() ||
        safeCharacters[0]?.name ||
        'Expressive lead character in a dramatic moment';
      const safeAction = shot.action.trim() || shot.title.trim() || 'performing a vivid dramatic action';
      const safeShot: AutopilotShotDraft = {
        ...shot,
        shotCode: shot.shotCode.trim() || `SH${String(index + 1).padStart(2, '0')}`,
        subject: safeSubject,
        action: safeAction,
        compiledPrompt:
          sanitizeFlowPrompt(shot.compiledPrompt) ||
          compileCleanFlowPrompt({
            aspectRatio: plan.aspectRatio,
            cameraMovement: shot.cameraMovement,
            subject: safeSubject,
            action: safeAction,
            environment: shot.environment,
            lighting: shot.lighting || plan.lightingLock,
            styleToken: plan.styleToken,
            audioMode: shot.audioMode,
            centerSafeFraming: true,
          }),
      };
      const res = await api.autopilotRewriteShot({
        shot: safeShot,
        instruction,
        styleToken: plan.styleToken,
        lightingLock: plan.lightingLock,
        aspectRatio: plan.aspectRatio,
        caseId: plan.caseId,
        characters: safeCharacters,
      });
      updateShot(index, res.shot);
      setRewriteInputs((prev) => ({ ...prev, [index]: '' }));
      pushToast({ tone: res.warning ? 'warning' : 'success', title: `Đã viết lại cảnh ${shot.shotCode}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Viết lại cảnh thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setRewritingShotIdx(null);
    }
  };

  const handleCleanAllPrompts = (): void => {
    if (!plan) return;
    setPlan({
      ...plan,
      shots: plan.shots.map((s) => ({ ...s, compiledPrompt: sanitizeFlowPrompt(s.compiledPrompt) })),
    });
    pushToast({ tone: 'success', title: 'Đã làm sạch toàn bộ Prompt gửi Google Flow' });
  };

  const handleCopyText = async (id: string, text: string, label: string): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    pushToast({ tone: 'success', title: `Đã sao chép ${label}` });
    window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  const handleCommitAndLaunchFlow = async (openAntigravity = false): Promise<void> => {
    if (!plan || plan.shots.length === 0) return;
    setCommitting(true);
    setCommitProgress('Đang lưu Kênh, Visual Bible, Kịch bản & Danh sách cảnh...');
    try {
      const normalizedCharacters = plan.characters.map((c, idx) => ({
        ...c,
        tempKey: c.tempKey.trim() || `asset_${idx + 1}`,
        name: c.name.trim() || `${ASSET_TYPE_VI[c.assetType] ?? 'Tài sản'} ${idx + 1}`,
        roleTag: c.roleTag.trim() || 'CAST',
        promptToken: c.promptToken.trim(),
        imagePrompt: c.imagePrompt.trim(),
      }));
      const fallbackSubjectBase =
        normalizedCharacters[0]?.promptToken ||
        normalizedCharacters[0]?.name ||
        plan.episodeTitle.trim() ||
        'Expressive lead character in a vivid dramatic moment';

      const sanitizedShots = plan.shots.map((s, idx) => {
        const safeCode =
          s.shotCode.trim() ||
          `E${String(plan.episodeNumber).padStart(2, '0')}-SH${String(idx + 1).padStart(2, '0')}`;
        const safeSubject = s.subject.trim() || fallbackSubjectBase;
        const safeAction =
          s.action.trim() || s.title.trim() || 'performing an expressive cinematic beat with steady visual continuity';
        const cleanedCompiled =
          sanitizeFlowPrompt(s.compiledPrompt) ||
          compileCleanFlowPrompt({
            aspectRatio: plan.aspectRatio,
            cameraMovement: s.cameraMovement,
            subject: safeSubject,
            action: safeAction,
            environment: s.environment.trim() || 'cohesive cinematic setting matching Visual Bible',
            lighting: s.lighting.trim() || plan.lightingLock.trim() || 'cinematic key lighting',
            styleToken: plan.styleToken.trim() || '35mm cinematic realism',
            audioMode: s.audioMode,
            centerSafeFraming: true,
          });
        return {
          ...s,
          shotCode: safeCode,
          subject: safeSubject,
          action: safeAction,
          startFramePath:
            idx === 0 && mode === 'next_episode' && nextEpContext?.finalFramePath
              ? nextEpContext.finalFramePath
              : s.startFramePath,
          compiledPrompt: cleanedCompiled,
        };
      });

      const hasPendingUploads = Object.keys(pendingFiles).length > 0;

      const attachedLongSeries =
        uiMode === 'long_script'
          ? allSeries.find((s) => s.id === longScriptAttachSeriesId) ?? null
          : null;
      const targetExistingSeries =
        uiMode === 'next_episode' ? selectedSeries : attachedLongSeries;
      const effectiveCommitMode: AutopilotMode = targetExistingSeries ? 'next_episode' : 'new_series';
      const computedDurationSec = Math.max(
        15,
        Math.min(
          900,
          Math.round(sanitizedShots.reduce((acc, s) => acc + s.durationSec, 0)) || durationSec,
        ),
      );

      const commitRes = await api.autopilotCommit({
        mode: effectiveCommitMode,
        existingChannelId: targetExistingSeries?.channelId,
        existingSeriesId: targetExistingSeries?.id,
        existingBibleId: targetExistingSeries?.bibleId ?? undefined,
        channelName: plan.channelName.trim() || 'Kênh Phim AI',
        niche:
          plan.caseId === 'C3'
            ? 'product_ugc'
            : plan.caseId === 'C1'
              ? 'storytelling_doc'
              : plan.caseId === 'C6'
                ? 'cinematic_trailer'
                : 'serialized_drama',
        language: 'vi-VN',
        seriesTitle: plan.seriesTitle.trim() || 'Series Phim AI',
        episodeTitle: plan.episodeTitle.trim() || `Tập ${plan.episodeNumber}`,
        episodeNumber: plan.episodeNumber,
        caseId: plan.caseId,
        aspectRatio: plan.aspectRatio,
        durationSec: computedDurationSec,
        audioMode: plan.audioMode,
        styleToken: plan.styleToken.trim() || '35mm cinematic realism',
        lightingLock: plan.lightingLock.trim() || 'balanced cinematic lighting',
        negativePromptGlobal:
          plan.negativePromptGlobal.trim() || 'watermark, blurry, distorted text, morphing limbs',
        hookText: plan.hookText.trim(),
        thumbnailText: plan.thumbnailText.trim(),
        scriptText: plan.scriptText.trim(),
        cliffhangerHook: plan.cliffhangerHook.trim(),
        stateIn: plan.stateIn,
        stateOutDraft: plan.stateOutDraft,
        characters: normalizedCharacters,
        shots: sanitizedShots,
        launchToFlow: !hasPendingUploads,
        executionMode: 'hybrid_flow_bridge',
      });

      const uploadEntries = Object.entries(pendingFiles).filter(
        ([tempKey]) => Boolean(commitRes.assetIdByTempKey[tempKey]),
      );
      let uploadedCount = 0;
      for (let idx = 0; idx < uploadEntries.length; idx += 1) {
        const [tempKey, file] = uploadEntries[idx]!;
        const realAssetId = commitRes.assetIdByTempKey[tempKey];
        if (realAssetId) {
          setCommitProgress(`Đang tải ảnh nhân vật (${idx + 1}/${uploadEntries.length}): ${file.name}...`);
          await api.uploadBibleAssetImage(realAssetId, file);
          uploadedCount += 1;
        }
      }

      let finalRunId = commitRes.runId;
      if (hasPendingUploads && !finalRunId) {
        setCommitProgress('Đang khởi chạy DAG Google Flow...');
        const started = await api.startRun({
          workflowId: commitRes.workflowId,
          episodeId: commitRes.episodeId,
          executionMode: 'hybrid_flow_bridge',
        });
        finalRunId = started.run.id;
      }

      await Promise.all([refreshChannels(), refreshWorkflows(), refreshBridgeQueue()]);
      pushToast({
        tone: 'success',
        title: `Đã đẩy ${commitRes.shots.length} cảnh sang Google Flow Bridge!`,
        description:
          uploadedCount > 0
            ? `Đã tải ${uploadedCount} ảnh nhân vật gốc lên Visual Bible trước khi chạy DAG.`
            : 'Mở Chrome Side-Panel trên flow.google để nhận Shot 1 ngay.',
      });
      if (finalRunId) {
        navigateTo(
          '/bridge',
          openAntigravity ? { runId: finalRunId, openAntigravity: '1' } : { runId: finalRunId },
        );
      } else {
        navigateTo('/bridge', openAntigravity ? { openAntigravity: '1' } : undefined);
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Lưu & đẩy sang Google Flow thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setCommitting(false);
      setCommitProgress('');
    }
  };

  const hookWords = plan ? countWords(plan.hookText) : 0;
  const thumbWords = plan ? countWords(plan.thumbnailText) : 0;
  const allShotLeaks = useMemo(() => {
    if (!plan) return [];
    return plan.shots.flatMap((s) => findPromptJargonLeaks(s.compiledPrompt));
  }, [plan]);
  const totalPhotosReady = useMemo(() => {
    if (!plan) return 0;
    return plan.characters.filter((c) => Boolean(pendingFiles[c.tempKey] || c.tempImageUrl)).length;
  }, [plan, pendingFiles]);

  return (
    <div className="w-full space-y-5 font-sans text-[#0F172A]">
      {/* Compact Header Shortcut Strip -> Explainer 60fps */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[11px] border border-[#E2E8F0] bg-white/85 px-4 py-2.5 text-sm">
        <div className="flex items-center gap-2 text-[#475569]">
          <span className="font-mono text-[13px] font-bold text-[#C2410C]">
            {plan ? 'Bước 2/3 · Chỉnh sửa & Đẩy Google Flow' : 'Bước 1/3 · Nhập ý tưởng & Thông số'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => navigateTo('/explainer')}
          className="inline-flex cursor-pointer items-center gap-1.5 text-[13.5px] font-semibold text-[#0369A1] transition-colors hover:text-[#FF5A1F]"
        >
          <MonitorPlay className="h-4 w-4 shrink-0" />
          <span>Làm video kiến thức / biểu đồ 60fps ($0 phí API)? → Mở Explainer 60fps</span>
        </button>
      </div>

      {/* STEP 1: CORE SETUP */}
      <section className={plan ? 'glass-card p-5' : 'border-beam p-5'}>
        <div className="relative z-[2] space-y-4">
          {/* Mode Switcher + 4 Quick Presets + Compact Engine Pill */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex flex-wrap rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('new_series');
                    setUiMode('new_series');
                  }}
                  className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 text-sm font-bold transition-all ${
                    uiMode === 'new_series'
                      ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-xs'
                      : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  }`}
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Phim mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('next_episode');
                    setUiMode('next_episode');
                  }}
                  className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 text-sm font-bold transition-all ${
                    uiMode === 'next_episode'
                      ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-xs'
                      : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  }`}
                >
                  <Layers className="h-4 w-4" />
                  <span>Tập N+1</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUiMode('long_script')}
                  className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 text-sm font-bold transition-all ${
                    uiMode === 'long_script'
                      ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-xs'
                      : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  }`}
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Kịch bản Tập dài (2–15 phút)</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => navigateTo('/settings')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 py-1.5 font-mono text-[13px] font-bold transition-colors ${
                  geminiConfigured
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${geminiConfigured ? 'bg-[#10B981]' : 'bg-[#FF5A1F]'}`} />
                <span>{geminiConfigured ? 'Gemini Live' : 'Smart Offline'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {IDEA_PRESETS.map((preset) => (
                <button key={preset.id} type="button" onClick={() => applyPreset(preset)} className="chip-filter min-h-[36px]">
                  <span>{preset.title}</span>
                  <span className="font-mono text-[13px] font-bold text-[#C2410C]">{preset.badge}</span>
                </button>
              ))}
            </div>
          </div>

          {/* LONG-FORM FULL-EPISODE SCRIPT MODE (2–15 MIN · UP TO 60 SHOTS) */}
          {uiMode === 'long_script' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/85 px-4 py-2.5 text-sm">
                <span className="text-[#9A3412]">
                  Dán toàn bộ kịch bản 1 tập (hỗ trợ <code className="font-mono font-bold">[Hồi 1]</code> và lời thoại đa nhân vật{' '}
                  <code className="font-mono font-bold">[Mochi]:</code> / <code className="font-mono font-bold">[Bé Nam]:</code>) → tự tách thành <strong>6–60 cảnh</strong> khớp đúng nhịp giọng đọc tiếng Việt.
                </span>
                <button
                  type="button"
                  onClick={handleLoadMochiSampleScript}
                  className="btn-secondary min-h-[36px] shrink-0 px-3 py-1 text-[13.5px] font-bold text-[#C2410C]"
                >
                  <Sparkles className="h-4 w-4 text-[#EA580C]" />
                  <span>Nạp mẫu Tập 1 Mochi (4 Hồi · 18 cảnh)</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="space-y-3 xl:col-span-8">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">
                        Gắn vào Series có sẵn (giữ nguyên ảnh nhân vật)
                      </label>
                      <select
                        value={longScriptAttachSeriesId}
                        onChange={(e) => setLongScriptAttachSeriesId(e.target.value)}
                        className="input-control w-full text-sm font-semibold"
                      >
                        <option value="">+ Tạo Series mới từ kịch bản này</option>
                        {allSeries.map((ser) => (
                          <option key={ser.id} value={ser.id}>
                            [{ser.channelName}] {ser.title} ({ser.episodes.length} tập)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">
                        Tên Tập Phim
                      </label>
                      <input
                        type="text"
                        value={longScriptEpisodeTitle}
                        onChange={(e) => setLongScriptEpisodeTitle(e.target.value)}
                        placeholder="VD: Tập 1: Chiếc Bánh Mì Ghi Nhớ (Bản Đầy Đủ)"
                        className="input-control w-full text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <label className="font-bold text-[#0F172A]">Kịch Bản Đầy Đủ Cả Tập (Tiếng Việt)</label>
                      <span className="font-mono text-[13px] font-semibold text-[#C2410C]">
                        {countWords(longScriptText)} từ · ước tính ~
                        {Math.max(1, Math.round((countWords(longScriptText) / Math.max(100, longScriptWpm)) * 60))}s
                      </span>
                    </div>
                    <textarea
                      rows={9}
                      value={longScriptText}
                      onChange={(e) => setLongScriptText(e.target.value)}
                      placeholder={'[Hồi 1: Mở đầu]\n[Người kể]: ...\n[Mochi]: ...\n[Bé Nam]: ...'}
                      className="input-control w-full px-3.5 py-2.5 text-[14.5px] leading-relaxed"
                    />
                  </div>
                </div>

                <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4 xl:col-span-4">
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">
                      Phong Cách Hình Ảnh
                    </label>
                    <select
                      value={longScriptStylePreset}
                      onChange={(e) =>
                        setLongScriptStylePreset(
                          e.target.value as 'anime_2d_doraemon' | 'drama_cinema' | 'history_doc' | 'product_ugc' | 'custom',
                        )
                      }
                      className="input-control w-full text-sm font-semibold"
                    >
                      {LONGFORM_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Khung hình</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['16:9', '9:16'] as AspectRatio[]).map((ar) => (
                        <button
                          key={ar}
                          type="button"
                          onClick={() => setAspectRatio(ar)}
                          className={`min-h-[38px] cursor-pointer rounded-[8px] border font-mono text-sm font-bold ${
                            aspectRatio === ar ? 'border-[#EA580C] bg-[#FF5A1F] text-white' : 'border-[#E2E8F0] bg-white text-[#475569]'
                          }`}
                        >
                          {ar === '16:9' ? '16:9 Ngang' : '9:16 Dọc'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 flex items-center justify-between text-[13.5px] font-semibold text-[#0F172A]">
                      <span>Số cảnh tối đa</span>
                      <span className="font-mono font-bold text-[#C2410C]">{longScriptMaxShots} cảnh</span>
                    </label>
                    <input
                      type="range"
                      min={6}
                      max={60}
                      step={2}
                      value={longScriptMaxShots}
                      onChange={(e) => setLongScriptMaxShots(Number(e.target.value))}
                      className="range-orange mt-1 w-full"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">
                      Nhịp giọng đọc tiếng Việt
                    </label>
                    <select
                      value={longScriptWpm}
                      onChange={(e) => setLongScriptWpm(Number(e.target.value))}
                      className="input-control w-full text-sm"
                    >
                      <option value={130}>Chậm truyền cảm (130 từ/phút)</option>
                      <option value={145}>Chuẩn tự nhiên (145 từ/phút)</option>
                      <option value={165}>Nhanh hoạt hình sôi nổi (165 từ/phút)</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={planning || longScriptText.trim().length < 20}
                    onClick={() => void handleSplitLongFormScript()}
                    className="btn-primary mt-2 min-h-[44px] w-full justify-center px-4 py-2.5 text-[15px] font-bold"
                  >
                    {planning ? <RefreshCw className="h-5 w-5 animate-spin" /> : <BookOpen className="h-5 w-5" />}
                    <span>{planning ? 'Đang tách kịch bản...' : 'Tự Chia Hồi & Tách Cảnh'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
          {/* Next Episode Series Picker & Hero Frame Tập N+1 Preview */}
          {mode === 'next_episode' && (
            <div className="rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/85 p-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <label className="mb-1.5 block text-sm font-bold text-[#0369A1]">
                    Chọn Series cần viết tiếp Tập N+1
                  </label>
                  {allSeries.length === 0 ? (
                    <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-sm text-[#C2410C]">
                      Chưa có Series nào — chọn &ldquo;Phim mới&rdquo; để tạo Tập 1 trước.
                    </div>
                  ) : (
                    <select
                      value={selectedSeries?.id ?? ''}
                      onChange={(e) => setSelectedSeriesId(e.target.value)}
                      className="input-control w-full text-sm font-semibold"
                    >
                      {allSeries.map((ser) => (
                        <option key={ser.id} value={ser.id}>
                          [{ser.channelName}] {ser.title} ({ser.episodes.length} tập → Tập {ser.episodes.length + 1})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {selectedSeries && (
                  <div className="space-y-2.5 rounded-[10px] border border-[#BAE6FD] bg-white/95 p-3.5 text-sm lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#0F172A]">
                        Kế thừa State[{nextEpContext?.previousEpisodeNumber ?? latestSeriesEpisode?.episodeNumber ?? 0}] → Tập{' '}
                        {nextEpContext?.nextEpisodeNumber ?? (latestSeriesEpisode?.episodeNumber ?? 0) + 1}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {loadingNextEpCtx && <span className="chip-info font-mono">Đang nạp...</span>}
                        <span className="chip-info font-mono">
                          {(nextEpContext?.bibleAssets ?? selectedSeriesBible?.assets ?? []).filter((a) => a.assetType !== 'sliced_tile').length} tài sản Bible
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-3 sm:flex-row">
                      {nextEpContext?.finalFrameUrl && (
                        <div className="w-full shrink-0 space-y-1.5 rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5]/70 p-2.5 sm:w-44">
                          <div className="inline-flex items-center gap-1 font-mono text-[13px] font-bold text-[#047857]">
                            <Check className="h-3.5 w-3.5" /> Hero Frame Tập {nextEpContext.previousEpisodeNumber}
                          </div>
                          <img
                            src={resolveArtifactUrl(nextEpContext.finalFrameUrl)}
                            alt="Episode N Closing Hero Frame"
                            className="h-24 w-full rounded border border-[#A7F3D0] bg-[#0F172A] object-contain"
                          />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-2">
                        <p className="text-[13.5px] text-[#475569]">
                          <strong className="text-[#0F172A]">Cliffhanger trước:</strong>{' '}
                          {nextEpContext?.stateOut?.cliffhangerHook ||
                            latestSeriesEpisode?.stateOut?.cliffhangerHook ||
                            latestSeriesEpisode?.stateIn?.cliffhangerHook ||
                            selectedSeries.premise ||
                            '(Theo tiền đề series)'}
                        </p>
                        {!nextEpContext?.finalFrameUrl && (
                          <p className="text-[13px] text-[#64748B]">
                            Chưa có Closing Hero Frame (sẽ tự nối khi Tập trước xuất MasterVideo).
                          </p>
                        )}
                        {nextEpContext && nextEpContext.characterSnapshots.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {nextEpContext.characterSnapshots.slice(0, 3).map((cs) => (
                              <span key={cs.name} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[13px]">
                                <strong className="text-[#C2410C]">{cs.name}</strong>
                                {cs.wardrobe ? ` · ${cs.wardrobe}` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Main Idea Input + Core Parameters */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="space-y-3.5 xl:col-span-7">
              <div>
                <label className="mb-1 block text-sm font-bold text-[#0F172A]">
                  Ý tưởng / Chủ đề phim hoặc diễn biến tập này
                </label>
                <textarea
                  rows={3}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Mô tả ý tưởng phim, nhân vật chính hoặc cú twist bạn muốn..."
                  className="input-control w-full px-3.5 py-2.5 text-[15px] leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Tông cảm xúc</label>
                  <input type="text" value={mood} onChange={(e) => setMood(e.target.value)} className="input-control w-full text-sm" />
                </div>
                <div>
                  <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Ghi chú đạo diễn (tùy chọn)</label>
                  <input type="text" value={customNotes} onChange={(e) => setCustomNotes(e.target.value)} placeholder="VD: mở đầu cảnh mưa, kết bất ngờ..." className="input-control w-full text-sm" />
                </div>
              </div>
            </div>

            <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 xl:col-span-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Thể loại (Case)</label>
                  <select value={caseId} onChange={(e) => setCaseId(e.target.value as CaseId)} className="input-control w-full text-sm font-semibold">
                    {AUTOPILOT_CASE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Khung hình</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['9:16', '16:9'] as AspectRatio[]).map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() => setAspectRatio(ar)}
                        className={`min-h-[38px] cursor-pointer rounded-[8px] border font-mono text-sm font-bold ${
                          aspectRatio === ar ? 'border-[#EA580C] bg-[#FF5A1F] text-white' : 'border-[#E2E8F0] bg-white text-[#475569]'
                        }`}
                      >
                        {ar === '9:16' ? '9:16 Dọc' : '16:9 Ngang'}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Thời lượng</label>
                  <div className="grid grid-cols-4 gap-1">
                    {[30, 60, 120, 180].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setDurationSec(sec)}
                        className={`min-h-[38px] cursor-pointer rounded-[8px] border font-mono text-[13px] font-bold ${
                          durationSec === sec ? 'border-[#EA580C] bg-[#FF5A1F] text-white' : 'border-[#E2E8F0] bg-white text-[#475569]'
                        }`}
                      >
                        {sec >= 60 ? `${sec / 60}p` : `${sec}s`}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 flex items-center justify-between text-[13.5px] font-semibold text-[#0F172A]">
                    <span>Số cảnh</span>
                    <span className="font-mono font-bold text-[#C2410C]">{shotCount} cảnh</span>
                  </label>
                  <input type="range" min={3} max={30} step={1} value={shotCount} onChange={(e) => setShotCount(Number(e.target.value))} className="range-orange mt-2 w-full" />
                </div>
                <div>
                  <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Âm thanh</label>
                  <select value={audioMode} onChange={(e) => setAudioMode(e.target.value as AudioMode)} className="input-control w-full text-sm">
                    <option value="voiceover_first">Voiceover tiếng Việt</option>
                    <option value="native_dialogue_hero">Thoại ngắn ≤6s</option>
                    <option value="lyria_bpm_grid">Nhạc nhịp BPM</option>
                    <option value="silent_broll_music">B-Roll + Nhạc nền</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Primary Action + Subtle External AI Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3.5">
            <button
              type="button"
              onClick={() => setShowExternalAi((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 text-[13.5px] font-semibold text-[#475569] transition-colors hover:text-[#C2410C]"
            >
              <Wand2 className="h-4 w-4 text-[#EA580C]" />
              <span>Hoặc dùng ChatGPT / Gemini Web miễn phí (Copy/Paste JSON)</span>
              {showExternalAi ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            <button
              type="button"
              disabled={planning}
              onClick={() => void handleGeneratePlan()}
              className="btn-primary min-h-[44px] px-6 py-2.5 text-[15px] font-bold"
            >
              {planning ? <RefreshCw className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
              <span>{planning ? 'AI đang lên trọn bộ...' : plan ? 'Tạo lại kịch bản mới' : 'AI Lên Trọn Bộ Phim'}</span>
            </button>
          </div>

          {showExternalAi && (
            <div className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-[#C2410C]">
                  Copy Prompt chuẩn → Dán vào ChatGPT/Gemini Web → Dán JSON kết quả vào ô dưới
                </div>
                <button type="button" disabled={loadingExternalPrompt} onClick={() => void handleCopyExternalPrompt()} className="btn-primary min-h-[38px] px-3.5 py-1.5 text-sm">
                  {copiedExternalPrompt ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span>{copiedExternalPrompt ? 'Đã Copy!' : 'Copy Prompt chuẩn'}</span>
                </button>
              </div>
              {externalPromptPreview && (
                <details className="rounded border border-[#FED7AA] bg-white p-2.5 text-[13px]">
                  <summary className="cursor-pointer font-semibold text-[#C2410C]">Xem Prompt vừa copy</summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[13px]">{externalPromptPreview}</pre>
                </details>
              )}
              <textarea
                rows={3}
                value={externalJsonInput}
                onChange={(e) => setExternalJsonInput(e.target.value)}
                placeholder='Dán khối JSON trả về từ AI...'
                className="input-control w-full bg-white font-mono text-[13.5px]"
              />
              <div className="flex justify-end">
                <button type="button" disabled={parsingExternal || !externalJsonInput.trim()} onClick={() => void handleParseExternalImport()} className="btn-primary min-h-[38px] px-4 py-1.5 text-sm">
                  <Wand2 className="h-4 w-4" /> {parsingExternal ? 'Đang nạp...' : 'Nạp trọn bộ từ JSON'}
                </button>
              </div>
            </div>
          )}
            </>
          )}
        </div>
      </section>

      {/* STEP 2: EDITABLE WORKBENCH */}
      {plan && (
        <div ref={workbenchRef} className="space-y-5">
          {/* Warning Banner ONLY when an actual warning or prompt jargon leak exists */}
          {(plan.warning || allShotLeaks.length > 0) && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED] px-4 py-3 text-sm text-[#C2410C]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
                <span>
                  {plan.warning && <span className="mr-2">{plan.warning}</span>}
                  {allShotLeaks.length > 0 && (
                    <strong>Phát hiện {allShotLeaks.length} từ khóa code trong prompt cần lọc.</strong>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {allShotLeaks.length > 0 && (
                  <button type="button" onClick={handleCleanAllPrompts} className="btn-primary min-h-[36px] px-3 py-1 text-[13.5px]">
                    <Sparkles className="h-3.5 w-3.5" /> Làm sạch tất cả
                  </button>
                )}
                {plan.warning && (
                  <button type="button" onClick={() => navigateTo('/settings')} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">
                    <Settings className="h-3.5 w-3.5 text-[#EA580C]" /> Gemini Key
                  </button>
                )}
              </div>
            </section>
          )}

          {/* 2A. Compact 1-Row Style DNA Summary Toggle */}
          <section className="glass-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowStyleDna((v) => !v)}
              className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[#FFF7ED]/60"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <Film className="h-4 w-4 shrink-0 text-[#EA580C]" />
                <span className="font-display text-[15px] font-bold text-[#0F172A]">
                  {plan.channelName} · {plan.seriesTitle} · Tập {plan.episodeNumber}: {plan.episodeTitle}
                </span>
                <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-[13px] font-semibold text-[#475569]">
                  {plan.caseId} · {plan.aspectRatio}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-[#C2410C]">
                <span>Chỉnh Style DNA &amp; Ánh sáng</span>
                {showStyleDna ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </span>
            </button>

            {showStyleDna && (
              <div className="space-y-3 border-t border-[#E2E8F0] p-5">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold">Tên Kênh</label>
                    <input type="text" value={plan.channelName} onChange={(e) => setPlan({ ...plan, channelName: e.target.value })} className="input-control w-full text-sm font-semibold" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold">Tên Series</label>
                    <input type="text" value={plan.seriesTitle} onChange={(e) => setPlan({ ...plan, seriesTitle: e.target.value })} className="input-control w-full text-sm font-semibold" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold">Tiêu đề Tập {plan.episodeNumber}</label>
                    <input type="text" value={plan.episodeTitle} onChange={(e) => setPlan({ ...plan, episodeTitle: e.target.value })} className="input-control w-full text-sm font-semibold" />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold">Visual Style Token</label>
                    <input type="text" value={plan.styleToken} onChange={(e) => setPlan({ ...plan, styleToken: e.target.value })} className="input-control w-full font-mono text-[13.5px]" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold">Lighting Lock</label>
                    <input type="text" value={plan.lightingLock} onChange={(e) => setPlan({ ...plan, lightingLock: e.target.value })} className="input-control w-full font-mono text-[13.5px]" />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 2B. Characters & Direct Portrait Upload */}
          <section className="glass-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div className="flex items-center gap-2.5">
                <BookOpen className="h-5 w-5 text-[#0369A1]" />
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  Nhân Vật &amp; Bối Cảnh ({totalPhotosReady}/{plan.characters.length} đã có ảnh)
                </h3>
              </div>
              <button type="button" onClick={handleAddCharacter} className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm">
                <Plus className="h-4 w-4 text-[#EA580C]" /> Thêm nhân vật
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {plan.characters.map((char) => {
                const previewSrc =
                  pendingPreviews[char.tempKey] ||
                  (char.tempImageUrl ? resolveArtifactUrl(char.tempImageUrl) : '');
                const cleanImgPrompt = sanitizeFlowPrompt(
                  char.imagePrompt ||
                    `Photorealistic 35mm cinema reference portrait of ${char.name}: ${char.promptToken}. ${plan.styleToken}.`,
                );
                const isGenerating = generatingImgKey === char.tempKey;
                const imgNotice = imgNoticeByKey[char.tempKey];

                return (
                  <article key={char.tempKey} className="flex flex-col space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/92 p-4">
                    <div className="flex items-center gap-2">
                      <select
                        value={char.assetType}
                        onChange={(e) => updateCharacter(char.tempKey, { assetType: e.target.value as BibleAssetType })}
                        className="input-control min-h-[36px] px-2 py-1 text-[13.5px] font-bold text-[#C2410C]"
                      >
                        {(['character', 'location', 'prop', 'product_plate'] as BibleAssetType[]).map((t) => (
                          <option key={t} value={t}>{ASSET_TYPE_VI[t]}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={char.roleTag}
                        onChange={(e) => updateCharacter(char.tempKey, { roleTag: e.target.value })}
                        placeholder="Vai trò..."
                        className="input-control min-h-[36px] min-w-0 flex-1 px-2.5 py-1 font-mono text-[13px] font-semibold"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveCharacter(char.tempKey)}
                        title="Xóa thẻ này"
                        className="cursor-pointer rounded p-1.5 text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="relative overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                      {previewSrc ? (
                        <img src={previewSrc} alt={char.name} className="h-40 w-full object-contain bg-[#0F172A]/5" />
                      ) : (
                        <div className="flex h-32 flex-col items-center justify-center gap-1 px-3 text-center text-[13px] text-[#64748B]">
                          <ImageIcon className="h-5 w-5 text-[#EA580C]" />
                          <span>Tải ảnh chân dung hoặc sinh bằng Nano Banana</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="btn-primary min-h-[36px] flex-1 cursor-pointer whitespace-nowrap px-3 py-1 text-[13.5px]">
                        <Upload className="h-4 w-4 shrink-0" />
                        <span>{previewSrc ? 'Đổi ảnh' : 'Tải ảnh'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/*"
                          className="hidden"
                          onChange={(e) => {
                            handleSelectCharacterImage(char.tempKey, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => void handleGenerateCharacterImage(char)}
                        className="btn-secondary min-h-[36px] shrink-0 px-3 py-1 text-[13.5px]"
                      >
                        <Sparkles className={`h-4 w-4 text-[#EA580C] ${isGenerating ? 'animate-spin' : ''}`} />
                        <span>{isGenerating ? 'Đang sinh...' : 'Nano Banana'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(`img_${char.tempKey}`, cleanImgPrompt, `prompt ảnh "${char.name}"`)}
                        title="Copy prompt tạo ảnh sạch"
                        className="btn-ghost min-h-[36px] shrink-0 border border-[#E2E8F0] px-2.5 py-1 text-[13px]"
                      >
                        {copiedId === `img_${char.tempKey}` ? <Check className="h-4 w-4 text-[#047857]" /> : <Copy className="h-4 w-4" />}
                      </button>
                    </div>

                    {imgNotice && (
                      <div className="rounded border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1.5 text-[13px] text-[#C2410C]">
                        {imgNotice}
                      </div>
                    )}

                    <input
                      type="text"
                      value={char.name}
                      onChange={(e) => updateCharacter(char.tempKey, { name: e.target.value })}
                      className="input-control min-h-[36px] w-full text-sm font-bold"
                    />
                    <textarea
                      rows={2}
                      value={char.promptToken}
                      onChange={(e) => updateCharacter(char.tempKey, { promptToken: e.target.value })}
                      placeholder="Mô tả ngoại hình & trang phục..."
                      className="input-control w-full font-mono text-[13px]"
                    />
                  </article>
                );
              })}
            </div>
          </section>

          {/* 2C. Script, Hook 3s & Cliffhanger */}
          <section className="glass-card space-y-4 p-5">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] pb-3.5">
              <Clapperboard className="h-5 w-5 text-[#EA580C]" />
              <h3 className="font-display text-lg font-bold text-[#0F172A]">Kịch Bản, Hook 3s &amp; Cliffhanger</h3>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              <div className="md:col-span-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-sm font-semibold">Hook 3 giây đầu</label>
                  <span className={`rounded border px-2 py-0.5 font-mono text-[13px] font-bold ${hookWords > 0 && hookWords <= 12 ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'}`}>
                    {hookWords}/12 từ
                  </span>
                </div>
                <input type="text" value={plan.hookText} onChange={(e) => setPlan({ ...plan, hookText: e.target.value })} className="input-control w-full text-sm font-semibold" />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-sm font-semibold">Chữ Thumbnail</label>
                  <span className={`rounded border px-2 py-0.5 font-mono text-[13px] font-bold ${thumbWords > 0 && thumbWords <= 4 ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'}`}>
                    {thumbWords}/4 từ
                  </span>
                </div>
                <input type="text" value={plan.thumbnailText} onChange={(e) => setPlan({ ...plan, thumbnailText: e.target.value })} className="input-control w-full font-mono text-sm font-bold text-[#C2410C]" />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-sm font-semibold">Kịch bản &amp; Lời dẫn Tập {plan.episodeNumber}</label>
              <textarea rows={4} value={plan.scriptText} onChange={(e) => setPlan({ ...plan, scriptText: e.target.value })} className="input-control w-full px-3.5 py-2.5 text-[14.5px] leading-relaxed" />
            </div>

            <div>
              <label className="mb-1 block text-sm font-semibold">Cliffhanger cuối tập (nối sang Tập {plan.episodeNumber + 1})</label>
              <input type="text" value={plan.cliffhangerHook} onChange={(e) => setPlan({ ...plan, cliffhangerHook: e.target.value })} className="input-control w-full text-sm" />
            </div>
          </section>

          {/* 2D. Shotlist & Prompts (Preserving 2-Row Non-Overlapping Header) */}
          <section className="glass-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div className="flex items-center gap-2.5">
                <Camera className="h-5 w-5 text-[#EA580C]" />
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  Danh Sách Cảnh Quay ({plan.shots.length} cảnh)
                </h3>
              </div>
              <button type="button" onClick={handleAddShot} className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm">
                <Plus className="h-4 w-4 text-[#EA580C]" /> Thêm cảnh quay
              </button>
            </div>

            <div className="space-y-4">
              {plan.shots.map((shot, idx) => {
                const leaks = findPromptJargonLeaks(shot.compiledPrompt);
                const isRewriting = rewritingShotIdx === idx;
                const refCount = shot.referenceTempKeys.length;

                return (
                  <article key={`${shot.shotCode}-${idx}`} className="space-y-3.5 rounded-[12px] border border-[#E2E8F0] bg-white/92 p-4">
                    {/* Crisp 2-Row Non-Overlapping Shot Header */}
                    <div className="space-y-2.5 border-b border-[#E2E8F0] pb-3.5">
                      <div className="flex items-center gap-2.5">
                        <span className="shrink-0 rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-1.5 font-mono text-[13.5px] font-bold text-white tabular-nums">
                          {shot.shotCode}
                        </span>
                        <input
                          type="text"
                          value={shot.title}
                          onChange={(e) => updateShot(idx, { title: e.target.value })}
                          placeholder="Tiêu đề cảnh..."
                          className="input-control min-h-[40px] min-w-0 flex-1 text-[15px] font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveShot(idx)}
                          title="Xóa cảnh này"
                          className="inline-flex h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                        <div className="min-w-0 md:col-span-5">
                          <select
                            value={shot.flowMode}
                            onChange={(e) => updateShot(idx, { flowMode: e.target.value as ShotOperationMode })}
                            aria-label="Chế độ Google Flow"
                            className="input-control min-h-[40px] w-full px-3 py-1.5 text-sm font-semibold text-[#C2410C]"
                          >
                            {(['ingredients_to_video', 'text_to_video', 'first_last_frame', 'extend_video', 'flow_camera_controls'] as ShotOperationMode[]).map((fm) => (
                              <option key={fm} value={fm}>{FLOW_OP_MODE_LABELS[fm]}</option>
                            ))}
                          </select>
                        </div>
                        <div className="min-w-0 md:col-span-5">
                          <select
                            value={shot.cameraMovement}
                            onChange={(e) => updateShot(idx, { cameraMovement: e.target.value as CameraMovement })}
                            aria-label="Chuyển động máy quay"
                            className="input-control min-h-[40px] w-full px-3 py-1.5 text-sm"
                          >
                            {(Object.keys(CAMERA_LABELS) as CameraMovement[]).map((cam) => (
                              <option key={cam} value={cam}>{CAMERA_LABELS[cam]}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex min-h-[40px] items-center justify-between gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 font-mono text-sm md:col-span-2">
                          <input
                            type="number"
                            min={2}
                            max={15}
                            value={shot.durationSec}
                            onChange={(e) => updateShot(idx, { durationSec: Math.min(15, Math.max(2, Number(e.target.value) || 6)) })}
                            aria-label="Thời lượng cảnh (giây)"
                            className="w-12 min-w-0 flex-1 bg-transparent text-center font-bold text-[#0F172A] outline-none tabular-nums"
                          />
                          <span className="shrink-0 font-semibold text-[#64748B]">giây</span>
                        </div>
                      </div>
                    </div>

                    {idx === 0 && mode === 'next_episode' && nextEpContext?.finalFrameUrl && (
                      <div className="flex items-center gap-3 rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5]/80 p-2.5 text-[13.5px]">
                        <img src={resolveArtifactUrl(nextEpContext.finalFrameUrl)} alt="Hero Frame" className="h-12 w-16 shrink-0 rounded border border-[#A7F3D0] bg-[#0F172A] object-contain" />
                        <span className="font-semibold text-[#047857]">
                          Start Frame Cảnh 1 đã khóa tự động từ Closing Hero Frame Tập {nextEpContext.previousEpisodeNumber}
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
                      <div className="lg:col-span-5">
                        <label className="mb-1 block text-[13.5px] font-semibold">Lời dẫn tiếng Việt</label>
                        <textarea
                          rows={4}
                          value={shot.vietnameseNarration}
                          onChange={(e) => updateShot(idx, { vietnameseNarration: e.target.value })}
                          placeholder="Lời dẫn tiếng Việt đọc đè trên cảnh..."
                          className="input-control w-full px-3 py-2 text-sm leading-relaxed"
                        />
                      </div>

                      <div className="space-y-1.5 lg:col-span-7">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[13.5px] font-semibold">Prompt Google Flow</label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {leaks.length > 0 && (
                              <>
                                <span className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FEFCE8] px-2 py-0.5 font-mono text-[13px] font-bold text-[#B45309]">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  <span>Dính từ khóa: {leaks.slice(0, 2).join(', ')}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateShot(idx, { compiledPrompt: sanitizeFlowPrompt(shot.compiledPrompt) })}
                                  className="cursor-pointer rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 text-[13px] font-bold text-[#C2410C]"
                                >
                                  Làm sạch
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleCopyText(`shot_${idx}`, shot.compiledPrompt, `Prompt cảnh ${shot.shotCode}`)}
                              className="btn-ghost min-h-[32px] border border-[#E2E8F0] px-2.5 py-1 text-[13px]"
                            >
                              {copiedId === `shot_${idx}` ? <Check className="h-3.5 w-3.5 text-[#047857]" /> : <Copy className="h-3.5 w-3.5" />}
                              <span>Copy</span>
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={4}
                          value={shot.compiledPrompt}
                          onChange={(e) => updateShot(idx, { compiledPrompt: e.target.value })}
                          className="input-control w-full bg-[#F8FAFC] px-3 py-2 font-mono text-[13.5px] leading-relaxed"
                        />
                      </div>
                    </div>

                    {plan.characters.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E2E8F0] pt-2.5">
                        <span className="text-[13px] font-semibold text-[#64748B]">
                          Nhân vật ({refCount}/3 Veo):
                        </span>
                        {plan.characters.map((ch) => {
                          const checked = shot.referenceTempKeys.includes(ch.tempKey);
                          const thumb = pendingPreviews[ch.tempKey] || (ch.tempImageUrl ? resolveArtifactUrl(ch.tempImageUrl) : '');
                          return (
                            <button
                              key={ch.tempKey}
                              type="button"
                              onClick={() => toggleShotRef(idx, ch.tempKey)}
                              className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 py-1 text-[13px] font-semibold ${
                                checked ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]' : 'border-[#E2E8F0] bg-white text-[#475569]'
                              }`}
                            >
                              {thumb && <img src={thumb} alt={ch.name} className="h-4 w-4 rounded-full object-cover" />}
                              <span>{ch.name}</span>
                              {checked && <Check className="h-3.5 w-3.5 text-[#EA580C]" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 rounded-[9px] border border-[#FED7AA]/80 bg-[#FFF7ED]/55 p-2.5">
                      <Wand2 className="h-4 w-4 shrink-0 text-[#EA580C]" />
                      <input
                        type="text"
                        value={rewriteInputs[idx] ?? ''}
                        onChange={(e) => setRewriteInputs((prev) => ({ ...prev, [idx]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleRewriteShot(idx);
                          }
                        }}
                        placeholder="Góp ý để AI viết lại cảnh này (VD: cận cảnh ánh mắt dưới mưa, kịch tính hơn)..."
                        className="input-control min-h-[38px] min-w-[220px] flex-1 bg-white text-sm"
                      />
                      <button
                        type="button"
                        disabled={isRewriting || !(rewriteInputs[idx] ?? '').trim()}
                        onClick={() => void handleRewriteShot(idx)}
                        className="btn-secondary min-h-[38px] shrink-0 px-3.5 py-1 text-[13.5px]"
                      >
                        {isRewriting ? <RefreshCw className="h-4 w-4 animate-spin text-[#EA580C]" /> : <Sparkles className="h-4 w-4 text-[#EA580C]" />}
                        <span>{isRewriting ? 'Đang viết...' : 'Viết lại cảnh'}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* STEP 3: 1-CLICK COMMIT & PUSH TO GOOGLE FLOW */}
          <section className="border-beam p-5">
            <div className="relative z-[2] flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="font-mono text-[13px] font-bold text-[#047857]">
                  {plan.shots.length} cảnh · {plan.characters.length} tài sản ({totalPhotosReady} ảnh) · {plan.caseId} ({plan.aspectRatio})
                </div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  Lưu Trọn Bộ &amp; Đẩy Thẳng Sang Google Flow Extension
                </h3>
                {commitProgress && (
                  <div className="flex items-center gap-2 font-mono text-[13.5px] font-bold text-[#C2410C]">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    <span>{commitProgress}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={committing}
                  onClick={() => void handleCommitAndLaunchFlow(true)}
                  className="btn-secondary min-h-[44px] border-[#FDBA74] bg-[#FFF7ED] px-4 py-2 text-sm font-semibold text-[#C2410C] hover:bg-[#FFEDD5]"
                >
                  <Sparkles className="h-4 w-4 text-[#EA580C]" />
                  <span>Không có Flow? Làm trong Antigravity</span>
                </button>
                <a href="https://flow.google/" target="_blank" rel="noreferrer" className="btn-secondary min-h-[44px] px-4 py-2 text-sm">
                  <span>Mở flow.google</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  disabled={committing}
                  onClick={() => void handleCommitAndLaunchFlow(false)}
                  className="btn-primary min-h-[44px] px-5 py-2 text-[15px] font-bold"
                >
                  {committing ? <RefreshCw className="h-5 w-5 animate-spin" /> : <Rocket className="h-5 w-5" />}
                  <span>{committing ? 'Đang đẩy...' : 'Đẩy Sang Google Flow'}</span>
                  {!committing && <ArrowRight className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
