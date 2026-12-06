import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  ExternalLink,
  FileJson,
  Lock,
  Play,
  Puzzle,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  NODE_CATALOG,
  type AspectRatio,
  type AudioMode,
  type CameraMovement,
  type CaseId,
  type EnginePreference,
  type FlowOperationMode,
  type FlowQualityTier,
  type NodeExecution,
  type PromptValidateRepairResponse,
  type ReferenceShotDnaResponse,
  type Resolution,
  type ShotOperationMode,
  type VideoModelId,
  type WorkflowNode,
  type WorkflowRun,
} from '@shared/index';
import { api, resolveArtifactUrl } from '@/lib/api';
import { FLOW_MODE_LABELS } from '@/lib/flow-modes';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';
import { WARM_GROUP_ACCENT } from './CustomVideoNode';

interface NodeInspectorProps {
  workflowCaseId: CaseId;
  node: WorkflowNode | null;
  execution?: NodeExecution;
  activeRun: WorkflowRun | null;
  onUpdateNode: (updated: WorkflowNode) => void;
  onDeleteNode: (nodeId: string) => void;
  onRetryFromNode: (nodeId: string) => Promise<void>;
  onApproveGate: (nodeId: string, notes: string) => Promise<void>;
  onClose: () => void;
}

type InspectorTab = 'config' | 'validator' | 'io';

