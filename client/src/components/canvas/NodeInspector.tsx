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
    <aside className="flex w-[390px] shrink-0 flex-col border-l border-[#1E2636] bg-[#0B0E15]">
      {/* Drawer Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#1E2636] p-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: catalog.accentColor }}
            />
            <span className="font-mono text-[11px] font-semibold text-slate-400">
              #{catalog.number} · {catalog.type}
            </span>
          </div>
          <h3 className="mt-1 truncate text-sm font-semibold text-slate-100">{node.label}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-slate-400 hover:bg-[#171E2C] hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 3 Tabs */}
      <div className="grid grid-cols-3 border-b border-[#1E2636] bg-[#090C12] p-1 text-[11px] font-medium">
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
            className={`rounded-md py-1.5 transition-colors ${
              tab === t.id
                ? 'bg-[#171F2E] text-cyan-200 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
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
            <p className="rounded-lg border border-[#1E2738] bg-[#0F141F] p-2.5 text-[11px] leading-relaxed text-slate-300">
              {catalog.description}
            </p>

            {/* Label & Mode */}
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-400">
                  Tên hiển thị Node
                </label>
                <input
                  type="text"
                  value={node.label}
                  onChange={(e) => onUpdateNode({ ...node, label: e.target.value })}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-400">
                  Chế độ thực thi (Mode)
                </label>
                <select
                  value={String(node.config.mode ?? catalog.supportedModes[0] ?? '')}
                  onChange={(e) => patchConfig({ mode: e.target.value })}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-xs text-cyan-200"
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
                    <label className="mb-1 block text-[11px] text-slate-400">Model Video</label>
                    <select
                      value={String(node.config.modelId ?? 'gemini-omni-1.2-flash')}
                      onChange={(e) => patchConfig({ modelId: e.target.value })}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
                    >
                      <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                      <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                      <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                      <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Độ phân giải</label>
                    <select
                      value={String(node.config.resolution ?? '720p')}
                      onChange={(e) => patchConfig({ resolution: e.target.value })}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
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
                    <label className="mb-1 block text-[11px] text-slate-400">BPM (Lyria 3.5)</label>
                    <input
                      type="number"
                      min={60}
                      max={180}
                      value={Number(node.config.bpm ?? 120)}
                      onChange={(e) => patchConfig({ bpm: Number(e.target.value) })}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Phách / Bar</label>
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={Number(node.config.beatsPerBar ?? 4)}
                      onChange={(e) => patchConfig({ beatsPerBar: Number(e.target.value) })}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    />
                  </div>
                </div>
              )}

              {/* Module #14 Honesty Panel */}
              {isRefNode && (
                <div className="space-y-3 rounded-xl border border-cyan-500/35 bg-cyan-500/6 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-cyan-200">
                      <Radar className="h-4 w-4" />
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
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                        refSourceType === 'local_mp4'
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-[#253045] bg-[#090C12] text-slate-400'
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
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                        refSourceType === 'youtube_url'
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                          : 'border-[#253045] bg-[#090C12] text-slate-400'
                      }`}
                    >
                      YouTube URL (Live-Only)
                    </button>
                  </div>

                  {refSourceType === 'local_mp4' ? (
                    <div className="space-y-2">
                      <p className="text-[11px] text-slate-300">
                        Chạy thật <code className="font-mono text-emerald-300">ffprobe</code> +{' '}
                        <code className="font-mono text-emerald-300">
                          ffmpeg select=&apos;gt(scene,{refThreshold})&apos;
                        </code>{' '}
                        để đo nhịp cắt cảnh (ASL) ngay trên máy mà không cần API key.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25">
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
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>{extractingRef ? 'Đang chạy FFmpeg...' : 'Test FFmpeg Scene-Cut'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2.5 py-1.5 text-[11px] text-amber-200">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                          Live-Only (cần GEMINI_API_KEY)
                        </span>
                        <span className="font-mono text-[10px]">
                          {geminiConfigured ? 'KEY READY' : 'LOCKED'}
                        </span>
                      </div>
                      <input
                        type="url"
                        value={refYoutubeUrl}
                        onChange={(e) => setRefYoutubeUrl(e.target.value)}
                        placeholder="https://www.youtube.com/watch?v=..."
                        className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={extractingRef}
                        onClick={() => void handleExtractRefYoutube()}
                        className={`w-full rounded-lg px-3 py-1.5 text-[11px] font-semibold ${
                          geminiConfigured
                            ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                            : 'border border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                        }`}
                      >
                        {geminiConfigured
                          ? 'Phân tích YouTube URL (Gemini Live)'
                          : 'Kiểm chứng chặn Live-Only (không mock giả)'}
                      </button>
                    </div>
                  )}

                  {refResult && (
                    <div className="rounded-lg border border-[#243045] bg-[#0A0E16] p-2.5 text-[11px]">
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span className="text-cyan-300">{refResult.mode}</span>
                        {refResult.averageShotLengthSec !== null && (
                          <span className="text-emerald-300 tabular-nums">
                            ASL {refResult.averageShotLengthSec.toFixed(2)}s
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-slate-300">{refResult.notice}</p>
                      {refResult.sceneCutTimestampsSec.length > 0 && (
                        <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                          Mốc cắt (s): {refResult.sceneCutTimestampsSec.join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Retry Policy (Internal <= 3, strictly acyclic DAG) */}
              <div className="rounded-lg border border-[#1E2738] bg-[#0E131D] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-200">
                    Internal Retry Policy (không nối vòng DAG)
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">max ≤ 3</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">Số lần thử lại</label>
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
                      className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1 font-mono text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">Trần ngân sách ($)</label>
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
                      className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1 font-mono text-xs text-slate-100"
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
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Mở Pre-Flight Validator &amp; Safety Auto-Repair Diff</span>
                </button>
              )}

              {/* n8n Mapping & Delete */}
              <div className="flex items-center justify-between border-t border-[#1E2636] pt-3">
                <span className="font-mono text-[10px] text-slate-500">
                  n8n: {catalog.n8nNodeTypeHint}
                </span>
                <button
                  type="button"
                  onClick={() => onDeleteNode(node.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20"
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
            <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/8 p-2.5 text-[11px] text-cyan-100">
              Kiểm chặn tiền bay lỗi HTTP 400 Veo (<code className="font-mono">ref+lastFrame</code>,{' '}
              <code className="font-mono">lite+extend/4K</code>), luật C3{' '}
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
                className="rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-500/20"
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
                className="rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-500/20"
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
                className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/20"
              >
                Test C3 + Safety Auto-Repair
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Model</label>
                <select
                  value={valModel}
                  onChange={(e) => setValModel(e.target.value as VideoModelId)}
                  className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
                >
                  <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
                  <option value="veo-3.1-lite-generate-001">veo-3.1-lite-generate-001</option>
                  <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001</option>
                  <option value="veo-3.1-generate-001">veo-3.1-generate-001</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Thao tác</label>
                <select
                  value={valOpMode}
                  onChange={(e) => setValOpMode(e.target.value as ShotOperationMode)}
                  className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
                >
                  <option value="ingredients_to_video">ingredients_to_video</option>
                  <option value="first_last_frame">first_last_frame</option>
                  <option value="extend_video">extend_video</option>
                  <option value="text_to_video">text_to_video</option>
                  <option value="standalone_upscale">standalone_upscale</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Camera</label>
                <select
                  value={valCamera}
                  onChange={(e) => setValCamera(e.target.value as CameraMovement)}
                  className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
                >
                  <option value="dolly_in">dolly_in</option>
                  <option value="static">static</option>
                  <option value="orbit_slow">orbit_slow</option>
                  <option value="orbit_360_rapid">orbit_360_rapid (cấm C3)</option>
                  <option value="pan_left">pan_left</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Độ phân giải / Refs</label>
                <div className="flex gap-1.5">
                  <select
                    value={valRes}
                    onChange={(e) => setValRes(e.target.value as Resolution)}
                    className="w-1/2 rounded border border-[#253045] bg-[#090C12] px-1.5 py-1.5 font-mono text-[11px] text-slate-100"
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
                    className="w-1/2 rounded border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={valHasLastFrame}
                  onChange={(e) => setValHasLastFrame(e.target.checked)}
                  className="accent-cyan-400"
                />
                <span>Kèm lastFrame</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={valProductLocked}
                  onChange={(e) => setValProductLocked(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Khóa Product Plate (C3)</span>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Tỷ lệ</label>
                <select
                  value={valAspect}
                  onChange={(e) => setValAspect(e.target.value as AspectRatio)}
                  className="w-full rounded border border-[#253045] bg-[#090C12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                >
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                  <option value="1:1">1:1</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Giây</label>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={valDuration}
                  onChange={(e) => setValDuration(Number(e.target.value))}
                  className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1 font-mono text-[11px] text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Extend steps</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={valExtendSteps}
                  onChange={(e) => setValExtendSteps(Number(e.target.value))}
                  className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1 font-mono text-[11px] text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Chế độ Audio</label>
              <select
                value={valAudio}
                onChange={(e) => setValAudio(e.target.value as AudioMode)}
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1 font-mono text-[11px] text-slate-100"
              >
                <option value="voiceover_first">voiceover_first (TTS chuẩn thanh điệu)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s 1 người)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid (muted video)</option>
                <option value="silent_broll_music">silent_broll_music</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Chủ thể &amp; Hành động</label>
              <input
                type="text"
                value={valSubject}
                onChange={(e) => setValSubject(e.target.value)}
                className="mb-1.5 w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-[11px] text-slate-100"
              />
              <textarea
                rows={2}
                value={valAction}
                onChange={(e) => setValAction(e.target.value)}
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-[11px] text-slate-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[10px] text-slate-400">
                Raw Prompt Override (thử từ nhạy cảm / mô tả chữ bao bì)
              </label>
              <textarea
                rows={2}
                value={valRawOverride}
                onChange={(e) => setValRawOverride(e.target.value)}
                placeholder="Để trống để tự biên dịch từ Prompt DNA..."
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-slate-100 placeholder:text-slate-600"
              />
            </div>

            <button
              type="button"
              disabled={validating}
              onClick={() => void handleValidateRepair()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{validating ? 'Đang kiểm tra & sửa...' : 'Kiểm tra Pre-Flight & Auto-Repair'}</span>
            </button>

            {/* Validation Issues & Before -> After Diff */}
            {valResult && (
              <div className="space-y-2.5 border-t border-[#1E2636] pt-3">
                <div
                  className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-semibold ${
                    valResult.valid
                      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200'
                      : 'border-rose-500/45 bg-rose-500/12 text-rose-200'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    {valResult.valid ? (
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-rose-400" />
                    )}
                    {valResult.valid ? 'Pre-Flight ĐẠT' : 'Pre-Flight BỊ CHẶN'}
                  </span>
                  <span className="font-mono text-[10px]">{valResult.mode}</span>
                </div>

                {valResult.issues.map((issue, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg border p-2.5 text-[11px] ${
                      issue.severity === 'error'
                        ? 'border-rose-500/35 bg-rose-500/8 text-rose-100'
                        : 'border-amber-500/35 bg-amber-500/8 text-amber-100'
                    }`}
                  >
                    <div className="font-mono text-[10px] font-bold">{issue.code}</div>
                    <div className="mt-0.5">{issue.message}</div>
                    <div className="mt-1 text-[10px] opacity-80">Gợi ý: {issue.fixHint}</div>
                  </div>
                ))}

                {valResult.safetyDiffs.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-[#14110B] p-2.5">
                    <div className="text-[11px] font-semibold text-amber-200">
                      Safety Auto-Repair Diff ({valResult.safetyDiffs.length} thay thế)
                    </div>
                    {valResult.safetyDiffs.map((hunk, i) => (
                      <div key={i} className="rounded bg-[#0A0C12] p-2 font-mono text-[10px]">
                        <div className="text-rose-400 line-through">- {hunk.original}</div>
                        <div className="text-emerald-300">+ {hunk.repaired}</div>
                        <div className="mt-1 font-sans text-[10px] text-slate-400">{hunk.reason}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-lg border border-[#243045] bg-[#090C12] p-2.5">
                  <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
                    <span>Prompt sau Auto-Repair</span>
                    <button
                      type="button"
                      onClick={() => {
                        patchConfig({ compiledPromptOverride: valResult.repairedPrompt });
                        pushToast({ tone: 'success', title: 'Đã gắn Prompt đã sửa vào cấu hình Node' });
                      }}
                      className="font-semibold text-cyan-300 hover:text-cyan-200"
                    >
                      Áp dụng vào Node
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-emerald-200">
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
              <div className="rounded-xl border border-dashed border-[#253045] p-5 text-center text-xs text-slate-400">
                Chưa có phiên thực thi nào cho node này. Bấm <strong className="text-cyan-300">Chạy Case</strong> ở thanh trên để xem luồng SSE trực tiếp.
              </div>
            ) : (
              <>
                {/* Execution Status Header + Retry from Node */}
                <div className="rounded-xl border border-[#222C3F] bg-[#101520] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-slate-100">
                      Trạng thái: {execution.status}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      Lần thử #{execution.attempt}
                    </span>
                  </div>
                  {execution.errorMessage && (
                    <div className="mt-2 rounded border border-rose-500/35 bg-rose-500/10 p-2 text-[11px] text-rose-200">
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
                        className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                        <span>Chạy lại từ node này</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Human Gate Approval if paused here */}
                {execution.status === 'paused_human' && activeRun && (
                  <div className="space-y-2 rounded-xl border border-amber-500/45 bg-amber-500/10 p-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                      <AlertTriangle className="h-4 w-4 text-amber-400" />
                      <span>Node đang tạm dừng chờ con người duyệt</span>
                    </div>
                    <input
                      type="text"
                      value={gateNotes}
                      onChange={(e) => setGateNotes(e.target.value)}
                      placeholder="Ghi chú duyệt Gate (VD: Đã kiểm tra fact & chất lượng)"
                      className="w-full rounded border border-amber-500/35 bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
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
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{approving ? 'Đang nối tiếp DAG...' : 'Duyệt & Tiếp tục DAG'}</span>
                    </button>
                  </div>
                )}

                {/* Artifacts */}
                {execution.artifacts.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-300">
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
                          className="flex items-center justify-between rounded-lg border border-[#222C3F] bg-[#101520] px-2.5 py-2 text-[11px] text-cyan-200 hover:border-cyan-500/45"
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
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                    <Terminal className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Nhật ký thực thi ({execution.logs.length})</span>
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-[#1E2636] bg-[#07090E] p-2.5 font-mono text-[10px] leading-relaxed text-slate-300">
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
                    <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-300">
                      <FileJson className="h-3.5 w-3.5 text-emerald-400" />
                      <span>output_json</span>
                    </div>
                    <pre className="max-h-48 overflow-auto rounded-lg border border-[#1E2636] bg-[#07090E] p-2.5 font-mono text-[10px] text-emerald-200">
                      {JSON.stringify(execution.outputJson ?? {}, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                      <FileJson className="h-3.5 w-3.5 text-slate-500" />
                      <span>input_json</span>
                    </div>
                    <pre className="max-h-36 overflow-auto rounded-lg border border-[#1E2636] bg-[#07090E] p-2.5 font-mono text-[10px] text-slate-400">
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
