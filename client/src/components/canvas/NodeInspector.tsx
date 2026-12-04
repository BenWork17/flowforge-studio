import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileJson,
  Lock,
  Play,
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
  const [valSubject, setValSubject] = useState(
    'Nhân vật Linh mặc áo khoác mưa viền LED xanh ngọc cầm chip K-09',
  );
  const [valAction, setValAction] = useState(
    'Quay người nhanh trong con hẻm mưa đêm khi đèn rọi drone quét qua mặt nước',
  );
  const [valRawOverride, setValRawOverride] = useState('');
  const [valResult, setValResult] = useState<PromptValidateRepairResponse | null>(null);
  const [validating, setValidating] = useState(false);

  // Module #14 Reference Video Analyzer Honesty state
  const [refSourceType, setRefSourceType] = useState<'local_mp4' | 'youtube_url'>('local_mp4');
  const [refYoutubeUrl, setRefYoutubeUrl] = useState('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const [refThreshold, setRefThreshold] = useState(0.35);
  const [refResult, setRefResult] = useState<ReferenceShotDnaResponse | null>(null);
  const [extractingRef, setExtractingRef] = useState(false);

  const geminiConfigured = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );

  useEffect(() => {
    if (!node) return;
    setValProductLocked(workflowCaseId === 'C3' || Boolean(node.config.packagingLocked));
    if (typeof node.config.modelId === 'string') {
      setValModel(node.config.modelId as VideoModelId);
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
        subject: valSubject,
        action: valAction,
        environment: 'Neo-Saigon 2099 neon rain alley',
        lighting: 'Teal neon rim light and warm amber lanterns',
        styleToken: '35mm anamorphic film look',
        rawPromptOverride: valRawOverride.trim() || undefined,
        autoRepairSafety: true,
      });
      setValResult(res);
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
    <aside className="flex w-[396px] shrink-0 flex-col border-l border-[#E7E5E4] bg-[#FFFBEB] shadow-[-2px_0_12px_rgba(146,64,14,0.06)]">
      {/* Drawer Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#E7E5E4] bg-white px-3.5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: accent.stroke }}
            />
            <span className="font-mono text-[11px] font-semibold text-[#78716C]">
              #{catalog.number} · {catalog.type}
            </span>
          </div>
          <h3 className="font-display mt-1 truncate text-sm text-[#1C1917]">{node.label}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-[8px] p-1 text-[#78716C] transition-colors hover:bg-[#FEF3C7] hover:text-[#92400E]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 3 Tabs */}
      <div className="grid grid-cols-3 gap-1 border-b border-[#E7E5E4] bg-[#FEF3C7]/55 p-1.5 text-[11px] font-semibold">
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
            className={`rounded-[6px] py-1.5 transition-colors ${
              tab === t.id
                ? 'bg-white text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.10)]'
                : 'text-[#78716C] hover:bg-white/60 hover:text-[#1C1917]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
        {tab === 'config' && (
          <>
            <p className="rounded-[8px] border border-[#E7E5E4] bg-white p-2.5 text-[11px] leading-relaxed text-[#1C1917] shadow-[0_1px_3px_rgba(146,64,14,0.05)]">
              {catalog.description}
            </p>

            {/* Label & Mode */}
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                  Tên hiển thị Node
                </label>
                <input
                  type="text"
                  value={node.label}
                  onChange={(e) => onUpdateNode({ ...node, label: e.target.value })}
                  className="input-warm w-full px-2.5 py-1.5 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                  Chế độ thực thi (Mode)
                </label>
                <select
                  value={String(node.config.mode ?? catalog.supportedModes[0] ?? '')}
                  onChange={(e) => patchConfig({ mode: e.target.value })}
                  className="input-warm w-full px-2.5 py-1.5 font-mono text-xs text-[#92400E]"
                >
                  {catalog.supportedModes.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              {/* Video Generator specific typed fields */}
              {node.type === 'api_video_generator' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      Model Video
                    </label>
                    <select
                      value={String(node.config.modelId ?? 'gemini-omni-1.2-flash')}
                      onChange={(e) => patchConfig({ modelId: e.target.value })}
                      className="input-warm w-full px-2 py-1.5 font-mono text-[11px]"
                    >
                      <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                      <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                      <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                      <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      Độ phân giải
                    </label>
                    <select
                      value={String(node.config.resolution ?? '720p')}
                      onChange={(e) => patchConfig({ resolution: e.target.value })}
                      className="input-warm w-full px-2 py-1.5 font-mono text-[11px]"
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
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      BPM (Lyria 3.5)
                    </label>
                    <input
                      type="number"
                      min={60}
                      max={180}
                      value={Number(node.config.bpm ?? 120)}
                      onChange={(e) => patchConfig({ bpm: Number(e.target.value) })}
                      className="input-warm w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      Phách / Bar
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={Number(node.config.beatsPerBar ?? 4)}
                      onChange={(e) => patchConfig({ beatsPerBar: Number(e.target.value) })}
                      className="input-warm w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Module #14 Honesty Panel */}
              {isRefNode && (
                <div className="space-y-3 rounded-[8px] border border-[#0284C7]/30 bg-white p-3 shadow-[0_2px_8px_rgba(146,64,14,0.06)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-bold text-[#0369A1]">
                      <Radar className="h-4 w-4 text-[#0284C7]" />
                      Module #14 · Trung thực Dry-Run vs Live
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setRefSourceType('local_mp4');
                        patchConfig({ mode: 'local_mp4_ffmpeg' });
                      }}
                      className={`rounded-[8px] border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        refSourceType === 'local_mp4'
                          ? 'border-[#16A34A]/45 bg-[#16A34A]/12 text-[#15803D]'
                          : 'border-[#E7E5E4] bg-[#FFFBEB] text-[#78716C] hover:text-[#1C1917]'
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
                      className={`rounded-[8px] border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        refSourceType === 'youtube_url'
                          ? 'border-[#D97706]/45 bg-[#D97706]/12 text-[#B45309]'
                          : 'border-[#E7E5E4] bg-[#FFFBEB] text-[#78716C] hover:text-[#1C1917]'
                      }`}
                    >
                      YouTube URL (Live-Only)
                    </button>
                  </div>

                  {refSourceType === 'local_mp4' ? (
                    <div className="space-y-2">
                      <p className="text-[11px] leading-relaxed text-[#78716C]">
                        Chạy thật <code className="font-mono font-semibold text-[#15803D]">ffprobe</code> +{' '}
                        <code className="font-mono font-semibold text-[#15803D]">
                          ffmpeg select=&apos;gt(scene,{refThreshold})&apos;
                        </code>{' '}
                        để đo nhịp cắt cảnh (ASL) ngay trên máy mà không cần API key.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="btn-secondary inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold">
                          <Upload className="h-3.5 w-3.5" />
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
                          className="btn-primary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>{extractingRef ? 'Đang chạy FFmpeg...' : 'Test FFmpeg Scene-Cut'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#D97706]/35 bg-[#D97706]/10 px-2.5 py-1.5 text-[11px] text-[#B45309]">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <Lock className="h-3.5 w-3.5 text-[#D97706]" />
                          Live-Only (cần GEMINI_API_KEY)
                        </span>
                        <span className="font-mono text-[10px] font-bold">
                          {geminiConfigured ? 'KEY READY' : 'LOCKED'}
                        </span>
                      </div>
                      <input
                        type="url"
                        value={refYoutubeUrl}
                        onChange={(e) => setRefYoutubeUrl(e.target.value)}
                        placeholder="https://www.youtube.com/watch?v=..."
                        className="input-warm w-full px-2.5 py-1.5 font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={extractingRef}
                        onClick={() => void handleExtractRefYoutube()}
                        className={`w-full rounded-[8px] px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                          geminiConfigured
                            ? 'btn-primary'
                            : 'border border-[#D97706]/40 bg-[#D97706]/12 text-[#B45309] hover:bg-[#D97706]/20'
                        }`}
                      >
                        {geminiConfigured
                          ? 'Phân tích YouTube URL (Gemini Live)'
                          : 'Kiểm chứng chặn Live-Only (không mock giả)'}
                      </button>
                    </div>
                  )}

                  {refResult && (
                    <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-2.5 text-[11px]">
                      <div className="flex items-center justify-between font-mono text-[10px] font-semibold">
                        <span className="text-[#0369A1]">{refResult.mode}</span>
                        {refResult.averageShotLengthSec !== null && (
                          <span className="text-[#15803D] tabular-nums">
                            ASL {refResult.averageShotLengthSec.toFixed(2)}s
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[#1C1917]">{refResult.notice}</p>
                      {refResult.sceneCutTimestampsSec.length > 0 && (
                        <div className="mt-1.5 font-mono text-[10px] text-[#78716C] tabular-nums">
                          Mốc cắt (s): {refResult.sceneCutTimestampsSec.join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Retry Policy (Internal <= 3, strictly acyclic DAG) */}
              <div className="space-y-2 rounded-[8px] border border-[#E7E5E4] bg-white p-3 shadow-[0_1px_3px_rgba(146,64,14,0.05)]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#1C1917]">
                    Internal Retry Policy (không nối vòng DAG)
                  </span>
                  <span className="font-mono text-[10px] font-semibold text-[#78716C]">max ≤ 3</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">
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
                      className="input-warm w-full px-2 py-1 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">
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
                      className="input-warm w-full px-2 py-1 font-mono text-xs tabular-nums"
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
                  className="btn-secondary flex w-full items-center justify-center gap-2 py-2 text-xs font-semibold"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Mở Pre-Flight Validator &amp; Safety Auto-Repair Diff</span>
                </button>
              )}

              {/* n8n Mapping & Delete */}
              <div className="flex items-center justify-between border-t border-[#E7E5E4] pt-3">
                <span className="font-mono text-[10px] text-[#78716C]">
                  n8n: {catalog.n8nNodeTypeHint}
                </span>
                <button
                  type="button"
                  onClick={() => onDeleteNode(node.id)}
                  className="inline-flex items-center gap-1 rounded-[8px] border border-[#DC2626]/30 bg-[#DC2626]/10 px-2.5 py-1 text-[11px] font-semibold text-[#DC2626] transition-colors hover:bg-[#DC2626]/18"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Xóa node</span>
                </button>
              </div>
            </div>
          </>
        )}

        {tab === 'validator' && (
          <div className="space-y-3">
            <div className="rounded-[8px] border border-[#0284C7]/25 bg-[#0284C7]/[0.08] p-2.5 text-[11px] leading-relaxed text-[#0369A1]">
              Kiểm chặn tiền bay lỗi HTTP 400 Veo (<code className="font-mono font-semibold">ref+lastFrame</code>,{' '}
              <code className="font-mono font-semibold">lite+extend/4K</code>), luật C3{' '}
              <em>Zero-Redescription</em> &amp; cấm xoay 360°, đồng thời tự sửa từ nhạy cảm kèm Diff trước/sau.
            </div>

            {/* Quick Violation Test Presets */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setValModel('veo-3.1-fast-generate-001');
                  setValOpMode('first_last_frame');
                  setValRefCount(2);
                  setValHasLastFrame(true);
                }}
                className="rounded-[4px] border border-[#DC2626]/30 bg-[#DC2626]/10 px-2 py-1 text-[10px] font-semibold text-[#DC2626] transition-colors hover:bg-[#DC2626]/15"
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
                className="rounded-[4px] border border-[#DC2626]/30 bg-[#DC2626]/10 px-2 py-1 text-[10px] font-semibold text-[#DC2626] transition-colors hover:bg-[#DC2626]/15"
              >
                Test Lite+Extend/4K
              </button>
              <button
                type="button"
                onClick={() => {
                  setValProductLocked(true);
                  setValCamera('orbit_360_rapid');
                  setValRawOverride(
                    'Xoay 360 quanh lon cà phê với chữ trên bao bì ghi PHIN LANH, nổ tung máu lửa trên bàn',
                  );
                }}
                className="rounded-[4px] border border-[#D97706]/30 bg-[#D97706]/10 px-2 py-1 text-[10px] font-semibold text-[#B45309] transition-colors hover:bg-[#D97706]/18"
              >
                Test C3 + Safety Auto-Repair
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">Model</label>
                <select
                  value={valModel}
                  onChange={(e) => setValModel(e.target.value as VideoModelId)}
                  className="input-warm w-full px-2 py-1.5 font-mono text-[11px]"
                >
                  <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                  <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                  <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                  <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">Thao tác</label>
                <select
                  value={valOpMode}
                  onChange={(e) => setValOpMode(e.target.value as ShotOperationMode)}
                  className="input-warm w-full px-2 py-1.5 font-mono text-[11px]"
                >
                  <option value="ingredients_to_video">ingredients_to_video</option>
                  <option value="first_last_frame">first_last_frame</option>
                  <option value="extend_video">extend_video</option>
                  <option value="text_to_video">text_to_video</option>
                  <option value="standalone_upscale">standalone_upscale</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">Camera</label>
                <select
                  value={valCamera}
                  onChange={(e) => setValCamera(e.target.value as CameraMovement)}
                  className="input-warm w-full px-2 py-1.5 font-mono text-[11px]"
                >
                  <option value="dolly_in">dolly_in</option>
                  <option value="static">static</option>
                  <option value="orbit_slow">orbit_slow</option>
                  <option value="orbit_360_rapid">orbit_360_rapid (cấm C3)</option>
                  <option value="pan_left">pan_left</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">
                  Độ phân giải / Refs
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={valRes}
                    onChange={(e) => setValRes(e.target.value as Resolution)}
                    className="input-warm w-1/2 px-1.5 py-1.5 font-mono text-[11px]"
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
                    className="input-warm w-1/2 px-2 py-1.5 font-mono text-[11px] tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="flex cursor-pointer items-center gap-1.5 font-medium text-[#1C1917]">
                <input
                  type="checkbox"
                  checked={valHasLastFrame}
                  onChange={(e) => setValHasLastFrame(e.target.checked)}
                  className="h-4 w-4 rounded-[4px] accent-[#92400E]"
                />
                <span>Kèm lastFrame</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 font-medium text-[#1C1917]">
                <input
                  type="checkbox"
                  checked={valProductLocked}
                  onChange={(e) => setValProductLocked(e.target.checked)}
                  className="h-4 w-4 rounded-[4px] accent-[#92400E]"
                />
                <span>Khóa Product Plate (C3)</span>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">Tỷ lệ</label>
                <select
                  value={valAspect}
                  onChange={(e) => setValAspect(e.target.value as AspectRatio)}
                  className="input-warm w-full px-1.5 py-1 font-mono text-[11px]"
                >
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                  <option value="1:1">1:1</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">Giây</label>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={valDuration}
                  onChange={(e) => setValDuration(Number(e.target.value))}
                  className="input-warm w-full px-2 py-1 font-mono text-[11px] tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">
                  Extend steps
                </label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={valExtendSteps}
                  onChange={(e) => setValExtendSteps(Number(e.target.value))}
                  className="input-warm w-full px-2 py-1 font-mono text-[11px] tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">Chế độ Audio</label>
              <select
                value={valAudio}
                onChange={(e) => setValAudio(e.target.value as AudioMode)}
                className="input-warm w-full px-2 py-1 font-mono text-[11px]"
              >
                <option value="voiceover_first">voiceover_first (TTS chuẩn thanh điệu)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s 1 người)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid (muted video)</option>
                <option value="silent_broll_music">silent_broll_music</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">
                Chủ thể &amp; Hành động
              </label>
              <input
                type="text"
                value={valSubject}
                onChange={(e) => setValSubject(e.target.value)}
                className="input-warm mb-1.5 w-full px-2.5 py-1.5 text-[11px]"
              />
              <textarea
                rows={2}
                value={valAction}
                onChange={(e) => setValAction(e.target.value)}
                className="input-warm w-full px-2.5 py-1.5 text-[11px]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-semibold text-[#78716C]">
                Raw Prompt Override (thử từ nhạy cảm / mô tả chữ bao bì)
              </label>
              <textarea
                rows={2}
                value={valRawOverride}
                onChange={(e) => setValRawOverride(e.target.value)}
                placeholder="Để trống để tự biên dịch từ Prompt DNA..."
                className="input-warm w-full px-2.5 py-1.5 font-mono text-[11px]"
              />
            </div>

            <button
              type="button"
              disabled={validating}
              onClick={() => void handleValidateRepair()}
              className="btn-primary flex w-full items-center justify-center gap-2 py-2 text-xs font-semibold"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{validating ? 'Đang kiểm tra & sửa...' : 'Kiểm tra Pre-Flight & Auto-Repair'}</span>
            </button>

            {/* Validation Issues & Before -> After Diff */}
            {valResult && (
              <div className="space-y-2.5 border-t border-[#E7E5E4] pt-3">
                <div
                  className={`flex items-center justify-between rounded-[8px] border px-2.5 py-2 text-xs font-bold ${
                    valResult.valid
                      ? 'border-[#16A34A]/35 bg-[#16A34A]/10 text-[#15803D]'
                      : 'border-[#DC2626]/35 bg-[#DC2626]/10 text-[#DC2626]'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    {valResult.valid ? (
                      <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                    )}
                    {valResult.valid ? 'Pre-Flight ĐẠT' : 'Pre-Flight BỊ CHẶN'}
                  </span>
                  <span className="font-mono text-[10px]">{valResult.mode}</span>
                </div>

                {valResult.issues.map((issue, idx) => (
                  <div
                    key={idx}
                    className={`rounded-[8px] border p-2.5 text-[11px] ${
                      issue.severity === 'error'
                        ? 'border-[#DC2626]/30 bg-[#DC2626]/[0.07] text-[#991B1B]'
                        : 'border-[#D97706]/30 bg-[#D97706]/[0.08] text-[#92400E]'
                    }`}
                  >
                    <div className="font-mono text-[10px] font-bold">{issue.code}</div>
                    <div className="mt-0.5 text-[#1C1917]">{issue.message}</div>
                    <div className="mt-1 text-[10px] text-[#78716C]">Gợi ý: {issue.fixHint}</div>
                  </div>
                ))}

                {valResult.safetyDiffs.length > 0 && (
                  <div className="space-y-1.5 rounded-[8px] border border-[#D97706]/35 bg-[#FEF3C7]/55 p-2.5">
                    <div className="text-[11px] font-bold text-[#92400E]">
                      Safety Auto-Repair Diff ({valResult.safetyDiffs.length} thay thế)
                    </div>
                    {valResult.safetyDiffs.map((hunk, i) => (
                      <div
                        key={i}
                        className="rounded-[6px] border border-[#E7E5E4] bg-white p-2 font-mono text-[10px]"
                      >
                        <div className="text-[#DC2626] line-through">- {hunk.original}</div>
                        <div className="font-semibold text-[#15803D]">+ {hunk.repaired}</div>
                        <div className="mt-1 font-sans text-[10px] text-[#78716C]">{hunk.reason}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-[8px] border border-[#E7E5E4] bg-[#F5F5F4] p-2.5">
                  <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-[#78716C]">
                    <span>Prompt sau Auto-Repair</span>
                    <button
                      type="button"
                      onClick={() => {
                        patchConfig({ compiledPromptOverride: valResult.repairedPrompt });
                        pushToast({ tone: 'success', title: 'Đã gắn Prompt đã sửa vào cấu hình Node' });
                      }}
                      className="font-bold text-[#92400E] hover:text-[#78350F]"
                    >
                      Áp dụng vào Node
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-[#1C1917]">
                    {valResult.repairedPrompt}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'io' && (
          <div className="space-y-3">
            {!execution ? (
              <div className="rounded-[8px] border border-dashed border-[#D6D3D1] bg-white p-5 text-center text-xs text-[#78716C]">
                Chưa có phiên thực thi nào cho node này. Bấm{' '}
                <strong className="font-bold text-[#92400E]">Chạy Case</strong> ở thanh trên để xem luồng SSE trực tiếp.
              </div>
            ) : (
              <>
                {/* Execution Status Header + Retry from Node */}
                <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-3 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-[#1C1917]">
                      Trạng thái: {execution.status}
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-[#78716C] tabular-nums">
                      Lần thử #{execution.attempt}
                    </span>
                  </div>
                  {execution.errorMessage && (
                    <div className="mt-2 rounded-[6px] border border-[#DC2626]/30 bg-[#DC2626]/10 p-2 text-[11px] text-[#DC2626]">
                      {execution.errorMessage}
                    </div>
                  )}

                  {/* Quick Retry/Resume from this node */}
                  {activeRun && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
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
                        className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                        <span>Chạy lại từ node này</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Human Gate Approval if paused here */}
                {execution.status === 'paused_human' && activeRun && (
                  <div className="space-y-2 rounded-[8px] border border-[#D97706]/35 bg-[#FEF3C7]/65 p-3">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#B45309]">
                      <AlertTriangle className="h-4 w-4 text-[#D97706]" />
                      <span>Node đang tạm dừng chờ con người duyệt</span>
                    </div>
                    <input
                      type="text"
                      value={gateNotes}
                      onChange={(e) => setGateNotes(e.target.value)}
                      placeholder="Ghi chú duyệt Gate (VD: Đã kiểm tra fact & chất lượng)"
                      className="input-warm w-full px-2.5 py-1.5 text-xs"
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
                      className="btn-primary inline-flex w-full items-center justify-center gap-1.5 py-1.5 text-xs font-semibold"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{approving ? 'Đang nối tiếp DAG...' : 'Duyệt & Tiếp tục DAG'}</span>
                    </button>
                  </div>
                )}

                {/* Artifacts */}
                {execution.artifacts.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-[#1C1917]">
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
                          className="flex items-center justify-between rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.05)] transition-colors hover:border-[#92400E]"
                        >
                          <span className="truncate">
                            [{art.kind}] {art.label}
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        </a>
                      );
                    })}
                  </div>
                )}

                {/* Live Execution Logs */}
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#1C1917]">
                    <Terminal className="h-3.5 w-3.5 text-[#92400E]" />
                    <span>Nhật ký thực thi ({execution.logs.length})</span>
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-[8px] border border-[#E7E5E4] bg-[#F5F5F4] p-2.5 font-mono text-[10px] leading-relaxed text-[#1C1917]">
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
                <div className="space-y-2">
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[11px] font-bold text-[#1C1917]">
                      <FileJson className="h-3.5 w-3.5 text-[#15803D]" />
                      <span>output_json</span>
                    </div>
                    <pre className="max-h-48 overflow-auto rounded-[8px] border border-[#E7E5E4] bg-[#F5F5F4] p-2.5 font-mono text-[10px] leading-relaxed text-[#1C1917]">
                      {JSON.stringify(execution.outputJson ?? {}, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[11px] font-bold text-[#78716C]">
                      <FileJson className="h-3.5 w-3.5 text-[#78716C]" />
                      <span>input_json</span>
                    </div>
                    <pre className="max-h-36 overflow-auto rounded-[8px] border border-[#E7E5E4] bg-[#F5F5F4] p-2.5 font-mono text-[10px] leading-relaxed text-[#1C1917]">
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