export function NodeInspector({
  workflowCaseId,
  node,
  execution,
  activeRun,
  onUpdateNode,
  onDeleteNode,
  onRetryFromNode,
  onApproveGate,
  onClose,
}: NodeInspectorProps): React.ReactElement | null {
  const health = useStudioStore((s) => s.health);
  const settings = useStudioStore((s) => s.settings);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [tab, setTab] = useState<InspectorTab>('config');
  const [retrying, setRetrying] = useState(false);
  const [approving, setApproving] = useState(false);
  const [gateNotes, setGateNotes] = useState('');

  // Pre-Flight Validator + Safety Auto-Repair Diff state
  const [valModel, setValModel] = useState<VideoModelId>('gemini-omni-1.2-flash');
  const [valOpMode, setValOpMode] = useState<ShotOperationMode>('ingredients_to_video');
  const [valAspect, setValAspect] = useState<AspectRatio>('9:16');
  const [valRes, setValRes] = useState<Resolution>('720p');
  const [valDuration, setValDuration] = useState(6);
  const [valAudio, setValAudio] = useState<AudioMode>('voiceover_first');
  const [valCamera, setValCamera] = useState<CameraMovement>('dolly_in');
  const [valRefCount, setValRefCount] = useState(2);
  const [valHasLastFrame, setValHasLastFrame] = useState(false);
  const [valExtendSteps, setValExtendSteps] = useState(0);
  const [valProductLocked, setValProductLocked] = useState(workflowCaseId === 'C3');
  const [valSubject, setValSubject] = useState('');
  const [valAction, setValAction] = useState('');
  const [valEnvironment, setValEnvironment] = useState('');
  const [valRawOverride, setValRawOverride] = useState('');
  const [valResult, setValResult] = useState<PromptValidateRepairResponse | null>(null);
  const [validating, setValidating] = useState(false);
  const [appliedPromptSaved, setAppliedPromptSaved] = useState(false);

  // Module #14 Reference Video Analyzer Honesty state
  const [refSourceType, setRefSourceType] = useState<'local_mp4' | 'youtube_url'>('local_mp4');
  const [refYoutubeUrl, setRefYoutubeUrl] = useState('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const [refThreshold, setRefThreshold] = useState(0.35);
  const [refResult, setRefResult] = useState<ReferenceShotDnaResponse | null>(null);
  const [extractingRef, setExtractingRef] = useState(false);
  const [appliedRefDnaSaved, setAppliedRefDnaSaved] = useState(false);

  const geminiConfigured = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );

  useEffect(() => {
    if (!node) return;
    setAppliedPromptSaved(false);
    setAppliedRefDnaSaved(false);
    setValProductLocked(workflowCaseId === 'C3' || Boolean(node.config.packagingLocked));
    if (typeof node.config.modelId === 'string') {
      setValModel(node.config.modelId as VideoModelId);
    }
    if (typeof node.config.operationMode === 'string') {
      setValOpMode(node.config.operationMode as ShotOperationMode);
    }
    if (typeof node.config.aspectRatio === 'string') {
      setValAspect(node.config.aspectRatio as AspectRatio);
    }
    if (typeof node.config.resolution === 'string') {
      setValRes(node.config.resolution as Resolution);
    }
    if (typeof node.config.durationSec === 'number') {
      setValDuration(node.config.durationSec);
    }
    if (typeof node.config.audioMode === 'string') {
      setValAudio(node.config.audioMode as AudioMode);
    }
    if (typeof node.config.cameraMovement === 'string') {
      setValCamera(node.config.cameraMovement as CameraMovement);
    }
    if (typeof node.config.compiledPromptOverride === 'string') {
      setValRawOverride(node.config.compiledPromptOverride);
    }
    if (typeof node.config.sceneThreshold === 'number') {
      setRefThreshold(node.config.sceneThreshold);
    }
    if (node.config.mode === 'youtube_url_live_only') {
      setRefSourceType('youtube_url');
    } else if (node.config.mode === 'local_mp4_ffmpeg') {
      setRefSourceType('local_mp4');
    }
  }, [node, workflowCaseId]);

  if (!node) return null;

  const catalog = NODE_CATALOG[node.type];
  const accent = WARM_GROUP_ACCENT[catalog.group] ?? WARM_GROUP_ACCENT.trigger;
  const isRefNode = node.type === 'reference_video_analyzer';

  const patchConfig = (patch: Record<string, unknown>): void => {
    onUpdateNode({
      ...node,
      config: { ...node.config, ...patch },
    });
  };

  const handleValidateRepair = async (): Promise<void> => {
    setValidating(true);
    try {
      const res = await api.validateAndRepairPrompt({
        caseId: workflowCaseId,
        modelId: valModel,
        operationMode: valOpMode,
        aspectRatio: valAspect,
        resolution: valRes,
        durationSec: valDuration,
        audioMode: valAudio,
        cameraMovement: valCamera,
        referenceAssetCount: valRefCount,
        hasLastFrame: valHasLastFrame,
        extendStepCount: valExtendSteps,
        sourceAspectRatio: valOpMode === 'extend_video' ? valAspect : undefined,
        productPlateLocked: valProductLocked,
        subject: valSubject.trim() || 'Lead character from Visual Bible',
        action: valAction.trim() || 'turning toward the camera with expressive emotion',
        environment: valEnvironment.trim() || 'cinematic architectural setting matching Visual Bible',
        lighting: 'Balanced dramatic key light with soft natural shadows',
        styleToken: '35mm cinematic realism, crisp shallow depth of field',
        rawPromptOverride: valRawOverride.trim() || undefined,
        autoRepairSafety: true,
      });
      setValResult(res);
      setAppliedPromptSaved(false);
      pushToast({
        tone: res.valid ? 'success' : 'warning',
        title: res.valid
          ? `Pre-Flight hợp lệ (${res.safetyDiffs.length} sửa an toàn)`
          : `Phát hiện ${res.issues.filter((i) => i.severity === 'error').length} lỗi chặn cứng`,
        description: res.valid
          ? 'Đã biên dịch Prompt DNA & Diff trước/sau.'
          : 'Xem chi tiết lỗi Veo/FTC/Zero-Redescription ở bên dưới.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lỗi gọi Pre-Flight Validator',
        description: err instanceof Error ? err.message : 'Không thể kết nối API.',
      });
    } finally {
      setValidating(false);
    }
  };

  const handleExtractRefLocalDemo = async (): Promise<void> => {
    setExtractingRef(true);
    try {
      const res = await api.extractReferenceDna({
        sourceType: 'local_mp4',
        sceneThreshold: refThreshold,
        generateDemoClipIfMissing: true,
      });
      setRefResult(res);
      setAppliedRefDnaSaved(false);
      pushToast({
        tone: 'success',
        title: 'Đã phân tích MP4 bằng FFmpeg local thật',
        description: `Phát hiện ${res.sceneCutTimestampsSec.length} mốc chuyển cảnh · ASL ${res.averageShotLengthSec ?? 'N/A'}s`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Phân tích MP4 thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra FFmpeg local.',
      });
    } finally {
      setExtractingRef(false);
    }
  };

  const handleUploadRefMp4 = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setExtractingRef(true);
    try {
      const res = await api.uploadReferenceVideoForDna(file, refThreshold);
      setRefResult(res);
      setAppliedRefDnaSaved(false);
      pushToast({
        tone: 'success',
        title: `Đã trích Shot-DNA từ ${file.name}`,
        description: `Thời lượng ${res.durationSec ?? 0}s · ${res.sceneCutTimestampsSec.length} mốc cắt cảnh.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Upload MP4 tham chiếu thất bại',
        description: err instanceof Error ? err.message : 'Lỗi đọc file video.',
      });
    } finally {
      setExtractingRef(false);
      e.target.value = '';
    }
  };

  const handleExtractRefYoutube = async (): Promise<void> => {
    setExtractingRef(true);
    try {
      const res = await api.extractReferenceDna({
        sourceType: 'youtube_url',
        youtubeUrl: refYoutubeUrl,
        sceneThreshold: refThreshold,
        generateDemoClipIfMissing: false,
      });
      setRefResult(res);
      setAppliedRefDnaSaved(false);
      pushToast({
        tone: res.liveOnlyRequired ? 'warning' : 'success',
        title: res.liveOnlyRequired
          ? 'YouTube URL yêu cầu chế độ Live-Only'
          : 'Đã phân tích YouTube bằng Gemini Live',
        description: res.notice,
      });
    } catch (err) {
      pushToast({
        tone: 'warning',
        title: 'YouTube URL bị khóa ở Dry-Run',
        description: err instanceof Error ? err.message : 'Cần cấu hình GEMINI_API_KEY tại /settings.',
      });
    } finally {
      setExtractingRef(false);
    }
  };

  return (
    <aside className="flex w-[460px] shrink-0 flex-col border-l border-[#E2E8F0] bg-white/85 shadow-[-6px_0_24px_rgba(15,23,42,0.06)] backdrop-blur-xl">
      {/* Drawer Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] bg-white/90 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="h-3 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: accent.stroke }}
            />
            <span className="font-mono text-[13px] font-semibold text-[#64748B]">
              #{catalog.number} · {catalog.type}
            </span>
          </div>
          <h3 className="font-display mt-1 truncate text-[1.0625rem] font-bold text-[#0F172A]">
            {node.label}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng thanh kiểm tra Node"
          className="cursor-pointer rounded-[8px] border border-[#E2E8F0] bg-white p-1.5 text-[#475569] transition-colors hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 3 Segmented Tabs (DSS style) */}
      <div className="border-b border-[#E2E8F0] bg-[#F8FAFC]/85 p-2.5">
        <div className="grid grid-cols-3 gap-1.5 rounded-[10px] bg-[#E2E8F0]/65 p-1 text-sm font-semibold">
          {(
            [
              { id: 'config', label: 'Cấu hình' },
              { id: 'validator', label: 'Prompt & Diff' },
              { id: 'io', label: 'Live I/O & Log' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`cursor-pointer rounded-[8px] py-2 transition-all ${
                tab === t.id
                  ? 'bg-white font-bold text-[#C2410C] shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-[#FED7AA]/70'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-5 text-[14.5px]">
        {tab === 'config' && (
          <>
            <p className="rounded-[10px] border border-[#E2E8F0] bg-white/95 p-3.5 text-[14.5px] leading-relaxed text-[#475569]">
              {catalog.description}
            </p>

            {/* Label & Mode */}
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                  Tên hiển thị Node
                </label>
                <input
                  type="text"
                  value={node.label}
                  onChange={(e) => onUpdateNode({ ...node, label: e.target.value })}
                  className="input-control w-full"
                />
              </div>

              {node.type !== 'flow_bridge_handoff' && (
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                    Chế độ thực thi (Mode)
                  </label>
                  <select
                    value={String(node.config.mode ?? catalog.supportedModes[0] ?? '')}
                    onChange={(e) => patchConfig({ mode: e.target.value })}
                    className="input-control w-full font-mono text-sm font-semibold text-[#C2410C]"
                  >
                    {catalog.supportedModes.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Google Flow Operation Node (#8) Typed Controls */}
              {node.type === 'flow_bridge_handoff' && (
                <div className="space-y-4 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/75 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-bold text-[#C2410C]">
                      <Puzzle className="h-4 w-4 text-[#EA580C]" />
                      Cấu hình Google Flow Operation Node
                    </span>
                    <span className="rounded-[5px] border border-[#FED7AA] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                      FLOW-FIRST
                    </span>
                  </div>

                  {/* Engine Preference Toggle */}
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Chế độ thực thi (Engine)
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      {(
                        [
                          {
                            id: 'google_flow_extension' as EnginePreference,
                            label: 'Google Flow (Mặc định)',
                            hint: 'Chrome Side-Panel 1-Click Fill + Armed Auto-Catch · Dùng Flow Credits',
                          },
                          {
                            id: 'official_api_fallback' as EnginePreference,
                            label: 'Official API Fallback (Sạch Watermark VN)',
                            hint: 'Ủy quyền gọi thẳng Vertex Veo / Gemini Omni khi xuất thương mại VN',
                          },
                        ] as const
                      ).map((opt) => {
                        const active =
                          ((node.config.enginePreference as EnginePreference) ??
                            'google_flow_extension') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => patchConfig({ enginePreference: opt.id })}
                            className={`cursor-pointer rounded-[9px] border px-3.5 py-2.5 text-left transition-all ${
                              active
                                ? opt.id === 'official_api_fallback'
                                  ? 'border-[#0EA5E9] bg-[#F0F9FF] text-[#0369A1] shadow-xs'
                                  : 'border-[#FF5A1F] bg-white text-[#C2410C] shadow-xs ring-1 ring-[#FF5A1F]/20'
                                : 'border-[#E2E8F0] bg-white/80 text-[#0F172A] hover:border-[#FDBA74]'
                            }`}
                          >
                            <div className="text-sm font-bold">{opt.label}</div>
                            <div className="mt-0.5 text-[13px] text-[#475569]">{opt.hint}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Flow Mode Selector */}
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Thao tác Google Flow (Flow Mode)
                    </label>
                    <select
                      value={String(
                        node.config.flowMode ?? node.config.mode ?? 'flow_ingredients',
                      )}
                      onChange={(e) => {
                        const nextMode = e.target.value as FlowOperationMode;
                        patchConfig({ flowMode: nextMode, mode: nextMode });
                      }}
                      className="input-control w-full text-sm font-semibold text-[#C2410C]"
                    >
                      {(
                        [
                          'flow_t2v',
                          'flow_ingredients',
                          'flow_frames_matchcut',
                          'flow_extend_jumpto',
                          'flow_insert_remove',
                          'flow_scenebuilder',
                          'flow_pack_wait_inbox',
                          'proxy_draft_handoff',
                        ] as FlowOperationMode[]
                      ).map((fm) => (
                        <option key={fm} value={fm}>
                          {FLOW_MODE_LABELS[fm] ?? fm} ({fm})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Flow Quality Tier & Credits */}
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Mức chất lượng &amp; Flow Credits
                    </label>
                    <select
                      value={String(node.config.flowQualityTier ?? 'veo_3_1_lite_720p')}
                      onChange={(e) => {
                        const tier = e.target.value as FlowQualityTier;
                        const resMap: Record<FlowQualityTier, Resolution> = {
                          veo_3_1_lite_720p: '720p',
                          omni_1_2_360p_proxy: '360p',
                          omni_1_2_720p: '720p',
                          flow_upscale_1080p: '1080p',
                          flow_upscale_4k: '4k',
                        };
                        patchConfig({ flowQualityTier: tier, resolution: resMap[tier] });
                      }}
                      className="input-control w-full font-mono text-[13.5px] font-semibold text-[#0F172A]"
                    >
                      <option value="veo_3_1_lite_720p">
                        Veo 3.1 Lite 720p (5–10 cr/clip)
                      </option>
                      <option value="omni_1_2_360p_proxy">
                        Omni 1.2 Proxy 360p (1 cr/s · Nháp nhanh)
                      </option>
                      <option value="omni_1_2_720p">
                        Omni 1.2 Standard 720p (3 cr/s · 6 ảnh ref)
                      </option>
                      <option value="flow_upscale_1080p">
                        Flow Upscale 1080p Full HD
                      </option>
                      <option value="flow_upscale_4k">
                        Flow Upscale 4K UHD
                      </option>
                    </select>
                  </div>

                  {/* Optional API Fallback Model Overrides */}
                  {node.config.enginePreference === 'official_api_fallback' && (
                    <div className="grid grid-cols-2 gap-3 rounded-[9px] border border-[#BAE6FD] bg-[#F0F9FF]/85 p-3">
                      <div>
                        <label className="mb-1 block text-[13.5px] font-semibold text-[#0369A1]">
                          Model API Fallback
                        </label>
                        <select
                          value={String(node.config.modelId ?? 'gemini-omni-1.2-flash')}
                          onChange={(e) => patchConfig({ modelId: e.target.value })}
                          className="input-control w-full font-mono text-[13px]"
                        >
                          <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                          <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                          <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                          <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[13.5px] font-semibold text-[#0369A1]">
                          Độ phân giải API
                        </label>
                        <select
                          value={String(node.config.resolution ?? '720p')}
                          onChange={(e) => patchConfig({ resolution: e.target.value })}
                          className="input-control w-full font-mono text-[13px]"
                        >
                          <option value="360p">360p</option>
                          <option value="720p">720p</option>
                          <option value="1080p">1080p</option>
                          <option value="4k">4K</option>
                        </select>
                      </div>
                    </div>
                  )}

                  <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px] font-medium text-[#0F172A]">
                    <input
                      type="checkbox"
                      checked={Boolean(node.config.pauseInDryRun ?? true)}
                      onChange={(e) => patchConfig({ pauseInDryRun: e.target.checked })}
                      className="h-4 w-4 rounded-[4px] accent-[#FF5A1F]"
                    />
                    <span>Tạm dừng chờ Google Flow / Bridge ở chế độ Dry-Run</span>
                  </label>
                </div>
              )}

              {/* Video Generator specific typed fields */}
              {node.type === 'api_video_generator' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Model Video
                    </label>
                    <select
                      value={String(node.config.modelId ?? 'gemini-omni-1.2-flash')}
                      onChange={(e) => patchConfig({ modelId: e.target.value })}
                      className="input-control w-full font-mono text-[13.5px]"
                    >
                      <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                      <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                      <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                      <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Độ phân giải
                    </label>
                    <select
                      value={String(node.config.resolution ?? '720p')}
                      onChange={(e) => patchConfig({ resolution: e.target.value })}
                      className="input-control w-full font-mono text-[13.5px]"
                    >
                      <option value="360p">360p (Proxy $0.023/s)</option>
                      <option value="720p">720p</option>
                      <option value="1080p">1080p Full HD</option>
                      <option value="4k">4K UHD</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Audio Engine BPM fields */}
              {node.type === 'audio_tts_bgm_engine' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      BPM (Lyria 3.5)
                    </label>
                    <input
                      type="number"
                      min={60}
                      max={180}
                      value={Number(node.config.bpm ?? 120)}
                      onChange={(e) => patchConfig({ bpm: Number(e.target.value) })}
                      className="input-control w-full font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Phách / Bar
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={Number(node.config.beatsPerBar ?? 4)}
                      onChange={(e) => patchConfig({ beatsPerBar: Number(e.target.value) })}
                      className="input-control w-full font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Module #14 Honesty Panel */}
              {isRefNode && (
                <div className="space-y-3 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF]/75 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-bold text-[#0369A1]">
                      <Radar className="h-4 w-4 text-[#0EA5E9]" />
                      Module #14 · Trung thực Dry-Run vs Live
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRefSourceType('local_mp4');
                        patchConfig({ mode: 'local_mp4_ffmpeg' });
                      }}
                      className={`cursor-pointer rounded-[8px] border px-3 py-2 text-[13.5px] font-semibold transition-colors ${
                        refSourceType === 'local_mp4'
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      MP4 Local (FFmpeg thật)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRefSourceType('youtube_url');
                        patchConfig({ mode: 'youtube_url_live_only' });
                      }}
                      className={`cursor-pointer rounded-[8px] border px-3 py-2 text-[13.5px] font-semibold transition-colors ${
                        refSourceType === 'youtube_url'
                          ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      YouTube URL (Live-Only)
                    </button>
                  </div>

                  {refSourceType === 'local_mp4' ? (
                    <div className="space-y-3">
                      <p className="text-[13.5px] leading-relaxed text-[#475569]">
                        Chạy thật{' '}
                        <code className="font-mono font-semibold text-[#047857]">ffprobe</code> +{' '}
                        <code className="font-mono font-semibold text-[#047857]">
                          ffmpeg select=&apos;gt(scene,{refThreshold})&apos;
                        </code>{' '}
                        để đo nhịp cắt cảnh (ASL) ngay trên máy mà không cần API key.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="btn-secondary min-h-[38px] cursor-pointer px-3 py-1.5 text-[13.5px] font-semibold">
                          <Upload className="h-4 w-4" />
                          <span>Tải MP4 local</span>
                          <input
                            type="file"
                            accept="video/mp4,video/*"
                            className="hidden"
                            onChange={(e) => void handleUploadRefMp4(e)}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={extractingRef}
                          onClick={() => void handleExtractRefLocalDemo()}
                          className="btn-primary min-h-[38px] px-3.5 py-1.5 text-[13.5px] font-semibold"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>
                            {extractingRef ? 'Đang chạy FFmpeg...' : 'Test FFmpeg Scene-Cut'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13.5px] text-[#C2410C]">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <Lock className="h-4 w-4 text-[#EA580C]" />
                          Live-Only (cần GEMINI_API_KEY)
                        </span>
                        <span className="font-mono text-[13px] font-bold">
                          {geminiConfigured ? 'KEY READY' : 'LOCKED'}
                        </span>
                      </div>
                      <input
                        type="url"
                        value={refYoutubeUrl}
                        onChange={(e) => setRefYoutubeUrl(e.target.value)}
                        placeholder="https://www.youtube.com/watch?v=..."
                        className="input-control w-full font-mono text-[13.5px]"
                      />
                      <button
                        type="button"
                        disabled={extractingRef}
                        onClick={() => void handleExtractRefYoutube()}
                        className={`w-full cursor-pointer rounded-[8px] px-3.5 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
                          geminiConfigured
                            ? 'btn-primary'
                            : 'border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:bg-[#FFEDD5]'
                        }`}
                      >
                        {geminiConfigured
                          ? 'Phân tích YouTube URL (Gemini Live)'
                          : 'Kiểm chứng chặn Live-Only (không mock giả)'}
                      </button>
                    </div>
                  )}

                  {refResult && (
                    <div className="space-y-2.5 rounded-[8px] border border-[#E2E8F0] bg-white p-3 text-[13.5px]">
                      <div className="flex items-center justify-between font-mono text-[13px] font-semibold">
                        <span className="text-[#0369A1]">{refResult.mode}</span>
                        {refResult.averageShotLengthSec !== null && (
                          <span className="text-[#047857] tabular-nums">
                            ASL {refResult.averageShotLengthSec.toFixed(2)}s
                          </span>
                        )}
                      </div>
                      <p className="text-[#0F172A]">{refResult.notice}</p>
                      {refResult.sceneCutTimestampsSec.length > 0 && (
                        <div className="font-mono text-[13px] text-[#475569] tabular-nums">
                          Mốc cắt (s): {refResult.sceneCutTimestampsSec.join(', ')}
                        </div>
                      )}
                      {refResult.mode !== 'live_only_blocked' && (
                        <button
                          type="button"
                          onClick={() => {
                            patchConfig({
                              sceneThreshold: refThreshold,
                              extractedShotDna: {
                                mode: refResult.mode,
                                sourceType: refResult.sourceType,
                                durationSec: refResult.durationSec,
                                averageShotLengthSec: refResult.averageShotLengthSec,
                                sceneCutTimestampsSec: refResult.sceneCutTimestampsSec,
                                pacingProfile: refResult.pacingProfile,
                                recommendedCaseId: refResult.recommendedCaseId,
                                shotBlueprints: refResult.shotBlueprints,
                                appliedAt: new Date().toISOString(),
                              },
                            });
                            setAppliedRefDnaSaved(true);
                            pushToast({
                              tone: 'success',
                              title: 'Đã áp dụng Reference Shot-DNA vào cấu hình Node!',
                              description:
                                'Bấm "Lưu Workflow" trên thanh công cụ để ghi bền vững vào SQLite.',
                            });
                          }}
                          className="btn-primary min-h-[38px] w-full text-[13.5px]"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          <span>
                            {appliedRefDnaSaved
                              ? 'Đã lưu Shot-DNA vào Node!'
                              : 'Áp dụng vào Node / Lưu cấu hình'}
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {Boolean(node.config.extractedShotDna) && !refResult && (
                    <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-[13px] text-[#047857]">
                      <div className="font-bold">
                        ✓ Node đã lưu cấu hình Reference Shot-DNA (ASL:{' '}
                        {String(
                          (node.config.extractedShotDna as Record<string, unknown>)
                            .averageShotLengthSec ?? 'N/A',
                        )}
                        s ·{' '}
                        {Array.isArray(
                          (node.config.extractedShotDna as Record<string, unknown>)
                            .sceneCutTimestampsSec,
                        )
                          ? (
                              (node.config.extractedShotDna as Record<string, unknown>)
                                .sceneCutTimestampsSec as unknown[]
                            ).length
                          : 0}{' '}
                        mốc cắt)
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Retry Policy (Internal <= 3, strictly acyclic DAG) */}
              <div className="space-y-3 rounded-[10px] border border-[#E2E8F0] bg-white/95 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#0F172A]">
                    Internal Retry Policy (không nối vòng DAG)
                  </span>
                  <span className="font-mono text-[13px] font-semibold text-[#64748B]">
                    max ≤ 3
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-[13.5px] font-semibold text-[#475569]">
                      Số lần thử lại
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={3}
                      value={node.retryPolicy?.maxRetries ?? 2}
                      onChange={(e) =>
                        onUpdateNode({
                          ...node,
                          retryPolicy: {
                            maxRetries: Math.min(3, Math.max(0, Number(e.target.value))),
                            budgetCapUsd: node.retryPolicy?.budgetCapUsd ?? 10,
                            backoffMs: node.retryPolicy?.backoffMs ?? 500,
                          },
                        })
                      }
                      className="input-control w-full font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13.5px] font-semibold text-[#475569]">
                      Trần ngân sách ($)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={node.retryPolicy?.budgetCapUsd ?? 10}
                      onChange={(e) =>
                        onUpdateNode({
                          ...node,
                          retryPolicy: {
                            maxRetries: node.retryPolicy?.maxRetries ?? 2,
                            budgetCapUsd: Math.max(1, Number(e.target.value)),
                            backoffMs: node.retryPolicy?.backoffMs ?? 500,
                          },
                        })
                      }
                      className="input-control w-full font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Shortcut to Pre-Flight Validator */}
              {(node.type === 'shot_prompt_director' ||
                node.type === 'api_video_generator' ||
                node.type === 'flow_bridge_handoff') && (
                <button
                  type="button"
                  onClick={() => setTab('validator')}
                  className="btn-secondary flex w-full items-center justify-center gap-2 text-sm font-semibold"
                >
                  <Wand2 className="h-4 w-4 text-[#EA580C]" />
                  <span>Mở Pre-Flight Validator &amp; Safety Auto-Repair Diff</span>
                </button>
              )}

              {/* n8n Mapping & Delete */}
              <div className="flex items-center justify-between gap-2 border-t border-[#E2E8F0] pt-4">
                <span className="truncate font-mono text-[13px] text-[#64748B]">
                  n8n: {catalog.n8nNodeTypeHint}
                </span>
                <button
                  type="button"
                  onClick={() => onDeleteNode(node.id)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-[13.5px] font-semibold text-[#DC2626] transition-colors hover:bg-[#FEE2E2]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Xóa node</span>
                </button>
              </div>
            </div>
          </>
        )}

        {tab === 'validator' && (
          <div className="space-y-3.5">
            <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] p-3.5 text-[13.5px] leading-relaxed text-[#0369A1]">
              Kiểm chặn tiền bay lỗi HTTP 400 Veo (
              <code className="font-mono font-semibold">ref+lastFrame</code>,{' '}
              <code className="font-mono font-semibold">lite+extend/4K</code>), luật C3{' '}
              <em>Zero-Redescription</em> &amp; cấm xoay 360°, đồng thời tự sửa từ nhạy cảm kèm
              Diff trước/sau.
            </div>

            {/* Quick Violation Test Presets */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setValModel('veo-3.1-fast-generate-001');
                  setValOpMode('first_last_frame');
                  setValRefCount(2);
                  setValHasLastFrame(true);
                }}
                className="cursor-pointer rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[13px] font-semibold text-[#DC2626] transition-colors hover:bg-[#FEE2E2]"
              >
                Test Veo ref+lastFrame
              </button>
              <button
                type="button"
                onClick={() => {
                  setValModel('veo-3.1-lite-generate-001');
                  setValOpMode('extend_video');
                  setValRes('4k');
                }}
                className="cursor-pointer rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[13px] font-semibold text-[#DC2626] transition-colors hover:bg-[#FEE2E2]"
              >
                Test Lite+Extend/4K
              </button>
              <button
                type="button"
                onClick={() => {
                  setValProductLocked(true);
                  setValCamera('orbit_360_rapid');
                  setValRawOverride(
                    'Xoay 360 quanh sản phẩm với chữ trên bao bì ghi BRAND DEMO, nổ tung máu lửa trên bàn',
                  );
                }}
                className="cursor-pointer rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1.5 text-[13px] font-semibold text-[#C2410C] transition-colors hover:bg-[#FFEDD5]"
              >
                Test C3 + Safety Auto-Repair
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Model
                </label>
                <select
                  value={valModel}
                  onChange={(e) => setValModel(e.target.value as VideoModelId)}
                  className="input-control w-full font-mono text-[13px]"
                >
                  <option value="google-flow-ui-manual">google-flow-ui-manual (Flow UI)</option>
                  <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                  <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                  <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                  <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Thao tác
                </label>
                <select
                  value={valOpMode}
                  onChange={(e) => setValOpMode(e.target.value as ShotOperationMode)}
                  className="input-control w-full font-mono text-[13px]"
                >
                  <option value="ingredients_to_video">ingredients_to_video</option>
                  <option value="first_last_frame">first_last_frame</option>
                  <option value="extend_video">extend_video</option>
                  <option value="text_to_video">text_to_video</option>
                  <option value="standalone_upscale">standalone_upscale</option>
                  <option value="flow_scenebuilder">flow_scenebuilder</option>
                  <option value="flow_jump_to">flow_jump_to</option>
                  <option value="flow_insert_remove">flow_insert_remove</option>
                  <option value="flow_camera_controls">flow_camera_controls</option>
                  <option value="flow_relighting">flow_relighting</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Camera
                </label>
                <select
                  value={valCamera}
                  onChange={(e) => setValCamera(e.target.value as CameraMovement)}
                  className="input-control w-full font-mono text-[13px]"
                >
                  <option value="dolly_in">dolly_in</option>
                  <option value="static">static</option>
                  <option value="orbit_slow">orbit_slow</option>
                  <option value="orbit_360_rapid">orbit_360_rapid (cấm C3)</option>
                  <option value="pan_left">pan_left</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Độ phân giải / Refs
                </label>
                <div className="flex gap-2">
                  <select
                    value={valRes}
                    onChange={(e) => setValRes(e.target.value as Resolution)}
                    className="input-control w-1/2 px-2 font-mono text-[13px]"
                  >
                    <option value="360p">360p</option>
                    <option value="720p">720p</option>
                    <option value="1080p">1080p</option>
                    <option value="4k">4k</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={valRefCount}
                    onChange={(e) => setValRefCount(Number(e.target.value))}
                    title="Số ảnh Reference"
                    className="input-control w-1/2 px-2 font-mono text-[13px] tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <label className="flex cursor-pointer items-center gap-2 font-medium text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={valHasLastFrame}
                  onChange={(e) => setValHasLastFrame(e.target.checked)}
                  className="h-4 w-4 rounded-[4px] accent-[#FF5A1F]"
                />
                <span>Kèm lastFrame</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 font-medium text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={valProductLocked}
                  onChange={(e) => setValProductLocked(e.target.checked)}
                  className="h-4 w-4 rounded-[4px] accent-[#FF5A1F]"
                />
                <span>Khóa Product Plate (C3)</span>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Tỷ lệ
                </label>
                <select
                  value={valAspect}
                  onChange={(e) => setValAspect(e.target.value as AspectRatio)}
                  className="input-control w-full px-2 font-mono text-[13px]"
                >
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                  <option value="1:1">1:1</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Giây
                </label>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={valDuration}
                  onChange={(e) => setValDuration(Number(e.target.value))}
                  className="input-control w-full px-2 font-mono text-[13px] tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                  Extend steps
                </label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={valExtendSteps}
                  onChange={(e) => setValExtendSteps(Number(e.target.value))}
                  className="input-control w-full px-2 font-mono text-[13px] tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                Chế độ Audio
              </label>
              <select
                value={valAudio}
                onChange={(e) => setValAudio(e.target.value as AudioMode)}
                className="input-control w-full font-mono text-[13px]"
              >
                <option value="voiceover_first">voiceover_first (TTS chuẩn thanh điệu)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s 1 người)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid (muted video)</option>
                <option value="silent_broll_music">silent_broll_music</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                Chủ thể, Hành động &amp; Bối cảnh
              </label>
              <input
                type="text"
                value={valSubject}
                onChange={(e) => setValSubject(e.target.value)}
                placeholder="Chủ thể (VD: Nhân vật chính hoặc sản phẩm từ Visual Bible)..."
                className="input-control mb-2 w-full text-sm"
              />
              <textarea
                rows={2}
                value={valAction}
                onChange={(e) => setValAction(e.target.value)}
                placeholder="Hành động chính trong cảnh quay..."
                className="input-control mb-2 min-h-[72px] w-full text-sm"
              />
              <input
                type="text"
                value={valEnvironment}
                onChange={(e) => setValEnvironment(e.target.value)}
                placeholder="Bối cảnh (VD: Phòng họp kính nhìn ra thành phố lúc hoàng hôn)..."
                className="input-control w-full text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                Raw Prompt Override (thử từ nhạy cảm / mô tả chữ bao bì)
              </label>
              <textarea
                rows={2}
                value={valRawOverride}
                onChange={(e) => setValRawOverride(e.target.value)}
                placeholder="Để trống để tự biên dịch từ Prompt DNA..."
                className="input-control min-h-[72px] w-full font-mono text-[13.5px]"
              />
            </div>

            <button
              type="button"
              disabled={validating}
              onClick={() => void handleValidateRepair()}
              className="btn-primary flex w-full items-center justify-center gap-2 text-[15px] font-semibold"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {validating ? 'Đang kiểm tra & sửa...' : 'Kiểm tra Pre-Flight & Auto-Repair'}
              </span>
            </button>

            {/* Validation Issues & Before -> After Diff */}
            {valResult && (
              <div className="space-y-3 border-t border-[#E2E8F0] pt-4">
                <div
                  className={`flex items-center justify-between rounded-[10px] border px-3.5 py-2.5 text-sm font-bold ${
                    valResult.valid
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    {valResult.valid ? (
                      <ShieldCheck className="h-4 w-4 text-[#10B981]" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-[#EF4444]" />
                    )}
                    {valResult.valid ? 'Pre-Flight ĐẠT' : 'Pre-Flight BỊ CHẶN'}
                  </span>
                  <span className="font-mono text-[13px]">{valResult.mode}</span>
                </div>

                {valResult.issues.map((issue, idx) => (
                  <div
                    key={idx}
                    className={`rounded-[10px] border p-3 text-[13.5px] ${
                      issue.severity === 'error'
                        ? 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    <div className="font-mono text-[13px] font-bold">{issue.code}</div>
                    <div className="mt-1 text-[#0F172A]">{issue.message}</div>
                    <div className="mt-1 text-[13px] text-[#475569]">Gợi ý: {issue.fixHint}</div>
                  </div>
                ))}

                {valResult.safetyDiffs.length > 0 && (
                  <div className="space-y-2 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] p-3.5">
                    <div className="text-sm font-bold text-[#C2410C]">
                      Safety Auto-Repair Diff ({valResult.safetyDiffs.length} thay thế)
                    </div>
                    {valResult.safetyDiffs.map((hunk, i) => (
                      <div
                        key={i}
                        className="rounded-[8px] border border-[#E2E8F0] bg-white p-2.5 font-mono text-[13.5px]"
                      >
                        <div className="text-[#DC2626] line-through">- {hunk.original}</div>
                        <div className="font-semibold text-[#047857]">+ {hunk.repaired}</div>
                        <div className="mt-1 font-sans text-[13px] text-[#475569]">
                          {hunk.reason}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px] font-semibold text-[#475569]">
                    <span>Prompt sau Auto-Repair</span>
                    {appliedPromptSaved && (
                      <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                        ✓ Đã lưu vào Node
                      </span>
                    )}
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
                    {valResult.repairedPrompt}
                  </pre>
                  <button
                    type="button"
                    onClick={() => {
                      patchConfig({
                        compiledPromptOverride: valResult.repairedPrompt,
                        modelId: valModel,
                        operationMode: valOpMode,
                        aspectRatio: valAspect,
                        resolution: valRes,
                        durationSec: valDuration,
                        audioMode: valAudio,
                        cameraMovement: valCamera,
                        packagingLocked: valProductLocked,
                        validatedPromptDna: valResult.promptDna,
                        lastValidatedAt: new Date().toISOString(),
                      });
                      setValRawOverride(valResult.repairedPrompt);
                      setAppliedPromptSaved(true);
                      pushToast({
                        tone: 'success',
                        title: 'Đã áp dụng Prompt & cấu hình đã sửa vào Node!',
                        description:
                          'Bấm "Lưu Workflow" trên thanh công cụ để ghi thay đổi vào SQLite.',
                      });
                    }}
                    className="btn-primary min-h-[40px] w-full text-[14px]"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {appliedPromptSaved
                        ? 'Đã áp dụng vào Node (Bấm Lưu Workflow để chốt)'
                        : 'Áp dụng vào Node / Lưu cấu hình'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'io' && (
          <div className="space-y-4">
            {!execution ? (
              <div className="rounded-[10px] border border-dashed border-[#CBD5E1] bg-white/90 p-6 text-center text-[14.5px] text-[#475569]">
                Chưa có phiên thực thi nào cho node này. Bấm{' '}
                <strong className="font-bold text-[#C2410C]">Chạy Case</strong> ở thanh trên để xem
                luồng SSE trực tiếp.
              </div>
            ) : (
              <>
                {/* Execution Status Header + Retry from Node */}
                <div className="rounded-[10px] border border-[#E2E8F0] bg-white/95 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-[#0F172A]">
                      Trạng thái: {execution.status}
                    </span>
                    <span className="font-mono text-[13px] font-semibold text-[#64748B] tabular-nums">
                      Lần thử #{execution.attempt}
                    </span>
                  </div>
                  {execution.errorMessage && (
                    <div className="mt-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-[13.5px] text-[#DC2626]">
                      {execution.errorMessage}
                    </div>
                  )}

                  {/* Quick Retry/Resume from this node */}
                  {activeRun && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={retrying}
                        onClick={async () => {
                          setRetrying(true);
                          try {
                            await onRetryFromNode(node.id);
                          } finally {
                            setRetrying(false);
                          }
                        }}
                        className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm font-semibold"
                      >
                        <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
                        <span>Chạy lại từ node này</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Human Gate Approval if paused here */}
                {execution.status === 'paused_human' && activeRun && (
                  <div className="space-y-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] p-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#C2410C]">
                      {node.type === 'flow_bridge_handoff' ? (
                        <span className="pulse-dot-orange h-2.5 w-2.5 shrink-0 rounded-full bg-[#FF5A1F]" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-[#EA580C]" />
                      )}
                      <span>
                        {node.type === 'flow_bridge_handoff'
                          ? 'Đang chờ Google Flow (Extension / Bridge)'
                          : 'Node đang tạm dừng chờ con người duyệt'}
                      </span>
                    </div>
                    {node.type === 'flow_bridge_handoff' && (
                      <button
                        type="button"
                        onClick={() => navigateTo('/bridge', { runId: activeRun.id })}
                        className="btn-secondary flex w-full items-center justify-center gap-2 text-sm font-semibold"
                      >
                        <Clapperboard className="h-4 w-4 text-[#EA580C]" />
                        <span>Mở Google Flow Companion (/bridge)</span>
                      </button>
                    )}
                    <input
                      type="text"
                      value={gateNotes}
                      onChange={(e) => setGateNotes(e.target.value)}
                      placeholder="Ghi chú duyệt Gate (VD: Đã kiểm tra fact & chất lượng)"
                      className="input-control w-full text-sm"
                    />
                    <button
                      type="button"
                      disabled={approving}
                      onClick={async () => {
                        setApproving(true);
                        try {
                          await onApproveGate(node.id, gateNotes);
                          setGateNotes('');
                        } finally {
                          setApproving(false);
                        }
                      }}
                      className="btn-primary flex w-full items-center justify-center gap-2 text-sm font-semibold"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{approving ? 'Đang nối tiếp DAG...' : 'Duyệt & Tiếp tục DAG'}</span>
                    </button>
                  </div>
                )}

                {/* Artifacts */}
                {execution.artifacts.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-[#0F172A]">
                      Artifacts đã tạo ({execution.artifacts.length})
                    </div>
                    {execution.artifacts.map((art, i) => {
                      const href = resolveArtifactUrl(art.url || art.path);
                      return (
                        <a
                          key={i}
                          href={href}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between rounded-[8px] border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#C2410C] transition-colors hover:border-[#FDBA74] hover:bg-[#FFF7ED]"
                        >
                          <span className="truncate">
                            [{art.kind}] {art.label}
                          </span>
                          <ExternalLink className="h-4 w-4 shrink-0" />
                        </a>
                      );
                    })}
                  </div>
                )}

                {/* Live Execution Logs */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                    <Terminal className="h-4 w-4 text-[#EA580C]" />
                    <span>Nhật ký thực thi ({execution.logs.length})</span>
                  </div>
                  <div className="max-h-52 overflow-y-auto rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
                    {execution.logs.length === 0
                      ? 'Chưa có log...'
                      : execution.logs.map((line, i) => (
                          <div key={i} className="break-words">
                            {line}
                          </div>
                        ))}
                  </div>
                </div>

                {/* Input / Output JSON */}
                <div className="space-y-3">
                  <div>
                    <div className="mb-1.5 flex items-center gap-1.5 text-sm font-bold text-[#0F172A]">
                      <FileJson className="h-4 w-4 text-[#047857]" />
                      <span>output_json</span>
                    </div>
                    <pre className="max-h-56 overflow-auto rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
                      {JSON.stringify(execution.outputJson ?? {}, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-1.5 flex items-center gap-1.5 text-sm font-bold text-[#475569]">
                      <FileJson className="h-4 w-4 text-[#64748B]" />
                      <span>input_json</span>
                    </div>
                    <pre className="max-h-44 overflow-auto rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
                      {JSON.stringify(execution.inputJson ?? {}, null, 2)}
                    </pre>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
