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
  Plus,
  RefreshCw,
  Rocket,
  Settings,
  ShieldCheck,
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
  cameraMovementToPhrase,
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
    title: 'Quảng Cáo Sản Phẩm UGC',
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

const AUTOPILOT_CASE_OPTIONS: Array<{ id: CaseId; label: string; hint: string }> = [
  { id: 'C2', label: 'C2 · Phim ngắn giữ nhân vật', hint: 'Drama, Series nối tập State[N]' },
  { id: 'C1', label: 'C1 · Kể chuyện / Tài liệu', hint: 'Lịch sử, giải thích, Audio-First' },
  { id: 'C3', label: 'C3 · Quảng cáo sản phẩm UGC', hint: 'Khóa bao bì, biến thể Hook' },
  { id: 'C6', label: 'C6 · Trailer / MV khớp nhịp', hint: 'Nhịp cắt nhanh, điện ảnh' },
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
  product_plate: 'Sản phẩm (Khóa C3)',
  contact_sheet: 'Contact Sheet',
  sliced_tile: 'Ảnh đã cắt',
};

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

  // Step 1: Basic setup inputs
  const [mode, setMode] = useState<AutopilotMode>('new_series');
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>('');
  const [topic, setTopic] = useState<string>(IDEA_PRESETS[0]!.topic);
  const [caseId, setCaseId] = useState<CaseId>('C2');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [durationSec, setDurationSec] = useState<number>(45);
  const [shotCount, setShotCount] = useState<number>(5);
  const [mood, setMood] = useState<string>(IDEA_PRESETS[0]!.mood);
  const [audioMode, setAudioMode] = useState<AudioMode>('voiceover_first');
  const [customNotes, setCustomNotes] = useState<string>('');

  // External free AI bridge (ChatGPT / Gemini Web)
  const [showExternalAi, setShowExternalAi] = useState(false);
  const [externalPromptPreview, setExternalPromptPreview] = useState('');
  const [externalJsonInput, setExternalJsonInput] = useState('');
  const [loadingExternalPrompt, setLoadingExternalPrompt] = useState(false);
  const [parsingExternal, setParsingExternal] = useState(false);
  const [copiedExternalPrompt, setCopiedExternalPrompt] = useState(false);

  // Visual Bibles list & Episode N -> N+1 Hero Frame / State context preview
  const [bibles, setBibles] = useState<BibleWithAssets[]>([]);
  const [nextEpContext, setNextEpContext] = useState<NextEpisodeContextResponse | null>(null);
  const [loadingNextEpCtx, setLoadingNextEpCtx] = useState(false);

  // Step 2: Editable Draft Workbench
  const [plan, setPlan] = useState<AutopilotPlanResponse | null>(null);
  const [planning, setPlanning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitProgress, setCommitProgress] = useState('');

  // Per-character local image upload before SQLite commit
  const [pendingFiles, setPendingFiles] = useState<Record<string, File>>({});
  const [pendingPreviews, setPendingPreviews] = useState<Record<string, string>>({});
  const previewsRef = useRef<Record<string, string>>({});
  previewsRef.current = pendingPreviews;

  // Per-character Nano Banana image generation & copy states
  const [generatingImgKey, setGeneratingImgKey] = useState<string | null>(null);
  const [imgNoticeByKey, setImgNoticeByKey] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Per-shot AI rewrite instruction
  const [rewriteInputs, setRewriteInputs] = useState<Record<number, string>>({});
  const [rewritingShotIdx, setRewritingShotIdx] = useState<number | null>(null);

  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const geminiConfigured = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );

  // Flatten all existing series for "AI Viết Tiếp Tập N+1"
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

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const url of Object.values(previewsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  // Load bibles for next_episode asset preview
  useEffect(() => {
    void refreshChannels();
    api
      .getBibles()
      .then((list) => setBibles(list))
      .catch(() => {});
  }, [refreshChannels]);

  // Hydrate URL query params (?mode=next_episode&seriesId=... or ?caseId=...)
  useEffect(() => {
    const qMode = route.params.get('mode');
    const qSeriesId = route.params.get('seriesId');
    const qCaseId = route.params.get('caseId') as CaseId | null;

    if (qMode === 'next_episode') {
      setMode('next_episode');
    }
    if (qSeriesId) {
      setSelectedSeriesId(qSeriesId);
    }
    if (qCaseId && (['C1', 'C2', 'C3', 'C6'] as CaseId[]).includes(qCaseId)) {
      setCaseId(qCaseId);
    }
  }, [route.params]);

  // Fetch Episode N Closing Hero Frame & Character State context whenever next_episode series changes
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
        if (!cancelled) {
          setNextEpContext(ctx);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNextEpContext(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingNextEpCtx(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedSeries?.id]);

  // When switching to next_episode or changing selectedSeries, auto-align defaults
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
    if (prevCliff) {
      setTopic(
        `Nối tiếp tập ${(latestSeriesEpisode?.episodeNumber ?? 0) + 1} của "${selectedSeries.title}": ${prevCliff}`,
      );
    } else {
      setTopic(`Viết tiếp tập ${(latestSeriesEpisode?.episodeNumber ?? 0) + 1} cho series "${selectedSeries.title}"`);
    }
  }, [mode, selectedSeriesId, selectedSeries, latestSeriesEpisode, allSeries]);

  const applyPreset = (preset: IdeaPreset): void => {
    setMode('new_series');
    setTopic(preset.topic);
    setCaseId(preset.caseId);
    setAspectRatio(preset.aspectRatio);
    setDurationSec(preset.durationSec);
    setShotCount(preset.shotCount);
    setMood(preset.mood);
    setAudioMode(preset.audioMode);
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
      pushToast({
        tone: 'warning',
        title: 'Hãy nhập ý tưởng hoặc chủ đề phim',
        description: 'Bạn có thể chọn nhanh 1 trong 4 mẫu ý tưởng ở phía trên.',
      });
      return;
    }
    if (mode === 'next_episode' && !selectedSeries) {
      pushToast({
        tone: 'warning',
        title: 'Chưa có Series nào để viết tiếp',
        description: 'Hãy chuyển sang chế độ "Tạo Series / Phim mới" để AI tạo tập 1 trước.',
      });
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
            : `Smart Offline đã lên trọn bộ ${res.shots.length} cảnh sạch!`,
        description:
          res.warning ||
          'Bạn có thể chỉnh sửa trực tiếp nhân vật, tải ảnh chân dung, sửa kịch bản & từng prompt bên dưới.',
      });
      window.setTimeout(() => {
        workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tạo kế hoạch AI',
        description: err instanceof Error ? err.message : 'Lỗi kết nối /api/ai/autopilot/plan.',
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
      pushToast({
        tone: 'success',
        title: 'Đã sao chép Prompt chuẩn cho ChatGPT / Gemini Web!',
        description: 'Dán vào ChatGPT hoặc Gemini Web miễn phí, sau đó copy JSON trả về và dán vào ô bên dưới.',
      });
      window.setTimeout(() => setCopiedExternalPrompt(false), 2000);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo prompt ngoài thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setLoadingExternalPrompt(false);
    }
  };

  const handleParseExternalImport = async (): Promise<void> => {
    if (!externalJsonInput.trim()) {
      pushToast({ tone: 'warning', title: 'Hãy dán JSON trả về từ ChatGPT / Gemini Web' });
      return;
    }
    setParsingExternal(true);
    try {
      const res = await api.autopilotParseImport({
        rawText: externalJsonInput,
        fallbackRequest: buildPlanRequest(),
      });
      resetPendingFiles();
      setPlan(res);
      setShowExternalAi(false);
      pushToast({
        tone: 'success',
        title: `Đã nạp trọn bộ ${res.shots.length} cảnh & ${res.characters.length} nhân vật từ JSON!`,
        description: 'Toàn bộ prompt đã được tự động làm sạch từ khóa code. Mời bạn rà soát & chỉnh sửa bên dưới.',
      });
      window.setTimeout(() => {
        workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không đọc được JSON đã dán',
        description:
          err instanceof Error
            ? err.message
            : 'Hãy đảm bảo bạn copy đầy đủ khối JSON từ ChatGPT / Gemini Web.',
      });
    } finally {
      setParsingExternal(false);
    }
  };

  // Character editing helpers
  const updateCharacter = (tempKey: string, patch: Partial<AutopilotCharacterDraft>): void => {
    setPlan((prev) =>
      prev
        ? {
            ...prev,
            characters: prev.characters.map((c) =>
              c.tempKey === tempKey ? { ...c, ...patch } : c,
            ),
          }
        : prev,
    );
  };

  const handleAddCharacter = (): void => {
    if (!plan) return;
    const tempKey = `char_custom_${Date.now().toString(36)}`;
    const newChar: AutopilotCharacterDraft = {
      tempKey,
      name: `Nhân vật mới ${plan.characters.length + 1}`,
      assetType: 'character',
      roleTag: 'NHÂN VẬT PHỤ',
      promptToken: '',
      imagePrompt: `Photorealistic 35mm cinema reference portrait, ${plan.styleToken}, ${plan.lightingLock}.`,
      wardrobeLock: '',
    };
    setPlan({ ...plan, characters: [...plan.characters, newChar] });
  };

  const handleRemoveCharacter = (tempKey: string): void => {
    if (!plan) return;
    if (pendingPreviews[tempKey]) {
      URL.revokeObjectURL(pendingPreviews[tempKey]!);
    }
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
    if (pendingPreviews[tempKey]) {
      URL.revokeObjectURL(pendingPreviews[tempKey]!);
    }
    const objUrl = URL.createObjectURL(file);
    setPendingFiles((prev) => ({ ...prev, [tempKey]: file }));
    setPendingPreviews((prev) => ({ ...prev, [tempKey]: objUrl }));
    pushToast({
      tone: 'success',
      title: `Đã gắn ảnh "${file.name}"`,
      description: 'Ảnh gốc nguyên vẹn (không cắt lưới) sẽ tự động tải lên Visual Bible khi đẩy sang Google Flow.',
    });
  };

  const handleClearPendingImage = (tempKey: string): void => {
    if (pendingPreviews[tempKey]) {
      URL.revokeObjectURL(pendingPreviews[tempKey]!);
    }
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
        pushToast({
          tone: 'success',
          title: `Đã sinh ảnh cho "${char.name}" (${res.modelUsed ?? 'Nano Banana'})`,
        });
      } else {
        setImgNoticeByKey((prev) => ({
          ...prev,
          [char.tempKey]: res.notice || res.error || 'Chưa có GEMINI_API_KEY để sinh ảnh tự động.',
        }));
        pushToast({
          tone: 'warning',
          title: 'Chưa thể sinh ảnh tự động',
          description:
            res.notice ||
            'Bạn có thể bấm "Tải ảnh nhân vật" từ máy hoặc copy prompt sạch sang công cụ tạo ảnh.',
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Sinh ảnh Nano Banana thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setGeneratingImgKey(null);
    }
  };

  // Shot editing helpers
  const updateShot = (index: number, patch: Partial<AutopilotShotDraft>): void => {
    setPlan((prev) =>
      prev
        ? {
            ...prev,
            shots: prev.shots.map((s, idx) => (idx === index ? { ...s, ...patch } : s)),
          }
        : prev,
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
    const newShot: AutopilotShotDraft = {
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
    };
    setPlan({ ...plan, shots: [...plan.shots, newShot] });
  };

  const handleRemoveShot = (index: number): void => {
    if (!plan || plan.shots.length <= 1) {
      pushToast({ tone: 'warning', title: 'Cần giữ lại ít nhất 1 cảnh quay' });
      return;
    }
    setPlan({
      ...plan,
      shots: plan.shots.filter((_, idx) => idx !== index),
    });
  };

  const handleRewriteShot = async (index: number): Promise<void> => {
    if (!plan) return;
    const shot = plan.shots[index];
    const instruction = (rewriteInputs[index] ?? '').trim();
    if (!shot || !instruction) {
      pushToast({
        tone: 'warning',
        title: 'Hãy nhập góp ý cho cảnh này',
        description: 'VD: "làm cảnh này kịch tính hơn, cận cảnh ánh mắt dưới mưa"',
      });
      return;
    }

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
      pushToast({
        tone: res.warning ? 'warning' : 'success',
        title: `Đã viết lại cảnh ${shot.shotCode} (${res.modeUsed === 'live_gemini' ? res.modelUsed : 'Smart Offline'})`,
        description: res.warning || 'Prompt Google Flow mới đã được kiểm tra sạch 0 lỗi từ khóa code.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Viết lại cảnh thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setRewritingShotIdx(null);
    }
  };

  const handleCleanAllPrompts = (): void => {
    if (!plan) return;
    setPlan({
      ...plan,
      shots: plan.shots.map((s) => ({
        ...s,
        compiledPrompt: sanitizeFlowPrompt(s.compiledPrompt),
      })),
    });
    pushToast({ tone: 'success', title: 'Đã làm sạch toàn bộ Prompt gửi Google Flow' });
  };

  const handleCopyText = async (id: string, text: string, label: string): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    pushToast({ tone: 'success', title: `Đã sao chép ${label}` });
    window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  // Step 3: Commit project + upload all pending character images + navigate to /bridge?runId=...
  const handleCommitAndLaunchFlow = async (): Promise<void> => {
    if (!plan) return;
    if (plan.shots.length === 0) {
      pushToast({ tone: 'warning', title: 'Cần có ít nhất 1 cảnh quay để đẩy sang Google Flow' });
      return;
    }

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
          s.action.trim() ||
          s.title.trim() ||
          'performing an expressive cinematic beat with steady visual continuity';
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

      const commitRes = await api.autopilotCommit({
        mode,
        existingChannelId: mode === 'next_episode' ? selectedSeries?.channelId : undefined,
        existingSeriesId: mode === 'next_episode' ? selectedSeries?.id : undefined,
        existingBibleId: mode === 'next_episode' ? selectedSeries?.bibleId ?? undefined : undefined,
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
        durationSec,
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
        // Fix P0-3 Portrait Upload Race: if local portraits are queued, commit DB first,
        // upload ALL portraits synchronously, then start DAG so Bible Loader sees real portraits immediately!
        launchToFlow: !hasPendingUploads,
        executionMode: 'hybrid_flow_bridge',
      });

      // Upload every pending user-selected character/location portrait BEFORE starting DAG & BEFORE navigating!
      const uploadEntries = Object.entries(pendingFiles).filter(
        ([tempKey]) => Boolean(commitRes.assetIdByTempKey[tempKey]),
      );
      let uploadedCount = 0;
      if (uploadEntries.length > 0) {
        for (let idx = 0; idx < uploadEntries.length; idx += 1) {
          const [tempKey, file] = uploadEntries[idx]!;
          const realAssetId = commitRes.assetIdByTempKey[tempKey];
          if (realAssetId) {
            setCommitProgress(
              `Đang tải ảnh nhân vật gốc (${idx + 1}/${uploadEntries.length}): ${file.name}...`,
            );
            await api.uploadBibleAssetImage(realAssetId, file);
            uploadedCount += 1;
          }
        }
      }

      let finalRunId = commitRes.runId;
      if (hasPendingUploads && !finalRunId) {
        setCommitProgress('Đang khởi chạy DAG Google Flow với toàn bộ ảnh chân dung vừa nạp...');
        const started = await api.startRun({
          workflowId: commitRes.workflowId,
          episodeId: commitRes.episodeId,
          executionMode: 'hybrid_flow_bridge',
        });
        finalRunId = started.run.id;
      }

      setCommitProgress('Đang đồng bộ hàng đợi Google Flow Extension...');
      await Promise.all([refreshChannels(), refreshWorkflows(), refreshBridgeQueue()]);

      pushToast({
        tone: 'success',
        title: `Đã đẩy ${commitRes.shots.length} cảnh sang Google Flow Bridge!`,
        description:
          uploadedCount > 0
            ? `Đã tải ${uploadedCount} ảnh nhân vật gốc lên Visual Bible trước khi chạy DAG. Ảnh hiển thị ngay trong /bridge và Side-Panel.`
            : 'Mở Chrome Side-Panel trên flow.google để nhận Shot 1 ngay lập tức.',
      });

      if (finalRunId) {
        navigateTo('/bridge', { runId: finalRunId });
      } else {
        navigateTo('/bridge');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu & đẩy sang Google Flow thất bại',
        description: err instanceof Error ? err.message : 'Vui lòng kiểm tra kết nối server.',
      });
    } finally {
      setCommitting(false);
      setCommitProgress('');
    }
  };

  // Live metrics for Step 2 & Step 3
  const hookWords = plan ? countWords(plan.hookText) : 0;
  const thumbWords = plan ? countWords(plan.thumbnailText) : 0;
  const allShotLeaks = useMemo(() => {
    if (!plan) return [];
    return plan.shots.flatMap((s) => findPromptJargonLeaks(s.compiledPrompt));
  }, [plan]);
  const totalPhotosReady = useMemo(() => {
    if (!plan) return 0;
    return plan.characters.filter(
      (c) => Boolean(pendingFiles[c.tempKey] || c.tempImageUrl),
    ).length;
  }, [plan, pendingFiles]);

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* 3-Step Visual Progress Banner */}
      <section className="glass-card p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            {
              step: 'Bước 1',
              title: 'Thiết lập cơ bản (15 giây)',
              desc: 'Nhập ý tưởng, chọn tỉ lệ & số cảnh — để AI suy nghĩ trọn bộ',
              done: Boolean(plan),
              active: !plan,
            },
            {
              step: 'Bước 2',
              title: 'Duyệt & Can thiệp chỉnh sửa',
              desc: 'Tải ảnh nhân vật trực tiếp, sửa kịch bản, nhờ AI viết lại từng cảnh',
              done: false,
              active: Boolean(plan),
            },
            {
              step: 'Bước 3',
              title: '1-Click đẩy sang Google Flow',
              desc: 'Tự tạo Kênh, Visual Bible, nạp ảnh & gửi Shot 1 qua Side-Panel',
              done: false,
              active: false,
            },
          ].map((item, idx) => (
            <div
              key={item.step}
              className={`flex items-start gap-3.5 rounded-[10px] border px-4 py-3.5 transition-all ${
                item.active
                  ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 shadow-xs ring-1 ring-[#FF5A1F]/15'
                  : item.done
                    ? 'border-[#A7F3D0] bg-[#ECFDF5]/80'
                    : 'border-[#E2E8F0] bg-white/80'
              }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-sm font-bold ${
                  item.done
                    ? 'bg-[#10B981] text-white'
                    : item.active
                      ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white'
                      : 'border border-[#CBD5E1] bg-white text-[#475569]'
                }`}
              >
                {item.done ? <Check className="h-4 w-4" /> : idx + 1}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[13px] font-bold text-[#C2410C]">{item.step}</span>
                  <span className="truncate font-display text-[15.5px] font-bold text-[#0F172A]">
                    {item.title}
                  </span>
                </div>
                <p className="mt-0.5 text-[13.5px] leading-snug text-[#475569]">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ==================================================================== */}
      {/* STEP 1: BASIC SETUP (15 SECONDS)                                     */}
      {/* ==================================================================== */}
      <section className={plan ? 'glass-card p-6' : 'border-beam p-6'}>
        <div className="relative z-[2] space-y-5">
          {/* Header + Mode Switcher + Live/Offline Engine Indicator */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-[0_4px_12px_rgba(255,90,31,0.3)]">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.4rem]">
                  Bước 1 · Nhập Thông Số Cơ Bản — AI Làm Dùm Từ A→Z
                </h2>
                <p className="mt-0.5 text-[15px] text-[#475569]">
                  Chỉ cần nhập ý tưởng và thông số chính — AI tự dựng bộ nhân vật, kịch bản, lời dẫn tiếng Việt và prompt Google Flow chuẩn sạch.
                </p>
              </div>
            </div>

            {/* Live Gemini vs Smart Offline Status Badge */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-[8px] border px-3.5 py-2 font-mono text-[13.5px] font-bold transition-colors ${
                geminiConfigured
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]'
                  : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:bg-[#FFEDD5]'
              }`}
              title="Cấu hình GEMINI_API_KEY tại Cài đặt"
            >
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  geminiConfigured ? 'pulse-dot-green bg-[#10B981]' : 'bg-[#FF5A1F]'
                }`}
              />
              <span>
                {geminiConfigured
                  ? 'Live AI · gemini-3.8-flash'
                  : 'Smart Offline (Thêm Gemini Key →)'}
              </span>
            </button>
          </div>

          {/* Mode Toggle: New Series vs Next Episode */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-1">
              <button
                type="button"
                onClick={() => setMode('new_series')}
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] px-4 py-2 text-[14.5px] font-bold transition-all ${
                  mode === 'new_series'
                    ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-xs'
                    : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                }`}
              >
                <Sparkles className="h-4 w-4" />
                <span>Tạo Series / Phim mới</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('next_episode')}
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] px-4 py-2 text-[14.5px] font-bold transition-all ${
                  mode === 'next_episode'
                    ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-xs'
                    : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                }`}
              >
                <Layers className="h-4 w-4" />
                <span>AI Viết Tiếp Tập N+1</span>
              </button>
            </div>

            {/* 4 Quick 1-Tap Idea Presets */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold text-[#475569]">Mẫu 1 chạm:</span>
              {IDEA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="chip-filter min-h-[38px]"
                >
                  <span>{preset.title}</span>
                  <span className="font-mono text-[13px] font-bold text-[#C2410C]">
                    {preset.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Next Episode Series Picker & Inherited State[N] Context */}
          {mode === 'next_episode' && (
            <div className="space-y-3 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/85 p-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <label className="mb-1.5 block text-[14.5px] font-bold text-[#0369A1]">
                    Chọn Series cần viết tiếp Tập N+1
                  </label>
                  {allSeries.length === 0 ? (
                    <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2.5 text-[14px] text-[#C2410C]">
                      Chưa có Series nào trong thư viện. Hãy chuyển sang &ldquo;Tạo Series / Phim mới&rdquo; để bắt đầu Tập 1.
                    </div>
                  ) : (
                    <select
                      value={selectedSeries?.id ?? ''}
                      onChange={(e) => setSelectedSeriesId(e.target.value)}
                      className="input-control w-full text-[15px] font-semibold"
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
                  <div className="space-y-3 rounded-[10px] border border-[#BAE6FD] bg-white/95 p-4 text-[14px] lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#0F172A]">
                        Tự động kế thừa State[
                        {nextEpContext?.previousEpisodeNumber ?? latestSeriesEpisode?.episodeNumber ?? 0}] → Tập{' '}
                        {nextEpContext?.nextEpisodeNumber ?? (latestSeriesEpisode?.episodeNumber ?? 0) + 1}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {loadingNextEpCtx && (
                          <span className="chip-info font-mono">Đang nạp ngữ cảnh...</span>
                        )}
                        <span className="chip-info font-mono">
                          {(nextEpContext?.bibleAssets ?? selectedSeriesBible?.assets ?? []).filter(
                            (a) => a.assetType !== 'sliced_tile',
                          ).length}{' '}
                          tài sản Visual Bible
                        </span>
                      </div>
                    </div>

                    {/* Episode N Closing Hero Frame Preview -> Shot 1 Start Frame Handoff */}
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-12">
                      {nextEpContext?.finalFrameUrl ? (
                        <div className="space-y-2 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/70 p-3 sm:col-span-5">
                          <div className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#A7F3D0] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                            <Check className="h-3.5 w-3.5" />
                            <span>Hero Frame Tập {nextEpContext.previousEpisodeNumber}</span>
                          </div>
                          <img
                            src={resolveArtifactUrl(nextEpContext.finalFrameUrl)}
                            alt="Episode N Closing Hero Frame"
                            className="h-32 w-full rounded-[8px] border border-[#A7F3D0] bg-[#0F172A] object-contain"
                          />
                          <div className="text-[13px] font-semibold leading-snug text-[#047857]">
                            Sẽ tự động nối làm Start Frame của Cảnh 1 Tập N+1
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col justify-center rounded-[10px] border border-dashed border-[#BAE6FD] bg-[#F8FAFC] p-3 text-[13.5px] text-[#475569] sm:col-span-5">
                          <div className="font-bold text-[#0369A1]">Closing Hero Frame Tập N</div>
                          <p className="mt-1 leading-snug">
                            Chưa có khung kết thúc từ Tập trước. Khi Tập trước hoàn tất ghép MasterVideo tại /bridge, khung cuối sạch sẽ tự động nối sang đây.
                          </p>
                        </div>
                      )}

                      <div className="space-y-2.5 sm:col-span-7">
                        <p className="text-[#475569]">
                          <strong className="text-[#0F172A]">Cliffhanger tập trước:</strong>{' '}
                          {nextEpContext?.stateOut?.cliffhangerHook ||
                            latestSeriesEpisode?.stateOut?.cliffhangerHook ||
                            latestSeriesEpisode?.stateIn?.cliffhangerHook ||
                            selectedSeries.premise ||
                            '(Chưa có cliffhanger — AI sẽ tiếp nối theo tiền đề series)'}
                        </p>

                        {/* Character & Wardrobe State Snapshot from Episode N */}
                        {nextEpContext && nextEpContext.characterSnapshots.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[13.5px] font-bold text-[#0F172A]">
                              Trạng thái nhân vật &amp; trang phục cuối Tập {nextEpContext.previousEpisodeNumber}:
                            </div>
                            <div className="space-y-1.5">
                              {nextEpContext.characterSnapshots.slice(0, 3).map((cs) => (
                                <div
                                  key={cs.name}
                                  className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] leading-snug"
                                >
                                  <span className="font-bold text-[#C2410C]">{cs.name}</span>
                                  {cs.wardrobe && (
                                    <span className="text-[#0F172A]"> · Trang phục: {cs.wardrobe}</span>
                                  )}
                                  {cs.location && (
                                    <span className="text-[#475569]"> · Vị trí: {cs.location}</span>
                                  )}
                                  {cs.propsHeld.length > 0 && (
                                    <span className="text-[#0369A1]">
                                      {' '}
                                      · Đạo cụ: {cs.propsHeld.join(', ')}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {nextEpContext?.nextEpisodeTuning && (
                          <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13px] text-[#C2410C]">
                            <strong>Post-Mortem Tuning đang áp dụng:</strong>{' '}
                            {nextEpContext.nextEpisodeTuning.hookPacingAdjustment} (Hook ≤{' '}
                            {nextEpContext.nextEpisodeTuning.targetHookWordsMax} từ)
                          </div>
                        )}
                      </div>
                    </div>

                    {selectedSeriesBible && selectedSeriesBible.assets.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E2E8F0] pt-2.5">
                        <span className="font-semibold text-[#475569]">Nhân vật &amp; Bối cảnh giữ lại:</span>
                        {selectedSeriesBible.assets
                          .filter((a) => a.assetType !== 'sliced_tile')
                          .slice(0, 6)
                          .map((a) => (
                            <span
                              key={a.id}
                              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 text-[13px] font-semibold text-[#C2410C]"
                            >
                              {(a.previewUrl || a.filePath) && (
                                <img
                                  src={resolveArtifactUrl(a.previewUrl || a.filePath)}
                                  alt={a.name}
                                  className="h-4 w-4 rounded-full object-cover"
                                />
                              )}
                              <span>{a.name}</span>
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Main Idea Input + Core Controls */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="space-y-4 xl:col-span-7">
              <div>
                <label className="mb-1.5 block text-[15px] font-bold text-[#0F172A]">
                  Ý tưởng / Chủ đề phim hoặc diễn biến tập này
                </label>
                <textarea
                  rows={3}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="VD: Phim tình cảm drama tổng tài lạnh lùng và cô trợ lý kiên cường phát hiện bí mật hợp đồng thừa kế trong đêm mưa..."
                  className="input-control w-full px-4 py-3 text-[15px] leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                    Tông cảm xúc &amp; không khí phim
                  </label>
                  <input
                    type="text"
                    value={mood}
                    onChange={(e) => setMood(e.target.value)}
                    placeholder="VD: kịch tính, lãng mạn, hào hùng, chân thực..."
                    className="input-control w-full text-[15px]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                    Yêu cầu thêm của đạo diễn (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={customNotes}
                    onChange={(e) => setCustomNotes(e.target.value)}
                    placeholder="VD: mở đầu bằng cảnh mưa, kết thúc bất ngờ..."
                    className="input-control w-full text-[15px]"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 xl:col-span-5">
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                    Thể loại quy trình (Case)
                  </label>
                  <select
                    value={caseId}
                    onChange={(e) => setCaseId(e.target.value as CaseId)}
                    className="input-control w-full text-[15px] font-semibold"
                  >
                    {AUTOPILOT_CASE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} — {opt.hint}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                    Khung hình
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['9:16', '16:9'] as AspectRatio[]).map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() => setAspectRatio(ar)}
                        className={`min-h-[42px] cursor-pointer rounded-[8px] border font-mono text-[14.5px] font-bold transition-colors ${
                          aspectRatio === ar
                            ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-xs'
                            : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
                        }`}
                      >
                        {ar === '9:16' ? '9:16 Dọc' : '16:9 Ngang'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                    Thời lượng mục tiêu
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[30, 45, 60].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setDurationSec(sec)}
                        className={`min-h-[42px] cursor-pointer rounded-[8px] border font-mono text-[14px] font-bold tabular-nums transition-colors ${
                          durationSec === sec
                            ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-xs'
                            : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 flex items-center justify-between text-[14.5px] font-semibold text-[#0F172A]">
                    <span>Số cảnh quay</span>
                    <span className="font-mono font-bold text-[#C2410C] tabular-nums">
                      {shotCount} cảnh
                    </span>
                  </label>
                  <input
                    type="range"
                    min={3}
                    max={8}
                    step={1}
                    value={shotCount}
                    onChange={(e) => setShotCount(Number(e.target.value))}
                    className="range-orange mt-2.5 w-full"
                  />
                  <div className="mt-1 flex justify-between font-mono text-[13px] text-[#64748B] tabular-nums">
                    <span>3</span>
                    <span>5</span>
                    <span>8</span>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                    Chế độ âm thanh
                  </label>
                  <select
                    value={audioMode}
                    onChange={(e) => setAudioMode(e.target.value as AudioMode)}
                    className="input-control w-full text-[14.5px]"
                  >
                    <option value="voiceover_first">Voiceover tiếng Việt (Khuyên dùng)</option>
                    <option value="native_dialogue_hero">Thoại ngắn ≤6s (1 nhân vật)</option>
                    <option value="lyria_bpm_grid">Nhạc nhịp BPM (Trailer/MV)</option>
                    <option value="silent_broll_music">B-Roll không thoại + Nhạc nền</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Primary Action Row + Collapsible External AI Bridge */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E2E8F0] pt-4">
            <button
              type="button"
              onClick={() => setShowExternalAi((v) => !v)}
              className="btn-secondary min-h-[44px] px-4 py-2 text-[14.5px]"
            >
              <Wand2 className="h-4 w-4 text-[#EA580C]" />
              <span>Dùng AI bên ngoài miễn phí (ChatGPT / Gemini Web)</span>
              {showExternalAi ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              disabled={planning}
              onClick={() => void handleGeneratePlan()}
              className="btn-primary min-h-[48px] px-6 py-3 text-[15.5px] font-bold"
            >
              {planning ? (
                <RefreshCw className="h-5 w-5 animate-spin" />
              ) : (
                <Sparkles className="h-5 w-5" />
              )}
              <span>
                {planning
                  ? 'AI đang suy nghĩ & lên trọn bộ...'
                  : plan
                    ? 'Tạo lại trọn bộ mới từ ý tưởng trên'
                    : 'AI Suy Nghĩ & Lên Trọn Bộ'}
              </span>
            </button>
          </div>

          {/* Collapsible External AI Bridge (Copy Meta-Prompt -> Paste JSON) */}
          {showExternalAi && (
            <div className="space-y-4 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/85 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-[1.0625rem] font-bold text-[#C2410C]">
                    Cầu Nối AI Miễn Phí (Không cần API Key — Dùng ChatGPT / Gemini Web / Claude)
                  </h3>
                  <p className="mt-0.5 text-[14px] text-[#475569]">
                    Bước A: Bấm Copy Prompt chuẩn rồi dán vào ChatGPT hoặc Gemini Web. Bước B: Dán đoạn JSON nhận được vào khung bên dưới để nạp trọn bộ!
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingExternalPrompt}
                  onClick={() => void handleCopyExternalPrompt()}
                  className="btn-primary min-h-[42px] shrink-0 px-4 py-2 text-[14.5px]"
                >
                  {copiedExternalPrompt ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span>
                    {loadingExternalPrompt
                      ? 'Đang tạo Prompt...'
                      : copiedExternalPrompt
                        ? 'Đã Copy Prompt chuẩn!'
                        : '1-Click Copy Prompt chuẩn'}
                  </span>
                </button>
              </div>

              {externalPromptPreview && (
                <details className="rounded-[10px] border border-[#FED7AA] bg-white/90 p-3">
                  <summary className="cursor-pointer text-[14px] font-bold text-[#C2410C]">
                    Xem nội dung Prompt chuẩn vừa sao chép
                  </summary>
                  <pre className="mt-2.5 max-h-48 overflow-auto whitespace-pre-wrap rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[13px] leading-relaxed text-[#0F172A]">
                    {externalPromptPreview}
                  </pre>
                </details>
              )}

              <div className="space-y-2.5">
                <label className="block text-[14.5px] font-bold text-[#0F172A]">
                  Dán kết quả JSON từ ChatGPT / Gemini Web tại đây:
                </label>
                <textarea
                  rows={4}
                  value={externalJsonInput}
                  onChange={(e) => setExternalJsonInput(e.target.value)}
                  placeholder='Dán nguyên văn khối ```json { "channelName": "...", "characters": [...], "shots": [...] } ``` trả về từ AI...'
                  className="input-control w-full font-mono text-[13.5px] leading-relaxed"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={parsingExternal || !externalJsonInput.trim()}
                    onClick={() => void handleParseExternalImport()}
                    className="btn-primary min-h-[42px] px-5 py-2 text-[14.5px]"
                  >
                    <Wand2 className="h-4 w-4" />
                    <span>{parsingExternal ? 'Đang phân tích JSON...' : 'Nạp trọn bộ từ JSON'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ==================================================================== */}
      {/* STEP 2: FULL HUMAN EDITING WORKBENCH                                 */}
      {/* ==================================================================== */}
      {plan && (
        <div ref={workbenchRef} className="space-y-6">
          {/* Status / Warning Bar */}
          <section className="glass-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-display text-lg font-bold text-[#0F172A]">
                  Bước 2 · Duyệt &amp; Chỉnh Sửa Kịch Bản Theo Ý Muốn
                </span>
                <span
                  className={`rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                    plan.modeUsed === 'live_gemini'
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]'
                  }`}
                >
                  {plan.modeUsed === 'live_gemini'
                    ? `LIVE AI · ${plan.modelUsed}`
                    : `SMART OFFLINE · ${plan.modelUsed}`}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                    allShotLeaks.length === 0
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {allShotLeaks.length === 0 ? (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      <span>0 lỗi từ khóa code</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-4 w-4" />
                      <span>{allShotLeaks.length} từ khóa code cần lọc</span>
                    </>
                  )}
                </span>
              </div>

              {allShotLeaks.length > 0 && (
                <button
                  type="button"
                  onClick={handleCleanAllPrompts}
                  className="btn-secondary min-h-[40px] px-4 py-1.5 text-[14px]"
                >
                  <Sparkles className="h-4 w-4 text-[#EA580C]" />
                  <span>Làm sạch tất cả Prompt ngay</span>
                </button>
              )}
            </div>

            {plan.warning && (
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] px-4 py-3 text-[14.5px] text-[#C2410C]">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#EA580C]" />
                  <span>{plan.warning}</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo('/settings')}
                  className="btn-secondary min-h-[38px] shrink-0 px-3 py-1 text-[13.5px]"
                >
                  <Settings className="h-4 w-4 text-[#EA580C]" />
                  <span>Kiểm tra Gemini API Key</span>
                </button>
              </div>
            )}
          </section>

          {/* 2A. Channel, Series & Visual Style DNA */}
          <section className="glass-card space-y-4 p-6">
            <div className="flex items-center gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Film className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  1. Kênh, Series &amp; Phong Cách Hình Ảnh
                </h3>
                <p className="text-[14px] text-[#475569]">
                  Tất cả cảnh quay sẽ bám theo Style điện ảnh và Ánh sáng bạn chốt tại đây.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                  Tên Kênh
                </label>
                <input
                  type="text"
                  value={plan.channelName}
                  onChange={(e) => setPlan({ ...plan, channelName: e.target.value })}
                  className="input-control w-full text-[15px] font-semibold"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                  Tên Series
                </label>
                <input
                  type="text"
                  value={plan.seriesTitle}
                  onChange={(e) => setPlan({ ...plan, seriesTitle: e.target.value })}
                  className="input-control w-full text-[15px] font-semibold"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                  Tiêu đề Tập {plan.episodeNumber}
                </label>
                <input
                  type="text"
                  value={plan.episodeTitle}
                  onChange={(e) => setPlan({ ...plan, episodeTitle: e.target.value })}
                  className="input-control w-full text-[15px] font-semibold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                  Phong cách điện ảnh (Visual Style)
                </label>
                <input
                  type="text"
                  value={plan.styleToken}
                  onChange={(e) => setPlan({ ...plan, styleToken: e.target.value })}
                  className="input-control w-full font-mono text-[14px]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                  Khóa ánh sáng (Lighting Lock)
                </label>
                <input
                  type="text"
                  value={plan.lightingLock}
                  onChange={(e) => setPlan({ ...plan, lightingLock: e.target.value })}
                  className="input-control w-full font-mono text-[14px]"
                />
              </div>
            </div>
          </section>

          {/* 2B. Characters & Locations WITH DIRECT IMAGE UPLOAD (NO SLICING!) */}
          <section className="glass-card space-y-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0F172A]">
                    2. Bộ Nhân Vật &amp; Bối Cảnh (Tải Ảnh Nhân Vật Trực Tiếp — Không Cắt Lưới)
                  </h3>
                  <p className="text-[14px] text-[#475569]">
                    Tải ảnh chân dung/bối cảnh từ máy để giữ mặt nhất quán khi gửi Google Flow Ingredients ({totalPhotosReady}/{plan.characters.length} đã có ảnh).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAddCharacter}
                className="btn-secondary min-h-[40px] shrink-0 px-4 py-2 text-[14.5px]"
              >
                <Plus className="h-4 w-4 text-[#EA580C]" />
                <span>Thêm nhân vật / bối cảnh</span>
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
                  <article
                    key={char.tempKey}
                    className="flex flex-col space-y-3.5 rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4 shadow-2xs transition-colors hover:border-[#FDBA74]"
                  >
                    {/* Card Top Row: Type + Role + Delete */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <select
                          value={char.assetType}
                          onChange={(e) =>
                            updateCharacter(char.tempKey, {
                              assetType: e.target.value as BibleAssetType,
                            })
                          }
                          className="input-control min-h-[36px] px-2.5 py-1 text-[13.5px] font-bold text-[#C2410C]"
                        >
                          {(['character', 'location', 'prop', 'product_plate'] as BibleAssetType[]).map(
                            (t) => (
                              <option key={t} value={t}>
                                {ASSET_TYPE_VI[t]}
                              </option>
                            ),
                          )}
                        </select>
                        <input
                          type="text"
                          value={char.roleTag}
                          onChange={(e) =>
                            updateCharacter(char.tempKey, { roleTag: e.target.value })
                          }
                          placeholder="Vai trò..."
                          className="input-control min-h-[36px] min-w-0 flex-1 px-2.5 py-1 font-mono text-[13px] font-semibold"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveCharacter(char.tempKey)}
                        title="Xóa thẻ này"
                        className="cursor-pointer rounded-[8px] p-1.5 text-[#475569] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Image Preview & Direct Portrait Upload */}
                    <div className="relative overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                      {previewSrc ? (
                        <div className="relative">
                          <img
                            src={previewSrc}
                            alt={char.name}
                            className="h-44 w-full object-contain bg-[#0F172A]/5"
                          />
                          {pendingFiles[char.tempKey] && (
                            <span className="absolute top-2 left-2 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5]/95 px-2 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                              Ảnh gốc đã chọn
                            </span>
                          )}
                          {char.existingAssetId && !pendingFiles[char.tempKey] && (
                            <span className="absolute top-2 left-2 rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF]/95 px-2 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
                              Từ Visual Bible
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex h-36 flex-col items-center justify-center gap-1.5 px-4 text-center text-[13.5px] text-[#475569]">
                          <ImageIcon className="h-6 w-6 text-[#EA580C]" />
                          <span>Chưa có ảnh tham chiếu — tải ảnh từ máy hoặc sinh bằng AI</span>
                        </div>
                      )}
                    </div>

                    {/* Direct Upload + Nano Banana + Clean Copy Prompt */}
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="btn-primary min-h-[38px] flex-1 cursor-pointer whitespace-nowrap px-3 py-1.5 text-[13.5px]">
                        <Upload className="h-4 w-4 shrink-0" />
                        <span>{previewSrc ? 'Đổi ảnh nhân vật' : 'Tải ảnh nhân vật'}</span>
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
                        title={
                          geminiConfigured
                            ? 'Sinh ảnh tham chiếu trực tiếp bằng Gemini Nano Banana'
                            : 'Cần GEMINI_API_KEY để sinh ảnh tự động'
                        }
                        className="btn-secondary min-h-[38px] shrink-0 whitespace-nowrap px-3 py-1.5 text-[13.5px]"
                      >
                        <Sparkles
                          className={`h-4 w-4 text-[#EA580C] ${isGenerating ? 'animate-spin' : ''}`}
                        />
                        <span>{isGenerating ? 'Đang sinh...' : 'Sinh ảnh Nano Banana'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            `img_${char.tempKey}`,
                            cleanImgPrompt,
                            `prompt tạo ảnh "${char.name}"`,
                          )
                        }
                        title="Sao chép prompt tạo ảnh sạch (không dính giá tiền)"
                        className="btn-ghost min-h-[38px] shrink-0 border border-[#E2E8F0] px-2.5 py-1.5 text-[13px]"
                      >
                        {copiedId === `img_${char.tempKey}` ? (
                          <Check className="h-4 w-4 text-[#047857]" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                        <span>Copy prompt ảnh</span>
                      </button>
                    </div>

                    {imgNotice && (
                      <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13px] leading-snug text-[#C2410C]">
                        {imgNotice}
                      </div>
                    )}

                    {/* Editable Name & Appearance Description */}
                    <div className="space-y-2.5">
                      <div>
                        <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                          Tên nhân vật / bối cảnh
                        </label>
                        <input
                          type="text"
                          value={char.name}
                          onChange={(e) =>
                            updateCharacter(char.tempKey, { name: e.target.value })
                          }
                          className="input-control min-h-[38px] w-full text-[14.5px] font-bold"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                          Mô tả ngoại hình &amp; trang phục (dùng để khóa liên tục)
                        </label>
                        <textarea
                          rows={2}
                          value={char.promptToken}
                          onChange={(e) =>
                            updateCharacter(char.tempKey, { promptToken: e.target.value })
                          }
                          className="input-control w-full font-mono text-[13.5px] leading-relaxed"
                        />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* 2C. Script, Hook 3s (live <=12 words), Thumbnail (<=4 words) & Cliffhanger */}
          <section className="glass-card space-y-5 p-6">
            <div className="flex items-center gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Clapperboard className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  3. Kịch Bản, Hook 3 Giây Đầu &amp; Cliffhanger Nối Tập
                </h3>
                <p className="text-[14px] text-[#475569]">
                  Chỉnh sửa trực tiếp câu mở đầu giữ chân người xem, lời bình và cú chốt cho Tập {plan.episodeNumber + 1}.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="md:col-span-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-[14.5px] font-semibold text-[#0F172A]">
                    Hook 3 giây đầu (Mục tiêu ≤ 12 từ)
                  </label>
                  <span
                    className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold tabular-nums ${
                      hookWords > 0 && hookWords <= 12
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    {hookWords} / 12 từ
                  </span>
                </div>
                <input
                  type="text"
                  value={plan.hookText}
                  onChange={(e) => setPlan({ ...plan, hookText: e.target.value })}
                  className="input-control w-full text-[15px] font-semibold"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-[14.5px] font-semibold text-[#0F172A]">
                    Chữ Thumbnail (≤ 4 từ)
                  </label>
                  <span
                    className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold tabular-nums ${
                      thumbWords > 0 && thumbWords <= 4
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    {thumbWords} / 4 từ
                  </span>
                </div>
                <input
                  type="text"
                  value={plan.thumbnailText}
                  onChange={(e) => setPlan({ ...plan, thumbnailText: e.target.value })}
                  className="input-control w-full font-mono text-[15px] font-bold text-[#C2410C]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                Kịch bản &amp; Lời dẫn đầy đủ Tập {plan.episodeNumber}
              </label>
              <textarea
                rows={5}
                value={plan.scriptText}
                onChange={(e) => setPlan({ ...plan, scriptText: e.target.value })}
                className="input-control w-full px-4 py-3 text-[15px] leading-relaxed"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[14.5px] font-semibold text-[#0F172A]">
                Cliffhanger cuối tập (tự lưu vào State[{plan.episodeNumber}] để nối Tập {plan.episodeNumber + 1})
              </label>
              <input
                type="text"
                value={plan.cliffhangerHook}
                onChange={(e) => setPlan({ ...plan, cliffhangerHook: e.target.value })}
                className="input-control w-full text-[15px]"
              />
            </div>
          </section>

          {/* 2D. Shotlist & Google Flow Prompts (100% Editable + Per-Shot AI Rewrite) */}
          <section className="glass-card space-y-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                  <Camera className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0F172A]">
                    4. Danh Sách Cảnh Quay &amp; Prompt Google Flow ({plan.shots.length} cảnh)
                  </h3>
                  <p className="text-[14px] text-[#475569]">
                    Sửa trực tiếp lời dẫn, prompt tiếng Anh, góc máy, chọn nhân vật xuất hiện — hoặc góp ý để AI viết lại từng cảnh riêng lẻ.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAddShot}
                className="btn-secondary min-h-[40px] shrink-0 px-4 py-2 text-[14.5px]"
              >
                <Plus className="h-4 w-4 text-[#EA580C]" />
                <span>Thêm cảnh quay</span>
              </button>
            </div>

            <div className="space-y-4">
              {plan.shots.map((shot, idx) => {
                const leaks = findPromptJargonLeaks(shot.compiledPrompt);
                const isRewriting = rewritingShotIdx === idx;
                const refCount = shot.referenceTempKeys.length;

                return (
                  <article
                    key={`${shot.shotCode}-${idx}`}
                    className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/92 p-5 shadow-2xs transition-colors hover:border-[#FDBA74]"
                  >
                    {/* Shot Header Controls (Crisp 2-Row Layout — Zero Overlap at 1024px..1920px+) */}
                    <div className="space-y-3 border-b border-[#E2E8F0] pb-4">
                      {/* Row 1: Shot Code + Full-Width Title + Delete Button */}
                      <div className="flex items-center gap-2.5">
                        <span className="shrink-0 rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-1.5 font-mono text-[13.5px] font-bold text-white tabular-nums">
                          {shot.shotCode}
                        </span>
                        <input
                          type="text"
                          value={shot.title}
                          onChange={(e) => updateShot(idx, { title: e.target.value })}
                          placeholder="Tiêu đề cảnh..."
                          className="input-control min-h-[42px] min-w-0 flex-1 text-[15px] font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveShot(idx)}
                          title="Xóa cảnh này"
                          className="inline-flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#E2E8F0] bg-white text-[#475569] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {/* Row 2: Flow Mode + Camera Movement + Duration (Aligned 12-Col Grid) */}
                      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                        <div className="min-w-0 md:col-span-5">
                          <select
                            value={shot.flowMode}
                            onChange={(e) =>
                              updateShot(idx, { flowMode: e.target.value as ShotOperationMode })
                            }
                            aria-label="Chế độ Google Flow"
                            className="input-control min-h-[42px] w-full px-3 py-1.5 text-[14px] font-semibold text-[#C2410C]"
                          >
                            {(
                              [
                                'ingredients_to_video',
                                'text_to_video',
                                'first_last_frame',
                                'extend_video',
                                'flow_camera_controls',
                              ] as ShotOperationMode[]
                            ).map((fm) => (
                              <option key={fm} value={fm}>
                                {FLOW_OP_MODE_LABELS[fm]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="min-w-0 md:col-span-5">
                          <select
                            value={shot.cameraMovement}
                            onChange={(e) =>
                              updateShot(idx, {
                                cameraMovement: e.target.value as CameraMovement,
                              })
                            }
                            aria-label="Chuyển động máy quay"
                            className="input-control min-h-[42px] w-full px-3 py-1.5 text-[14px]"
                          >
                            {(Object.keys(CAMERA_LABELS) as CameraMovement[]).map((cam) => (
                              <option key={cam} value={cam}>
                                {CAMERA_LABELS[cam]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex min-h-[42px] items-center justify-between gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 font-mono text-[14px] md:col-span-2">
                          <input
                            type="number"
                            min={2}
                            max={15}
                            value={shot.durationSec}
                            onChange={(e) =>
                              updateShot(idx, {
                                durationSec: Math.min(15, Math.max(2, Number(e.target.value) || 6)),
                              })
                            }
                            aria-label="Thời lượng cảnh (giây)"
                            className="w-14 min-w-0 flex-1 bg-transparent text-center font-bold text-[#0F172A] outline-none tabular-nums"
                          />
                          <span className="shrink-0 font-semibold text-[#64748B]">giây</span>
                        </div>
                      </div>
                    </div>

                    {/* Closing Hero Frame Auto-Handoff Banner on Shot 1 when continuing Next Episode */}
                    {idx === 0 && mode === 'next_episode' && nextEpContext?.finalFrameUrl && (
                      <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/80 p-3">
                        <img
                          src={resolveArtifactUrl(nextEpContext.finalFrameUrl)}
                          alt="Episode N Closing Hero Frame"
                          className="h-14 w-20 shrink-0 rounded-[7px] border border-[#A7F3D0] bg-[#0F172A] object-contain"
                        />
                        <div className="min-w-0 flex-1 text-[13.5px]">
                          <div className="font-bold text-[#047857]">
                            Start Frame Cảnh 1 đã khóa tự động từ Closing Hero Frame Tập{' '}
                            {nextEpContext.previousEpisodeNumber}
                          </div>
                          <div className="text-[#475569]">
                            Khi đẩy sang /bridge &amp; Side-Panel, khung này tự nối mượt góc quay &amp; bối cảnh sang Tập N+1.
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Narration + Compiled Google Flow Prompt */}
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                      <div className="lg:col-span-5">
                        <label className="mb-1.5 block text-[14px] font-semibold text-[#0F172A]">
                          Lời dẫn tiếng Việt (Voiceover / Phụ đề cảnh này)
                        </label>
                        <textarea
                          rows={4}
                          value={shot.vietnameseNarration}
                          onChange={(e) =>
                            updateShot(idx, { vietnameseNarration: e.target.value })
                          }
                          placeholder="Lời dẫn tiếng Việt đọc đè trên cảnh quay này..."
                          className="input-control w-full px-3.5 py-2.5 text-[14.5px] leading-relaxed"
                        />
                        <div className="mt-1.5 font-mono text-[13px] text-[#64748B]">
                          Góc máy tự nhiên: {cameraMovementToPhrase(shot.cameraMovement)}
                        </div>
                      </div>

                      <div className="space-y-2 lg:col-span-7">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[14px] font-semibold text-[#0F172A]">
                            Prompt tiếng Anh gửi thẳng Google Flow
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            {leaks.length === 0 ? (
                              <span className="chip-success font-mono">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                <span>Sạch · 0 lỗi từ khóa code</span>
                              </span>
                            ) : (
                              <>
                                <span className="chip-error font-mono">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  <span>Dính từ khóa code: {leaks.slice(0, 2).join(', ')}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateShot(idx, {
                                      compiledPrompt: sanitizeFlowPrompt(shot.compiledPrompt),
                                    })
                                  }
                                  className="cursor-pointer rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 text-[13px] font-bold text-[#C2410C] hover:bg-[#FFEDD5]"
                                >
                                  Làm sạch
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(
                                  `shot_${idx}`,
                                  shot.compiledPrompt,
                                  `Prompt cảnh ${shot.shotCode}`,
                                )
                              }
                              className="btn-ghost min-h-[34px] border border-[#E2E8F0] px-2.5 py-1 text-[13px]"
                            >
                              {copiedId === `shot_${idx}` ? (
                                <Check className="h-3.5 w-3.5 text-[#047857]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>Copy</span>
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={4}
                          value={shot.compiledPrompt}
                          onChange={(e) => updateShot(idx, { compiledPrompt: e.target.value })}
                          className="input-control w-full bg-[#F8FAFC] px-3.5 py-2.5 font-mono text-[13.5px] leading-relaxed text-[#0F172A]"
                        />
                      </div>
                    </div>

                    {/* Reference Characters Picker for this Shot */}
                    {plan.characters.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-3">
                        <span className="text-[13.5px] font-semibold text-[#475569]">
                          Ảnh tham chiếu gắn vào cảnh ({refCount}/3 Veo · {refCount}/6 Omni):
                        </span>
                        {plan.characters.map((ch) => {
                          const checked = shot.referenceTempKeys.includes(ch.tempKey);
                          const thumb =
                            pendingPreviews[ch.tempKey] ||
                            (ch.tempImageUrl ? resolveArtifactUrl(ch.tempImageUrl) : '');
                          return (
                            <button
                              key={ch.tempKey}
                              type="button"
                              onClick={() => toggleShotRef(idx, ch.tempKey)}
                              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-[8px] border px-2.5 py-1 text-[13.5px] font-semibold transition-all ${
                                checked
                                  ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C] shadow-2xs'
                                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74]'
                              }`}
                            >
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={ch.name}
                                  className="h-5 w-5 rounded-[4px] object-cover"
                                />
                              ) : (
                                <span
                                  className={`h-2.5 w-2.5 rounded-full ${
                                    checked ? 'bg-[#FF5A1F]' : 'bg-[#CBD5E1]'
                                  }`}
                                />
                              )}
                              <span>{ch.name}</span>
                              {checked && <Check className="h-3.5 w-3.5 text-[#EA580C]" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Natural Language Per-Shot AI Rewrite Box */}
                    <div className="flex flex-wrap items-center gap-2.5 rounded-[10px] border border-[#FED7AA]/85 bg-[#FFF7ED]/65 p-3">
                      <Wand2 className="h-4 w-4 shrink-0 text-[#EA580C]" />
                      <input
                        type="text"
                        value={rewriteInputs[idx] ?? ''}
                        onChange={(e) =>
                          setRewriteInputs((prev) => ({ ...prev, [idx]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleRewriteShot(idx);
                          }
                        }}
                        placeholder="Góp ý để AI viết lại cảnh này (VD: làm kịch tính hơn, thêm cận cảnh ánh mắt dưới mưa, đổi góc quay...)"
                        className="input-control min-h-[40px] min-w-[240px] flex-1 bg-white text-[14.5px]"
                      />
                      <button
                        type="button"
                        disabled={isRewriting || !(rewriteInputs[idx] ?? '').trim()}
                        onClick={() => void handleRewriteShot(idx)}
                        className="btn-secondary min-h-[40px] shrink-0 whitespace-nowrap px-4 py-1.5 text-[14px]"
                      >
                        {isRewriting ? (
                          <RefreshCw className="h-4 w-4 animate-spin text-[#EA580C]" />
                        ) : (
                          <Sparkles className="h-4 w-4 text-[#EA580C]" />
                        )}
                        <span>{isRewriting ? 'Đang viết lại...' : 'AI viết lại cảnh'}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={handleAddShot}
                className="btn-secondary min-h-[42px] px-5 py-2 text-[14.5px]"
              >
                <Plus className="h-4 w-4 text-[#EA580C]" />
                <span>Thêm cảnh quay mới</span>
              </button>
            </div>
          </section>

          {/* ================================================================ */}
          {/* STEP 3: 1-CLICK COMMIT & PUSH STRAIGHT TO GOOGLE FLOW EXTENSION  */}
          {/* ================================================================ */}
          <section className="border-beam p-6">
            <div className="relative z-[2] flex flex-wrap items-center justify-between gap-5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                    BƯỚC 3 · SẴN SÀNG SẢN XUẤT
                  </span>
                  <span className="font-mono text-[13.5px] font-bold text-[#047857] tabular-nums">
                    {plan.shots.length} cảnh · {plan.characters.length} tài sản ({totalPhotosReady} ảnh) · {plan.caseId} ({plan.aspectRatio})
                  </span>
                </div>
                <h3 className="font-display text-xl font-bold text-[#0F172A]">
                  Lưu Trọn Bộ &amp; Đẩy Thẳng Sang Google Flow Extension
                </h3>
                <p className="text-[14.5px] text-[#475569]">
                  Tự động tạo Kênh, Visual Bible, tải toàn bộ ảnh nhân vật bạn vừa chọn, chốt {plan.shots.length} cảnh thật vào SQLite và mở ngay hàng đợi Google Flow Bridge.
                </p>
                {commitProgress && (
                  <div className="flex items-center gap-2 pt-1 font-mono text-[13.5px] font-bold text-[#C2410C]">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    <span>{commitProgress}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="https://flow.google/"
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary min-h-[48px] shrink-0 whitespace-nowrap px-4 py-2.5 text-[15px]"
                >
                  <span>Mở flow.google</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  disabled={committing}
                  onClick={() => void handleCommitAndLaunchFlow()}
                  className="btn-primary min-h-[48px] shrink-0 whitespace-nowrap px-6 py-3 text-[15.5px] font-bold"
                >
                  {committing ? (
                    <RefreshCw className="h-5 w-5 animate-spin" />
                  ) : (
                    <Rocket className="h-5 w-5" />
                  )}
                  <span>
                    {committing
                      ? 'Đang lưu & đẩy Google Flow...'
                      : 'Lưu & Đẩy Thẳng Sang Google Flow Extension'}
                  </span>
                  {!committing && <ArrowRight className="h-5 w-5" />}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
