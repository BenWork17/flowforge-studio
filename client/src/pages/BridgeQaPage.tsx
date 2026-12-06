import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderInput,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import type {
  BridgeQueueIngredient,
  BridgeQueueItem,
  BridgeShot,
  BridgeTake,
  CameraMovement,
  FlowImportResponse,
  ShotOperationMode,
  ShotTransitionType,
} from '@shared/index';
import {
  cameraMovementToPhrase,
  findPromptJargonLeaks,
  sanitizeFlowPrompt,
} from '@shared/prompt-sanitizer';
import { MultiTakeComparePanel } from '@/components/bridge/MultiTakeComparePanel';
import { NleFinishingPanel } from '@/components/bridge/NleFinishingPanel';
import { VisionQaRetakeCard } from '@/components/bridge/VisionQaRetakeCard';
import { api, resolveArtifactUrl, type BridgeInboxStatus } from '@/lib/api';
import { FLOW_MODE_LABELS } from '@/lib/flow-modes';
import { navigateTo, useRoute } from '@/lib/router';
import { subscribeBridgeStream } from '@/lib/sse';
import { useStudioStore } from '@/lib/store';

const CAMERA_OPTIONS: Array<{ value: CameraMovement; label: string }> = [
  { value: 'dolly_in', label: 'Đẩy máy chậm (slow dolly-in)' },
  { value: 'dolly_out', label: 'Lùi máy mở khung (smooth dolly-out)' },
  { value: 'static', label: 'Cố định chân máy (static)' },
  { value: 'pan_left', label: 'Lia trái (gentle pan left)' },
  { value: 'pan_right', label: 'Lia phải (gentle pan right)' },
  { value: 'tilt_up', label: 'Nghiêng lên (slow tilt up)' },
  { value: 'tilt_down', label: 'Nghiêng xuống (smooth tilt-down)' },
  { value: 'orbit_slow', label: 'Quay vòng chậm (slow orbit)' },
  { value: 'handheld_micro', label: 'Cầm tay rung nhẹ (subtle handheld)' },
  { value: 'zoom_in', label: 'Zoom chậm cận cảnh (slow push-in)' },
  { value: 'zoom_out', label: 'Zoom lùi toàn cảnh (pull-back)' },
  { value: 'orbit_360_rapid', label: 'Quay 360° nhanh (cấm C3)' },
];

const SHOT_OP_MODE_OPTIONS: Array<{ value: ShotOperationMode; label: string }> = [
  { value: 'ingredients_to_video', label: 'Ingredients (Giữ ảnh nhân vật)' },
  { value: 'text_to_video', label: 'Text-to-Video' },
  { value: 'first_last_frame', label: 'Frames Match-Cut (Khung đầu/cuối)' },
  { value: 'extend_video', label: 'Extend Video' },
  { value: 'flow_camera_controls', label: 'Flow Camera Controls' },
  { value: 'flow_scenebuilder', label: 'Flow Scenebuilder' },
];

const TRANSITION_OPTIONS: Array<{ value: ShotTransitionType; label: string }> = [
  { value: 'cut', label: 'Cắt thẳng (Cut)' },
  { value: 'fade', label: 'Mờ dần (Fade)' },
  { value: 'dissolve', label: 'Hòa cảnh (Dissolve)' },
];

const ASSET_TYPE_SHORT_VI: Record<string, string> = {
  character: 'Nhân vật',
  location: 'Bối cảnh',
  prop: 'Đạo cụ',
  product_plate: 'Sản phẩm',
  style_plate: 'Style',
  contact_sheet: 'Sheet',
  sliced_tile: 'Tile',
};

const MAX_TAKEOUT_ZIP_BYTES = 250 * 1024 * 1024;
const FOLDER_PICKER_ATTRS = {
  webkitdirectory: '',
  directory: '',
} as React.InputHTMLAttributes<HTMLInputElement>;

type ImporterTab = 'takeout_zip' | 'folder_upload' | 'local_folder';
type WorkspaceTab = 'takes' | 'vision_qa' | 'nle_finishing';

export function BridgeQaPage(): React.ReactElement {
  const route = useRoute();
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const refreshExtensionStatus = useStudioStore((s) => s.refreshExtensionStatus);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const health = useStudioStore((s) => s.health);
  const settings = useStudioStore((s) => s.settings);
  const extensionStatus = useStudioStore((s) => s.extensionStatus);
  const channels = useStudioStore((s) => s.channels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [queue, setQueue] = useState<BridgeQueueItem[]>([]);
  const [inbox, setInbox] = useState<BridgeInboxStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [bridgeSseLive, setBridgeSseLive] = useState(false);

  const [selectedRunKey, setSelectedRunKey] = useState<string>('');
  const [selectedShotId, setSelectedShotId] = useState<string>('');
  const [selectedTakeId, setSelectedTakeId] = useState<string>('');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('takes');
  const [copiedShotId, setCopiedShotId] = useState<string | null>(null);

  // Inline Shot Editor & Add/Delete Shot state
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState('');
  const [editNarrationVi, setEditNarrationVi] = useState('');
  const [editTransition, setEditTransition] = useState<ShotTransitionType>('cut');
  const [editCamera, setEditCamera] = useState<CameraMovement>('dolly_in');
  const [editDuration, setEditDuration] = useState(6);
  const [editFlowMode, setEditFlowMode] = useState<ShotOperationMode>('ingredients_to_video');
  const [editRefIds, setEditRefIds] = useState<string[]>([]);
  const [savingShot, setSavingShot] = useState(false);

  const [showAddShotForm, setShowAddShotForm] = useState(false);
  const [newShotCode, setNewShotCode] = useState('');
  const [newShotNarrationVi, setNewShotNarrationVi] = useState('');
  const [newShotPrompt, setNewShotPrompt] = useState('');
  const [newShotCamera, setNewShotCamera] = useState<CameraMovement>('dolly_in');
  const [newShotDuration, setNewShotDuration] = useState(6);
  const [newShotMode, setNewShotMode] = useState<ShotOperationMode>('ingredients_to_video');
  const [addingShot, setAddingShot] = useState(false);
  const [deletingShotId, setDeletingShotId] = useState<string | null>(null);

  // Actions state
  const [generatingSample, setGeneratingSample] = useState(false);
  const [uploadingTake, setUploadingTake] = useState(false);
  const [approvingShot, setApprovingShot] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [confirmIncompleteMaster, setConfirmIncompleteMaster] = useState(false);
  const [rerolling, setRerolling] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [directorNotes, setDirectorNotes] = useState('');
  const [checkedChecklist, setCheckedChecklist] = useState<string[]>([
    'ffprobe_verified',
    'continuity_checked',
    'vn_watermark_reviewed',
  ]);

  // Google Flow Project / Video Importer state (collapsible so active run stays uncluttered)
  const [showImporter, setShowImporter] = useState(false);
  const [importerTab, setImporterTab] = useState<ImporterTab>('takeout_zip');
  const [importSeriesId, setImportSeriesId] = useState<string>('');
  const [importEpisodeId, setImportEpisodeId] = useState<string>('');
  const [importNewEpisodeTitle, setImportNewEpisodeTitle] = useState<string>('');
  const [selectedClipFiles, setSelectedClipFiles] = useState<File[]>([]);
  const [localFolderPath, setLocalFolderPath] = useState<string>('data/flow-inbox');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<FlowImportResponse | null>(null);
  const [zipDragOver, setZipDragOver] = useState(false);

  const importerRef = useRef<HTMLElement | null>(null);

  const allSeries = useMemo(
    () => channels.flatMap((c) => c.series.map((s) => ({ ...s, channelName: c.name }))),
    [channels],
  );
  const selectedImportSeries = useMemo(
    () => allSeries.find((s) => s.id === importSeriesId) ?? allSeries[0] ?? null,
    [allSeries, importSeriesId],
  );

  useEffect(() => {
    if (!importSeriesId && allSeries[0]?.id) {
      setImportSeriesId(allSeries[0].id);
    }
  }, [allSeries, importSeriesId]);

  const geminiConfigured = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );
  const extConnected = Boolean(extensionStatus?.connected && !extensionStatus?.stale);
  const extArmed = Boolean(extConnected && extensionStatus?.armedState?.armed);
  const allowedDownloadsDir =
    extensionStatus?.allowedDownloadsDir || settings?.allowedDownloadsDir || 'Downloads';

  const queryRunId = route.params.get('runId');
  const appliedQueryRunIdRef = useRef<string | null>(null);
  const selectedRunKeyRef = useRef<string>('');
  selectedRunKeyRef.current = selectedRunKey;
  const editingFlagRef = useRef<boolean>(false);
  editingFlagRef.current = Boolean(editingShotId || showAddShotForm);

  const loadBridgeData = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setLoading(true);
      try {
        const [items, inboxStatus] = await Promise.all([
          api.getBridgeQueue(),
          api.getBridgeInbox().catch(() => null),
          refreshExtensionStatus(),
        ]);
        setQueue(items);
        setInbox(inboxStatus);
        await refreshBridgeQueue();

        const currentKey = selectedRunKeyRef.current;
        const currentStillExists =
          Boolean(currentKey) && items.some((i) => `${i.runId}:${i.nodeId}` === currentKey);

        if (queryRunId && appliedQueryRunIdRef.current !== queryRunId) {
          const match = items.find((i) => i.runId === queryRunId);
          if (match) {
            appliedQueryRunIdRef.current = queryRunId;
            setSelectedRunKey(`${match.runId}:${match.nodeId}`);
          } else if (!currentStillExists && items.length > 0) {
            setSelectedRunKey(`${items[0]!.runId}:${items[0]!.nodeId}`);
          }
        } else if (!currentStillExists && items.length > 0) {
          setSelectedRunKey(`${items[0]!.runId}:${items[0]!.nodeId}`);
        }
      } catch (err) {
        if (!silent) {
          pushToast({
            tone: 'error',
            title: 'Không thể tải hàng đợi Flow Bridge',
            description: err instanceof Error ? err.message : 'Lỗi kết nối /api/bridge/queue.',
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [pushToast, queryRunId, refreshBridgeQueue, refreshExtensionStatus],
  );

  // Initial load & react immediately whenever ?runId=... changes
  useEffect(() => {
    void loadBridgeData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryRunId]);

  // Real-time Web-UI Bridge SSE (/api/bridge/stream) replacing 5s polling loop!
  useEffect(() => {
    let debounceTimer: number | null = null;

    const scheduleSilentRefresh = (): void => {
      if (editingFlagRef.current) return;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (!editingFlagRef.current) {
          void loadBridgeData(true);
        }
      }, 150);
    };

    const handle = subscribeBridgeStream(
      (evt) => {
        if (evt.type === 'heartbeat' || evt.type === 'connected') return;
        scheduleSilentRefresh();
      },
      {
        onStatusChange: (connected) => setBridgeSseLive(connected),
      },
    );

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      handle.close();
    };
  }, [loadBridgeData]);

  const activeItem: BridgeQueueItem | null = useMemo(() => {
    if (selectedRunKey) {
      const exact = queue.find((i) => `${i.runId}:${i.nodeId}` === selectedRunKey);
      if (exact) return exact;
    }
    if (queryRunId && appliedQueryRunIdRef.current !== queryRunId) {
      const qMatch = queue.find((i) => i.runId === queryRunId);
      if (qMatch) return qMatch;
    }
    return queue[0] ?? null;
  }, [queue, selectedRunKey, queryRunId]);

  const activeItemKey = activeItem ? `${activeItem.runId}:${activeItem.nodeId}` : '';

  useEffect(() => {
    setConfirmIncompleteMaster(false);
  }, [activeItemKey]);

  useEffect(() => {
    if (!activeItem) {
      setSelectedShotId('');
      setEditingShotId(null);
      return;
    }
    if (!activeItem.shots.some((s) => s.id === selectedShotId)) {
      setSelectedShotId(activeItem.shots[0]?.id ?? '');
      setEditingShotId(null);
    }
  }, [activeItem, selectedShotId]);

  const activeShot: BridgeShot | null = useMemo(
    () => activeItem?.shots.find((s) => s.id === selectedShotId) ?? activeItem?.shots[0] ?? null,
    [activeItem, selectedShotId],
  );

  // Active Take resolves: explicitly picked take -> selectedTakeId (Winner) -> latest non-rejected -> latest take
  const activeTake: BridgeTake | null = useMemo(() => {
    if (!activeShot || activeShot.takes.length === 0) return null;
    if (selectedTakeId) {
      const exact = activeShot.takes.find((t) => t.id === selectedTakeId);
      if (exact) return exact;
    }
    if (activeShot.selectedTakeId) {
      const winner = activeShot.takes.find((t) => t.id === activeShot.selectedTakeId);
      if (winner) return winner;
    }
    const nonRejected = [...activeShot.takes].reverse().find((t) => t.status !== 'rejected');
    return nonRejected ?? activeShot.takes[activeShot.takes.length - 1] ?? null;
  }, [activeShot, selectedTakeId]);

  useEffect(() => {
    if (!activeShot) {
      setSelectedTakeId('');
      return;
    }
    if (!activeShot.takes.some((t) => t.id === selectedTakeId)) {
      const nextDefault =
        activeShot.takes.find((t) => t.id === activeShot.selectedTakeId)?.id ??
        [...activeShot.takes].reverse().find((t) => t.status !== 'rejected')?.id ??
        activeShot.takes[activeShot.takes.length - 1]?.id ??
        '';
      setSelectedTakeId(nextDefault);
    }
  }, [activeShot, selectedTakeId]);

  // Map ingredient IDs -> real metadata + thumbnails
  const ingredientsById = useMemo(() => {
    const map = new Map<string, BridgeQueueIngredient>();
    for (const ing of activeItem?.ingredients ?? []) {
      map.set(ing.id, ing);
    }
    return map;
  }, [activeItem?.ingredients]);

  // Shot completion progress metrics for the active run (ignores rejected-only shots!)
  const shotStats = useMemo(() => {
    const shots = activeItem?.shots ?? [];
    const total = shots.length;
    const withClip = shots.filter(
      (s) =>
        (s.selectedTakeId && s.takes.some((t) => t.id === s.selectedTakeId)) ||
        s.takes.some((t) => t.status !== 'rejected'),
    ).length;
    const approved = shots.filter(
      (s) => s.status === 'approved' || Boolean(s.selectedTakeId),
    ).length;
    return {
      total,
      withClip,
      approved,
      missingClips: Math.max(0, total - withClip),
    };
  }, [activeItem?.shots]);

  const isGate3PostStitch = Boolean(
    activeItem &&
      activeItem.nodeType === 'human_approval_gate' &&
      (activeItem.episodeMasterVideoUrl ||
        activeItem.episodeBurnedMasterVideoUrl ||
        activeItem.caseId === 'C1' ||
        activeItem.caseId === 'C6' ||
        activeItem.nodeId.toLowerCase().includes('gate3') ||
        activeItem.nodeId.toLowerCase().includes('g3')),
  );

  const startEditShot = (shot: BridgeShot): void => {
    setEditingShotId(shot.id);
    setEditPrompt(shot.promptDna.compiledPrompt);
    setEditNarrationVi(shot.narrationVi ?? '');
    setEditTransition(shot.transitionType ?? 'cut');
    setEditCamera(shot.cameraMovement);
    setEditDuration(shot.durationSec);
    setEditFlowMode(shot.operationMode);
    setEditRefIds(shot.referenceAssetIds);
  };

  const handleSaveShot = async (): Promise<void> => {
    if (!activeShot) return;
    setSavingShot(true);
    try {
      const cleanedPrompt = sanitizeFlowPrompt(editPrompt);
      await api.updateShot(activeShot.id, {
        compiledPrompt: cleanedPrompt || editPrompt.trim(),
        narrationVi: editNarrationVi.trim(),
        subtitleText: editNarrationVi.trim(),
        transitionType: editTransition,
        cameraMovement: editCamera,
        durationSec: editDuration,
        operationMode: editFlowMode,
        referenceAssetIds: editRefIds,
      });
      setEditingShotId(null);
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title: `Đã cập nhật Shot ${activeShot.shotCode}`,
        description: 'Prompt & lời dẫn tiếng Việt đã đồng bộ sang Side-Panel và NLE Finishing.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu thay đổi Shot thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setSavingShot(false);
    }
  };

  const handleCreateShot = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeItem?.episodeId || !newShotPrompt.trim()) return;
    setAddingShot(true);
    try {
      const nextIdx = activeItem.shots.length;
      const defaultCode =
        newShotCode.trim() || `SH${String(nextIdx + 1).padStart(2, '0')}`;
      const created = await api.createEpisodeShot(activeItem.episodeId, {
        shotCode: defaultCode,
        shotIndex: nextIdx,
        operationMode: newShotMode,
        modelId: 'google-flow-ui-manual',
        aspectRatio: activeShot?.aspectRatio ?? '9:16',
        resolution: '720p',
        durationSec: newShotDuration,
        audioMode: activeShot?.audioMode ?? 'voiceover_first',
        cameraMovement: newShotCamera,
        referenceAssetIds: [],
        narrationVi: newShotNarrationVi.trim() || undefined,
        subtitleText: newShotNarrationVi.trim() || undefined,
        centerSafeFraming: true,
        productPlateLocked: activeItem.caseId === 'C3',
        subject: '',
        action: '',
        environment: '',
        lighting: 'cinematic key lighting',
        styleToken: '35mm cinematic realism',
        negativePrompt: 'watermark, distorted text, morphing limbs',
        compiledPrompt: sanitizeFlowPrompt(newShotPrompt),
      });
      setShowAddShotForm(false);
      setNewShotCode('');
      setNewShotNarrationVi('');
      setNewShotPrompt('');
      await loadBridgeData(false);
      setSelectedShotId(created.id);
      pushToast({
        tone: 'success',
        title: `Đã thêm Shot ${created.shotCode}`,
        description: 'Shot mới đã xuất hiện trong danh sách và Chrome Side-Panel.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Thêm Shot mới thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setAddingShot(false);
    }
  };

  const handleDeleteShot = async (shot: BridgeShot): Promise<void> => {
    setDeletingShotId(shot.id);
    try {
      await api.deleteShot(shot.id);
      if (editingShotId === shot.id) setEditingShotId(null);
      await loadBridgeData(false);
      pushToast({ tone: 'info', title: `Đã xóa Shot ${shot.shotCode}` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xóa Shot thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setDeletingShotId(null);
    }
  };

  const handleDownloadPack = async (): Promise<void> => {
    if (!activeItem) return;
    try {
      await api.downloadFlowProductionPack(activeItem.runId);
      pushToast({
        tone: 'success',
        title: 'Đã tải FlowProductionPack.zip',
        description: 'Gồm manifest.json, shotlist.csv, thư mục prompts/ và ingredients/.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tải FlowProductionPack.zip thất bại',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleGenerateSampleTake = async (): Promise<void> => {
    if (!activeItem) return;
    setGeneratingSample(true);
    try {
      const res = await api.generateSampleTake(activeItem.runId, activeShot?.id);
      setSelectedTakeId(res.take.id);
      await loadBridgeData(false);
      pushToast({
        tone: 'info',
        title: `FFmpeg local đã tạo Take v${res.take.takeNumber} & tách last_frame.png`,
        description: res.message ?? 'Sẵn sàng so sánh A/B, cắt Warp Trim và kiểm định 3-Frame QA.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo clip mẫu FFmpeg thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra FFmpeg local.',
      });
    } finally {
      setGeneratingSample(false);
    }
  };

  const handleUploadTakeFile = async (file: File): Promise<void> => {
    if (!activeItem) return;
    setUploadingTake(true);
    try {
      const res = await api.uploadBridgeTake(activeItem.runId, file, activeShot?.id);
      setSelectedTakeId(res.take.id);
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title: `Đã nạp ${file.name} (Take v${res.take.takeNumber})`,
        description: 'FFmpeg đã tự động đo ffprobe metadata và tách last_frame.png.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Upload clip Take thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setUploadingTake(false);
    }
  };

  // Approve THIS Shot (and mark activeTake as selected Winner) & auto-advance to next unapproved shot
  const handleApproveCurrentShot = async (): Promise<void> => {
    if (!activeTake || !activeItem) return;
    setApprovingShot(true);
    try {
      await api.selectTake(activeTake.id);
      await api.approveTake(activeTake.id, directorNotes);
      const nextUnapproved = activeItem.shots.find(
        (s) => s.id !== activeShot?.id && s.status !== 'approved',
      );
      await loadBridgeData(false);
      if (nextUnapproved) {
        setSelectedShotId(nextUnapproved.id);
      }
      pushToast({
        tone: 'success',
        title: `Đã duyệt Shot ${activeShot?.shotCode ?? ''} (Winner: v${activeTake.takeNumber})!`,
        description: nextUnapproved
          ? `Tự động chuyển sang ${nextUnapproved.shotCode} tiếp theo.`
          : 'Tất cả shot đã sẵn sàng! Bạn có thể sang tab Hậu Kỳ NLE hoặc bấm "Hoàn tất & Ghép MasterVideo".',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Duyệt Shot thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setApprovingShot(false);
    }
  };

  const handleTriggerReroll = async (): Promise<void> => {
    if (!activeTake) return;
    setRerolling(true);
    try {
      await api.rerollTake(
        activeTake.id,
        directorNotes || `Đạo diễn yêu cầu tạo lại take v${activeTake.takeNumber + 1}`,
      );
      await loadBridgeData(false);
      pushToast({
        tone: 'warning',
        title: `Đã đánh dấu loại Take v${activeTake.takeNumber} & mở Re-roll (v${activeTake.takeNumber + 1})`,
        description: 'Tạo take mới trên Google Flow hoặc mở tab Vision QA để dùng Surgical Retake Prompt.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Trigger Re-roll thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setRerolling(false);
    }
  };

  // Finish Gate & Resume DAG to assemble MasterVideo or Publish Sign-off
  const handleFinishAndAssembleMaster = async (): Promise<void> => {
    if (!activeItem) return;
    if (
      activeItem.nodeType === 'flow_bridge_handoff' &&
      shotStats.missingClips > 0 &&
      !confirmIncompleteMaster
    ) {
      setConfirmIncompleteMaster(true);
      pushToast({
        tone: 'warning',
        title: `Còn ${shotStats.missingClips}/${shotStats.total} shot chưa có clip hợp lệ`,
        description:
          'Bấm "Vẫn Hoàn Tất & Ghép Master Ngay" nếu bạn chắc chắn muốn tiếp tục, hoặc nạp thêm clip từ Google Flow.',
      });
      return;
    }

    setResuming(true);
    setConfirmIncompleteMaster(false);
    try {
      if (
        activeItem.nodeType === 'flow_bridge_handoff' &&
        activeTake &&
        activeTake.status !== 'approved' &&
        activeTake.status !== 'rejected'
      ) {
        await api.approveTake(activeTake.id, directorNotes);
      }
      const res = await api.resumeRun(activeItem.runId, {
        nodeId: activeItem.nodeId,
        decision: 'approved',
        reviewer: 'Director QA',
        notes:
          directorNotes ||
          (activeItem.nodeType === 'human_approval_gate'
            ? 'Đạo diễn ký duyệt Gate 3 hoàn tất phát hành tại /bridge'
            : 'Đã duyệt các Shot & ghép MasterVideo tại /bridge'),
        checkedItems: checkedChecklist,
      });
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title:
          activeItem.nodeType === 'human_approval_gate'
            ? 'Đã ký duyệt Gate & Hoàn tất Tập phim!'
            : 'Đã hoàn tất duyệt & Ghép MasterVideo!',
        description: `Trạng thái Run hiện tại: ${res.run.status}. Kiểm tra MasterVideo & PublishKit tại /distribution.`,
      });
      if (res.run.status === 'completed') {
        navigateTo('/distribution');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Hoàn tất & tiếp tục DAG thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setResuming(false);
    }
  };

  const buildImportTargetOpts = () => ({
    seriesId: selectedImportSeries?.id || undefined,
    episodeId: importEpisodeId || undefined,
    createNewEpisodeTitle:
      !importEpisodeId && importNewEpisodeTitle.trim() ? importNewEpisodeTitle.trim() : undefined,
  });

  const handleImportTakeoutZipFile = async (file: File): Promise<void> => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      pushToast({
        tone: 'warning',
        title: 'Chỉ hỗ trợ tệp nén .zip Google Takeout',
        description: 'Vui lòng chọn tệp .zip xuất từ Google Takeout hoặc chuyển sang tab Chọn thư mục clip.',
      });
      return;
    }
    if (file.size > MAX_TAKEOUT_ZIP_BYTES) {
      pushToast({
        tone: 'warning',
        title: 'Tệp Takeout ZIP vượt quá giới hạn 250 MB',
        description:
          'Hãy giải nén tệp ZIP này trên máy rồi chuyển sang tab "Chọn thư mục clip" hoặc "Quét thư mục cục bộ".',
      });
      return;
    }
    setImporting(true);
    try {
      const res = await api.importTakeoutZip(file, buildImportTargetOpts());
      setImportResult(res);
      await Promise.all([refreshChannels(), loadBridgeData(false)]);
      pushToast({
        tone: 'success',
        title: `Đã nhập ${res.totalClipsImported} clip từ Google Takeout ZIP`,
        description: `Tập: ${res.episodeTitle} · ${res.importedBibleAssetsCount} ảnh Bible · Đã trích last_frame.png bằng FFmpeg.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Nhập Google Takeout ZIP thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra cấu trúc ZIP hợp lệ.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleImportSelectedClips = async (): Promise<void> => {
    if (selectedClipFiles.length === 0) return;
    setImporting(true);
    try {
      const res = await api.importUploadedClips(selectedClipFiles, buildImportTargetOpts());
      setImportResult(res);
      setSelectedClipFiles([]);
      await Promise.all([refreshChannels(), loadBridgeData(false)]);
      pushToast({
        tone: 'success',
        title: `Đã nhập ${res.totalClipsImported} clip Google Flow từ thư mục máy`,
        description: `Tập: ${res.episodeTitle} · FFmpeg đã đo ffprobe và tách last_frame.png.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Nhập thư mục clip thất bại',
        description: err instanceof Error ? err.message : 'Vui lòng kiểm tra định dạng clip (.mp4/.webm/.mov).',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleImportLocalFolder = async (): Promise<void> => {
    const trimmed = localFolderPath.trim();
    if (!trimmed) return;
    setImporting(true);
    try {
      const res = await api.importLocalFolder({
        folderPath: trimmed,
        ...buildImportTargetOpts(),
      });
      setImportResult(res);
      await Promise.all([refreshChannels(), loadBridgeData(false)]);
      pushToast({
        tone: 'success',
        title: `Đã quét & nhập ${res.totalClipsImported} clip từ thư mục cục bộ`,
        description: `Tập: ${res.episodeTitle} · Đã tự động trích last_frame.png và nạp vào SQLite.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Quét thư mục cục bộ bị từ chối hoặc thất bại',
        description:
          err instanceof Error
            ? err.message
            : 'Chỉ cho phép quét data/flow-inbox, data/imports hoặc thư mục Downloads đã cấp phép trong /settings.',
      });
    } finally {
      setImporting(false);
    }
  };

  const toggleCheck = (key: string): void => {
    setCheckedChecklist((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
    );
  };

  const editPromptLeaks = editingShotId ? findPromptJargonLeaks(editPrompt) : [];
  const startFramePreviewSrc = activeShot
    ? resolveArtifactUrl(activeShot.startFrameUrl || activeShot.previousLastFrameUrl || '')
    : '';
  const startFrameIsHeroAnchor = Boolean(activeShot?.startFrameUrl);
  const refCapVeo = activeItem?.refCapVeo ?? 3;
  const refCapOmni = activeItem?.refCapOmni ?? 6;

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Top Chrome Extension Pairing + Real-Time Web-UI Bridge SSE Bar */}
      <section className={extConnected ? 'border-beam p-5' : 'glass-card p-5'}>
        <div className="relative z-[2] flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border ${
                extConnected
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
              }`}
            >
              <Puzzle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-2 font-display text-lg font-bold text-[#0F172A]">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      extConnected
                        ? 'pulse-dot-green bg-[#10B981]'
                        : 'pulse-dot-orange bg-[#FF5A1F]'
                    }`}
                  />
                  {extConnected
                    ? 'Chrome Side-Panel Extension · Đã ghép nối'
                    : 'Chrome Side-Panel Extension · Chưa kết nối'}
                </span>

                {/* Real-Time Bridge SSE Indicator */}
                <span
                  className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold ${
                    bridgeSseLive
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" />
                  <span>{bridgeSseLive ? 'SSE Trực Tuyến' : 'SSE Đang kết nối...'}</span>
                </span>

                {extArmed && (
                  <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                    <span className="h-2 w-2 rounded-full bg-white" />
                    Armed: {extensionStatus?.armedState?.shotCode ?? 'Shot'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[14.5px] leading-snug text-[#475569]">
                {extConnected
                  ? `An toàn ToS 100% — Đồng bộ SSE tức thì (/api/bridge/stream) khi Extension bắt clip .mp4 vào (${allowedDownloadsDir}).`
                  : 'Cài tiện ích Chrome MV3 tại d:\\google-flow\\extension và dán Pairing Token trong /settings để điền Prompt 1 chạm & tự bắt clip tức thì.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href="https://flow.google/"
              target="_blank"
              rel="noreferrer"
              className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
            >
              <span>Mở Google Flow</span>
              <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
            >
              <Settings className="h-4 w-4 text-[#EA580C]" />
              <span>{extConnected ? 'Quản lý Token' : 'Ghép nối Token (/settings)'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Full-Width Grid: Left 4-col Queue & Manual Watch-Folder | Right 8-col Flow Bridge + NLE Studio */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Column: Paused Human Runs Inbox */}
        <section className="glass-card flex flex-col space-y-5 p-6 xl:col-span-4">
          <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Clapperboard className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                  Hàng Đợi Google Flow (
                  <span className="font-mono text-[#C2410C] tabular-nums">{queue.length}</span>)
                </h2>
                <p className="mt-0.5 text-[14px] text-[#475569]">
                  Cập nhật tức thì qua SSE khi có clip hoặc Retake
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadBridgeData(false)}
              className="btn-secondary min-h-[40px] shrink-0 px-3 py-2"
              title="Làm mới hàng đợi thủ công"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/75 p-7 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-[#10B981]" />
              <div className="mt-3 font-display text-[1.125rem] font-bold text-[#0F172A]">
                Chưa có phiên nào đang chờ Google Flow
              </div>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#475569]">
                Mở <strong className="font-mono text-[#C2410C]">AI Tạo Phim (/autopilot)</strong> để tạo kịch bản &amp; đẩy thẳng sang đây trong 1 chạm, hoặc chạy từ{' '}
                <strong className="font-mono text-[#0F172A]">/studio</strong>.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => navigateTo('/autopilot')}
                  className="btn-primary min-h-[42px] px-4 py-2 text-[14.5px]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Mở AI Tạo Phim</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('/studio')}
                  className="btn-secondary min-h-[42px] px-4 py-2 text-[14.5px]"
                >
                  Mở Flow Studio
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {queue.map((item) => {
                const key = `${item.runId}:${item.nodeId}`;
                const active = activeItem && `${activeItem.runId}:${activeItem.nodeId}` === key;
                const clipsCount = item.shots.filter(
                  (s) =>
                    Boolean(s.selectedTakeId) || s.takes.some((t) => t.status !== 'rejected'),
                ).length;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      appliedQueryRunIdRef.current = queryRunId ?? item.runId;
                      setSelectedRunKey(key);
                    }}
                    className={`w-full cursor-pointer rounded-[12px] border p-4 text-left transition-all ${
                      active
                        ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 shadow-[inset_3px_0_0_#FF5A1F] ring-1 ring-[#FF5A1F]/20'
                        : 'border-[#E2E8F0] bg-white/80 hover:border-[#FDBA74] hover:bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                        {item.caseId} ·{' '}
                        {item.nodeType === 'flow_bridge_handoff' ? 'GOOGLE FLOW' : 'HUMAN GATE'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {item.n8nWaiting && (
                          <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
                            <Webhook className="h-3.5 w-3.5" />
                            n8n Wait
                          </span>
                        )}
                        <span className="font-mono text-[13px] font-bold text-[#047857] tabular-nums">
                          {clipsCount}/{item.shots.length} clip
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 truncate font-display text-[1.0625rem] font-bold text-[#0F172A]">
                      {item.workflowName}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[14px] text-[#475569]">
                      <span className="truncate">{item.episodeTitle ?? `Node: ${item.nodeId}`}</span>
                      {item.branchRole && item.branchRole !== 'main' && (
                        <span className="rounded-[5px] border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#0369A1]">
                          {item.branchRole}
                        </span>
                      )}
                      {item.flowMode && (
                        <span className="rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[13px] font-semibold text-[#C2410C]">
                          {FLOW_MODE_LABELS[item.flowMode] ?? item.flowMode}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Honest Local Inbox Folder Panel (Replaces misleading fake "ACTIVE 750ms") */}
          <div className="mt-auto rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 text-[14.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                <FolderSearch className="h-5 w-5 text-[#EA580C]" />
                Thư Mục Cục Bộ (Flow Inbox)
              </span>
              <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#475569]">
                Quét thư mục thủ công
              </span>
            </div>
            <div className="mt-2 truncate font-mono text-sm font-semibold text-[#C2410C]">
              {inbox?.watchFolderPath ?? 'data/flow-inbox/'}
            </div>
            <div className="mt-1.5 text-[14px] text-[#475569]">
              Bỏ qua tệp tải dở:{' '}
              <span className="font-mono text-[13.5px] font-medium text-[#0F172A]">
                {(inbox?.ignoredExtensions ?? ['.crdownload', '.part', '.tmp']).join(', ')}
              </span>
            </div>
            {inbox && inbox.recentFiles.length > 0 && (
              <div className="mt-3 divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] pt-2">
                {inbox.recentFiles.slice(0, 4).map((f) => (
                  <div
                    key={f.name}
                    className="flex items-center justify-between py-1.5 font-mono text-[13.5px] text-[#0F172A] tabular-nums"
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 font-semibold text-[#475569]">
                      {Math.round(f.sizeBytes / 1024)} KB
                    </span>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setShowImporter(true);
                setImporterTab('local_folder');
                window.setTimeout(() => {
                  importerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 80);
              }}
              className="btn-secondary mt-3 min-h-[38px] w-full text-[13.5px]"
            >
              <FolderSearch className="h-4 w-4 text-[#EA580C]" />
              <span>Quét thư mục thủ công ngay</span>
            </button>
          </div>
        </section>

        {/* Right Column: Active Run Header + Gate 3 Banner + Shot Selector/Prompt + 3-Tab Tier-1 Studio */}
        <div className="space-y-6 xl:col-span-8">
          {activeItem ? (
            <>
              {/* C1/C6 Gate 3 Post-Stitch UX Banner */}
              {isGate3PostStitch && (
                <section className="border-beam p-5">
                  <div className="relative z-[2] flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                        <CheckCircle2 className="h-6 w-6" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                            GATE 3 · CHỜ KÝ DUYỆT PHÁT HÀNH
                          </span>
                          <span className="font-mono text-[13px] font-semibold text-[#C2410C]">
                            {activeItem.caseId} · {activeItem.nodeId}
                          </span>
                        </div>
                        <h3 className="mt-1 font-display text-lg font-bold text-[#0F172A]">
                          MasterVideo.mp4 đã được FFmpeg ghép xong — đang chờ Đạo diễn ký duyệt cuối!
                        </h3>
                        <p className="mt-1 text-[14.5px] leading-relaxed text-[#475569]">
                          Bạn có thể xem lại video hoặc tinh chỉnh giọng đọc / phụ đề .ass ở tab{' '}
                          <strong>Hậu Kỳ NLE</strong>, sau đó bấm{' '}
                          <strong>&ldquo;Phê Duyệt Gate &amp; Hoàn Tất&rdquo;</strong> ở thanh cuối trang để lưu sổ cái State[N] và xuất PublishKit sang /distribution.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('nle_finishing')}
                        className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14px]"
                      >
                        <Film className="h-4 w-4 text-[#EA580C]" />
                        <span>Xem MasterVideo ở Hậu Kỳ NLE</span>
                      </button>
                      <button
                        type="button"
                        disabled={resuming}
                        onClick={() => void handleFinishAndAssembleMaster()}
                        className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14px]"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>
                          {resuming ? 'Đang ký duyệt...' : 'Ký Duyệt Gate 3 Ngay'}
                        </span>
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Active Run & Editable Shotlist Card */}
              <section className="glass-card space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1 font-mono text-sm font-bold text-[#C2410C]">
                        PAUSED · {activeItem.nodeId}
                      </span>
                      <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                        {activeItem.workflowName}
                      </h2>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2.5 text-[14.5px]">
                      <span
                        className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13.5px] font-bold tabular-nums ${
                          shotStats.missingClips === 0 && shotStats.total > 0
                            ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                            : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                        }`}
                      >
                        {shotStats.withClip}/{shotStats.total} shots đã có clip
                      </span>
                      <span className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 font-mono text-[13.5px] font-bold text-[#0369A1] tabular-nums">
                        {shotStats.approved}/{shotStats.total} shots đã duyệt
                      </span>
                      {shotStats.missingClips > 0 && (
                        <span className="text-[14px] font-semibold text-[#C2410C]">
                          · Còn thiếu {shotStats.missingClips} clip từ Google Flow
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleDownloadPack()}
                      className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                    >
                      <Download className="h-4 w-4 text-[#EA580C]" />
                      <span>Tải FlowProductionPack.zip</span>
                    </button>
                    <a
                      href="https://flow.google/"
                      target="_blank"
                      rel="noreferrer"
                      className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                    >
                      <span>Mở Google Flow</span>
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                </div>

                {/* Per-Shot Selector Tabs + Add Shot Button */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap gap-2">
                      {activeItem.shots.map((shot) => {
                        const sel = shot.id === activeShot?.id;
                        const isApproved =
                          shot.status === 'approved' || Boolean(shot.selectedTakeId);
                        const validTakes = shot.takes.filter((t) => t.status !== 'rejected').length;
                        return (
                          <button
                            key={shot.id}
                            type="button"
                            onClick={() => {
                              setSelectedShotId(shot.id);
                              setEditingShotId(null);
                            }}
                            className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] border px-3.5 py-2 font-mono text-sm font-bold tabular-nums transition-colors ${
                              sel
                                ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-sm'
                                : isApproved
                                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:border-[#10B981]'
                                  : 'border-[#E2E8F0] bg-white/85 text-[#0F172A] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                            }`}
                          >
                            {isApproved && (
                              <CheckCircle2
                                className={`h-4 w-4 ${sel ? 'text-white' : 'text-[#10B981]'}`}
                              />
                            )}
                            <span>{shot.shotCode}</span>
                            <span
                              className={`rounded-[5px] px-1.5 py-0.5 text-[13px] ${
                                sel
                                  ? 'bg-white/20 text-white'
                                  : validTakes > 0
                                    ? 'bg-[#FFF7ED] text-[#C2410C]'
                                    : 'bg-[#F1F5F9] text-[#64748B]'
                              }`}
                            >
                              {shot.takes.length} take
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {activeItem.episodeId && (
                      <button
                        type="button"
                        onClick={() => setShowAddShotForm((v) => !v)}
                        className="btn-secondary min-h-[40px] shrink-0 px-3.5 py-1.5 text-[14px]"
                      >
                        <Plus className="h-4 w-4 text-[#EA580C]" />
                        <span>Thêm Shot</span>
                      </button>
                    )}
                  </div>

                  {/* Inline Add Shot Form */}
                  {showAddShotForm && activeItem.episodeId && (
                    <form
                      onSubmit={handleCreateShot}
                      className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-white/95 p-4 shadow-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-base font-bold text-[#0F172A]">
                          Thêm Shot mới vào tập này
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAddShotForm(false)}
                          className="cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#F1F5F9]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                        <input
                          type="text"
                          value={newShotCode}
                          onChange={(e) => setNewShotCode(e.target.value)}
                          placeholder={`Mã (VD: SH${String(activeItem.shots.length + 1).padStart(2, '0')})`}
                          className="input-control min-h-[40px] font-mono text-[14px]"
                        />
                        <select
                          value={newShotMode}
                          onChange={(e) => setNewShotMode(e.target.value as ShotOperationMode)}
                          className="input-control min-h-[40px] text-[14px]"
                        >
                          {SHOT_OP_MODE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={newShotCamera}
                          onChange={(e) => setNewShotCamera(e.target.value as CameraMovement)}
                          className="input-control min-h-[40px] text-[14px]"
                        >
                          {CAMERA_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={2}
                          max={15}
                          value={newShotDuration}
                          onChange={(e) => setNewShotDuration(Number(e.target.value) || 6)}
                          placeholder="Giây"
                          className="input-control min-h-[40px] font-mono text-[14px]"
                        />
                      </div>
                      <input
                        type="text"
                        value={newShotNarrationVi}
                        onChange={(e) => setNewShotNarrationVi(e.target.value)}
                        placeholder="Lời dẫn Tiếng Việt / Phụ đề cho shot này (tùy chọn)..."
                        className="input-control w-full text-[14px]"
                      />
                      <textarea
                        rows={3}
                        required
                        value={newShotPrompt}
                        onChange={(e) => setNewShotPrompt(e.target.value)}
                        placeholder="Nhập Prompt tiếng Anh sạch gửi Google Flow..."
                        className="input-control w-full font-mono text-[14px]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAddShotForm(false)}
                          className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-[14px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={addingShot}
                          className="btn-primary min-h-[38px] px-4 py-1.5 text-[14px]"
                        >
                          {addingShot ? 'Đang thêm...' : 'Lưu Shot mới'}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Active Shot Detail & Inline Editor (includes narrationVi + startFrameUrl!) */}
                  {activeShot && (
                    <div className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/92 p-5">
                      {editingShotId === activeShot.id ? (
                        <div className="space-y-4">
                          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                            <span className="font-display text-base font-bold text-[#C2410C]">
                              Chỉnh sửa Shot {activeShot.shotCode} (đồng bộ sang Extension &amp; NLE)
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingShotId(null)}
                              className="cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#F1F5F9]"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                                Chế độ Google Flow
                              </label>
                              <select
                                value={editFlowMode}
                                onChange={(e) => setEditFlowMode(e.target.value as ShotOperationMode)}
                                className="input-control min-h-[40px] w-full text-[14px]"
                              >
                                {SHOT_OP_MODE_OPTIONS.map((o) => (
                                  <option key={o.value} value={o.value}>
                                    {o.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                                Góc máy (Camera)
                              </label>
                              <select
                                value={editCamera}
                                onChange={(e) => setEditCamera(e.target.value as CameraMovement)}
                                className="input-control min-h-[40px] w-full text-[14px]"
                              >
                                {CAMERA_OPTIONS.map((o) => (
                                  <option key={o.value} value={o.value}>
                                    {o.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                                Chuyển cảnh (Transition)
                              </label>
                              <select
                                value={editTransition}
                                onChange={(e) =>
                                  setEditTransition(e.target.value as ShotTransitionType)
                                }
                                className="input-control min-h-[40px] w-full text-[14px]"
                              >
                                {TRANSITION_OPTIONS.map((o) => (
                                  <option key={o.value} value={o.value}>
                                    {o.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                                Thời lượng (giây)
                              </label>
                              <input
                                type="number"
                                min={2}
                                max={15}
                                value={editDuration}
                                onChange={(e) => setEditDuration(Number(e.target.value) || 6)}
                                className="input-control min-h-[40px] w-full font-mono text-[14px] tabular-nums"
                              />
                            </div>
                          </div>

                          {/* Editable Vietnamese Narration (narrationVi) */}
                          <div>
                            <label className="mb-1.5 block text-[14px] font-semibold text-[#0F172A]">
                              Lời dẫn Tiếng Việt / Phụ đề (.ass &amp; TTS) cho Shot {activeShot.shotCode}
                            </label>
                            <textarea
                              rows={2}
                              value={editNarrationVi}
                              onChange={(e) => setEditNarrationVi(e.target.value)}
                              placeholder="Lời dẫn tiếng Việt đọc đè & đốt phụ đề .ass cho cảnh quay này..."
                              className="input-control w-full text-[14.5px] leading-relaxed"
                            />
                          </div>

                          <div>
                            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                              <label className="text-[14px] font-semibold text-[#0F172A]">
                                Prompt tiếng Anh gửi Google Flow
                              </label>
                              {editPromptLeaks.length === 0 ? (
                                <span className="chip-success font-mono">
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  <span>Sạch · 0 lỗi từ khóa code</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setEditPrompt(sanitizeFlowPrompt(editPrompt))}
                                  className="chip-warning cursor-pointer font-mono hover:bg-[#FEF3C7]"
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  <span>Lọc {editPromptLeaks.length} từ khóa code</span>
                                </button>
                              )}
                            </div>
                            <textarea
                              rows={4}
                              value={editPrompt}
                              onChange={(e) => setEditPrompt(e.target.value)}
                              className="input-control w-full font-mono text-[14px] leading-relaxed"
                            />
                          </div>

                          {(activeItem.ingredients ?? []).length > 0 && (
                            <div className="space-y-2">
                              <div className="text-[13.5px] font-semibold text-[#475569]">
                                Chọn ảnh Ingredients đính kèm Shot này (Veo ≤{refCapVeo} · Omni ≤{refCapOmni}):
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {(activeItem.ingredients ?? []).map((ing) => {
                                  const selected = editRefIds.includes(ing.id);
                                  const thumbUrl = resolveArtifactUrl(ing.previewUrl);
                                  return (
                                    <button
                                      key={ing.id}
                                      type="button"
                                      onClick={() =>
                                        setEditRefIds((prev) =>
                                          prev.includes(ing.id)
                                            ? prev.filter((id) => id !== ing.id)
                                            : [...prev, ing.id].slice(0, refCapOmni),
                                        )
                                      }
                                      className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-[8px] border px-2.5 py-1 text-[13.5px] font-semibold ${
                                        selected
                                          ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]'
                                          : 'border-[#E2E8F0] bg-white text-[#475569]'
                                      }`}
                                    >
                                      {thumbUrl && (
                                        <img
                                          src={thumbUrl}
                                          alt={ing.name}
                                          className="h-6 w-6 rounded-[4px] object-cover"
                                        />
                                      )}
                                      <span>{ing.name}</span>
                                      {selected && <Check className="h-3.5 w-3.5" />}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="flex justify-end gap-2.5 border-t border-[#E2E8F0] pt-3">
                            <button
                              type="button"
                              onClick={() => setEditingShotId(null)}
                              className="btn-secondary min-h-[40px] px-4 py-1.5 text-[14px]"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              disabled={savingShot}
                              onClick={() => void handleSaveShot()}
                              className="btn-primary min-h-[40px] px-4 py-1.5 text-[14px]"
                            >
                              <Save className="h-4 w-4" />
                              <span>{savingShot ? 'Đang lưu...' : 'Lưu Shot'}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Shot Read Header */}
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[13.5px] tabular-nums">
                              <span className="text-base font-bold text-[#C2410C]">
                                {activeShot.shotCode}
                              </span>
                              <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-semibold text-[#0F172A]">
                                {activeShot.aspectRatio} · {activeShot.resolution} · {activeShot.durationSec}s
                              </span>
                              <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 font-sans text-[13px] font-semibold text-[#C2410C]">
                                {cameraMovementToPhrase(activeShot.cameraMovement)}
                              </span>
                              {findPromptJargonLeaks(activeShot.promptDna.compiledPrompt).length === 0 && (
                                <span className="chip-success font-mono">
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  <span>Prompt sạch</span>
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => startEditShot(activeShot)}
                                className="btn-secondary min-h-[38px] px-3 py-1.5 text-[14px]"
                              >
                                <Pencil className="h-4 w-4 text-[#EA580C]" />
                                <span>Sửa Shot</span>
                              </button>
                              <button
                                type="button"
                                disabled={deletingShotId === activeShot.id}
                                onClick={() => void handleDeleteShot(activeShot)}
                                title="Xóa Shot này"
                                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[#DC2626] transition-colors hover:bg-[#FEE2E2] disabled:opacity-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(
                                    activeShot.promptDna.compiledPrompt,
                                  );
                                  setCopiedShotId(activeShot.id);
                                  pushToast({
                                    tone: 'success',
                                    title: `Đã copy Prompt của ${activeShot.shotCode}`,
                                  });
                                  window.setTimeout(() => setCopiedShotId(null), 1600);
                                }}
                                className="btn-primary min-h-[38px] shrink-0 whitespace-nowrap px-3.5 py-1.5 text-[14px]"
                              >
                                {copiedShotId === activeShot.id ? (
                                  <Check className="h-4 w-4" />
                                ) : (
                                  <Copy className="h-4 w-4" />
                                )}
                                <span>
                                  {copiedShotId === activeShot.id ? 'Đã Copy' : 'Copy Prompt'}
                                </span>
                              </button>
                            </div>
                          </div>

                          {/* Shot Vietnamese Narration (if present) */}
                          {(activeShot.narrationVi || activeShot.subtitleText) && (
                            <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF]/75 px-4 py-3 text-[14.5px] leading-relaxed text-[#0F172A]">
                              <span className="mr-2 font-mono text-[13px] font-bold text-[#0369A1]">
                                LỜI DẪN VI:
                              </span>
                              <span>{activeShot.narrationVi || activeShot.subtitleText}</span>
                            </div>
                          )}

                          {/* Compiled Prompt + Optional Start Frame / Ep N Hero Frame Thumbnail */}
                          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                            <p
                              className={`rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 font-mono text-[14px] leading-relaxed text-[#0F172A] ${
                                startFramePreviewSrc ? 'lg:col-span-8' : 'lg:col-span-12'
                              }`}
                            >
                              {activeShot.promptDna.compiledPrompt}
                            </p>

                            {startFramePreviewSrc && (
                              <div className="flex flex-col justify-between rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/65 p-3 lg:col-span-4">
                                <div className="flex items-center justify-between gap-2 text-[13px] font-bold text-[#047857]">
                                  <span>
                                    {startFrameIsHeroAnchor
                                      ? 'Start Frame · Hero Frame Tập N'
                                      : 'Start Frame · Last Frame Shot Trước'}
                                  </span>
                                </div>
                                <img
                                  src={startFramePreviewSrc}
                                  alt="Start Frame Anchor"
                                  className="mt-2 h-28 w-full rounded-[8px] border border-[#A7F3D0] bg-[#0F172A] object-contain"
                                />
                                <a
                                  href={startFramePreviewSrc}
                                  download={`${activeShot.shotCode}-start-frame.png`}
                                  className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-[7px] border border-[#A7F3D0] bg-white px-2.5 py-1 text-[13px] font-bold text-[#047857] hover:bg-[#ECFDF5]"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  <span>Lưu PNG Khung Đầu</span>
                                </a>
                              </div>
                            )}
                          </div>

                          {/* Real Ingredient Thumbnails + Ref Cap Info */}
                          <div className="space-y-2.5 border-t border-[#E2E8F0] pt-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-[#0F172A]">
                                  Ảnh Nhân Vật &amp; Bối Cảnh (Ingredients):
                                </span>
                                <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#475569] tabular-nums">
                                  Veo ≤{refCapVeo} · Omni ≤{refCapOmni}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => navigateTo('/bible')}
                                className="cursor-pointer text-[13.5px] font-semibold text-[#C2410C] hover:underline"
                              >
                                Quản lý / Tải thêm ảnh ở Visual Bible →
                              </button>
                            </div>

                            {activeShot.referenceAssetIds.length === 0 &&
                            (activeItem.ingredients ?? []).length === 0 ? (
                              <div className="rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-[14px] text-[#475569]">
                                Shot này chưa gắn ảnh tham chiếu. Bấm <strong>Sửa Shot</strong> để chọn hoặc tải ảnh nhân vật trong <strong>Visual Bible</strong>.
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                                {(activeShot.referenceAssetIds.length > 0
                                  ? activeShot.referenceAssetIds.map(
                                      (refId) =>
                                        ingredientsById.get(refId) ?? {
                                          id: refId,
                                          name: refId,
                                          assetType: 'character',
                                          roleTag: 'Tài sản',
                                          previewUrl: '',
                                          promptToken: '',
                                          isShotReferenced: true,
                                        },
                                    )
                                  : (activeItem.ingredients ?? []).slice(0, refCapOmni)
                                ).map((ing) => {
                                  const thumbUrl = resolveArtifactUrl(ing.previewUrl);
                                  const typeLabel =
                                    ASSET_TYPE_SHORT_VI[ing.assetType] ?? ing.assetType;
                                  const isShotRef =
                                    ing.isShotReferenced ??
                                    activeShot.referenceAssetIds.includes(ing.id);
                                  return (
                                    <div
                                      key={ing.id}
                                      className="flex items-center gap-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-2.5"
                                    >
                                      {thumbUrl ? (
                                        <img
                                          src={thumbUrl}
                                          alt={ing.name}
                                          className="h-12 w-12 shrink-0 rounded-[8px] border border-[#FED7AA] bg-white object-cover"
                                        />
                                      ) : (
                                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] border border-dashed border-[#FDBA74] bg-white text-[#EA580C]">
                                          <ImageIcon className="h-5 w-5" />
                                        </div>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="truncate text-[14px] font-bold text-[#0F172A]">
                                          {ing.name}
                                        </div>
                                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-[#475569]">
                                          <span className="rounded-[5px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">
                                            {typeLabel}
                                          </span>
                                          <span
                                            className={`rounded-[5px] border px-1.5 py-0.5 font-mono text-[13px] font-semibold ${
                                              isShotRef
                                                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                                : 'border-[#E2E8F0] bg-white text-[#64748B]'
                                            }`}
                                          >
                                            {isShotRef ? 'Shot Ref' : 'Bible'}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Take Ingest Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleUploadTakeFile(file);
                  }}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-[12px] border-2 border-dashed p-5 transition-colors ${
                    dragOver
                      ? 'border-[#FF5A1F] bg-[#FFF7ED]'
                      : 'border-[#CBD5E1] bg-white/85'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[15.5px] font-bold text-[#0F172A]">
                      Nạp Clip MP4 tải từ Google Flow cho {activeShot?.shotCode ?? 'Shot hiện tại'}
                    </div>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-[#475569]">
                      Chrome Extension tự động bắt clip qua SSE — hoặc kéo-thả / chọn tệp{' '}
                      <code className="font-mono font-semibold text-[#0F172A]">.mp4</code> tại đây (hỗ trợ nạp nhiều take v1, v2, v3 để so sánh A/B).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="btn-primary min-h-[44px] shrink-0 cursor-pointer whitespace-nowrap px-4 py-2.5 text-[14.5px]">
                      <Upload className="h-4 w-4" />
                      <span>{uploadingTake ? 'Đang tải lên...' : 'Chọn file MP4 từ Google Flow'}</span>
                      <input
                        type="file"
                        accept="video/mp4,video/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadTakeFile(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={generatingSample}
                      onClick={() => void handleGenerateSampleTake()}
                      title="Tạo clip mẫu FFmpeg local để kiểm thử So Sánh A/B, Trim & NLE Finishing"
                      className="btn-ghost min-h-[42px] shrink-0 whitespace-nowrap border border-[#E2E8F0] px-3.5 py-2 text-[13.5px] text-[#475569]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>
                        {generatingSample ? 'Đang tạo mẫu...' : 'Test thử bằng clip FFmpeg'}
                      </span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Tier-1 3-Tab Studio Workspace: Multi-Take A/B & Trim | 3-Frame Vision QA & Retake | NLE Finishing */}
              <section className="glass-card space-y-5 p-6">
                {/* Clean 3-Tab Switcher (Zero Overlap 1024px..1920px) */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                  <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-1">
                    {(
                      [
                        {
                          id: 'takes' as WorkspaceTab,
                          label: `1. So Sánh Take & Cắt Lỗi AI (${activeShot?.takes.length ?? 0})`,
                          icon: Columns2,
                        },
                        {
                          id: 'vision_qa' as WorkspaceTab,
                          label: '2. Kiểm Định 3-Frame QA & Retake',
                          icon: Eye,
                        },
                        {
                          id: 'nle_finishing' as WorkspaceTab,
                          label: '3. Hậu Kỳ NLE · TTS & MasterVideo',
                          icon: Sliders,
                        },
                      ] as const
                    ).map((t) => {
                      const TabIcon = t.icon;
                      const active = workspaceTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setWorkspaceTab(t.id)}
                          className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-[14px] font-bold transition-all ${
                            active
                              ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-xs'
                              : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                          }`}
                        >
                          <TabIcon className="h-4 w-4 shrink-0" />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tab 1: Multi-Take A/B Compare & Precision Warp Trimmer */}
                {workspaceTab === 'takes' && activeShot && (
                  <MultiTakeComparePanel
                    shot={activeShot}
                    allShots={activeItem.shots}
                    activeTakeId={activeTake?.id ?? ''}
                    onSelectActiveTakeId={(id) => setSelectedTakeId(id)}
                    onRefresh={() => loadBridgeData(false)}
                    onShotChanged={(newShotId) => setSelectedShotId(newShotId)}
                  />
                )}

                {/* Tab 2: 3-Frame Bible-Anchored Vision QA & Surgical Retake */}
                {workspaceTab === 'vision_qa' && activeShot && (
                  <VisionQaRetakeCard
                    shot={activeShot}
                    take={activeTake}
                    ingredients={activeItem.ingredients ?? []}
                    geminiConfigured={geminiConfigured}
                    directorNotes={directorNotes}
                    onDirectorNotesChange={setDirectorNotes}
                    onRefresh={() => loadBridgeData(false)}
                  />
                )}

                {/* Tab 3: Vietnamese TTS / BGM Ducking / Burned .ass NLE Finishing Studio */}
                {workspaceTab === 'nle_finishing' && (
                  <NleFinishingPanel
                    item={activeItem}
                    geminiConfigured={geminiConfigured}
                    onRefresh={() => loadBridgeData(false)}
                  />
                )}

                {/* Progress Warning if missing clips before Master assembly */}
                {confirmIncompleteMaster && shotStats.missingClips > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-[14.5px] text-[#B91C1C]">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
                      <div>
                        <strong>
                          Cảnh báo: Mới có {shotStats.withClip}/{shotStats.total} shot có clip hợp lệ!
                        </strong>{' '}
                        Các shot chưa có clip (hoặc đã bị loại hết take) sẽ bị thiếu khi ghép MasterVideo. Bạn có chắc chắn muốn tiếp tục không?
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmIncompleteMaster(false)}
                      className="btn-secondary min-h-[38px] px-3 py-1 text-[13.5px]"
                    >
                      Quay lại nạp thêm clip
                    </button>
                  </div>
                )}

                {/* Always-Available Director Sign-off Checklist & Separate Per-Shot vs Resume DAG Controls */}
                <div className="space-y-4 border-t border-[#E2E8F0] pt-5">
                  <div className="flex flex-wrap gap-4 text-[15px] text-[#0F172A]">
                    {[
                      { id: 'ffprobe_verified', label: 'Đạt thông số kỹ thuật' },
                      { id: 'continuity_checked', label: 'Khớp Visual Bible' },
                      { id: 'vn_watermark_reviewed', label: 'Đã rà soát Watermark VN' },
                    ].map((chk) => (
                      <label key={chk.id} className="flex cursor-pointer items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={checkedChecklist.includes(chk.id)}
                          onChange={() => toggleCheck(chk.id)}
                          className="h-[18px] w-[18px] rounded-[4px] accent-[#FF5A1F]"
                        />
                        <span>{chk.label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {/* Per-Shot Decision Buttons */}
                    <div className="flex flex-wrap items-center gap-2.5">
                      {activeTake && (
                        <>
                          <button
                            type="button"
                            disabled={rerolling}
                            onClick={() => void handleTriggerReroll()}
                            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-[14.5px] font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <RotateCcw className="h-4 w-4" />
                            <span>
                              {rerolling
                                ? 'Đang đánh dấu loại...'
                                : `Loại v${activeTake.takeNumber} & Re-roll (v${activeTake.takeNumber + 1})`}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={
                              approvingShot ||
                              (activeShot?.selectedTakeId === activeTake.id &&
                                activeTake.status === 'approved')
                            }
                            onClick={() => void handleApproveCurrentShot()}
                            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2 text-[14.5px] font-bold text-[#047857] transition-colors hover:bg-[#D1FAE5] disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Check className="h-4 w-4" />
                            <span>
                              {activeShot?.selectedTakeId === activeTake.id &&
                              activeTake.status === 'approved'
                                ? `Đã duyệt ${activeShot?.shotCode ?? 'Shot'} (v${activeTake.takeNumber})`
                                : approvingShot
                                  ? 'Đang duyệt Shot...'
                                  : `Duyệt Shot này (Winner v${activeTake.takeNumber})`}
                            </span>
                          </button>
                        </>
                      )}
                    </div>

                    {/* Final Run Resume & MasterVideo Assembly / Gate Sign-off Button */}
                    <button
                      type="button"
                      disabled={resuming}
                      onClick={() => void handleFinishAndAssembleMaster()}
                      className="btn-primary min-h-[46px] shrink-0 whitespace-nowrap px-5 py-2.5 text-[15px]"
                    >
                      <CheckCircle2 className="h-5 w-5" />
                      <span>
                        {activeItem.nodeType === 'human_approval_gate'
                          ? resuming
                            ? 'Đang phê duyệt Gate...'
                            : 'Phê Duyệt Gate & Hoàn Tất'
                          : resuming
                            ? 'Đang ghép MasterVideo...'
                            : confirmIncompleteMaster
                              ? 'Vẫn Hoàn Tất & Ghép Master Ngay'
                              : `Hoàn Tất & Ghép MasterVideo (${shotStats.withClip}/${shotStats.total})`}
                      </span>
                    </button>
                  </div>
                </div>
              </section>
            </>
          ) : (
            <div className="glass-card p-10 text-center text-[15px] text-[#475569]">
              Chọn một mục đang chờ duyệt ở cột trái để mở Phòng So Sánh Take, Kiểm Định 3-Frame Vision QA &amp; Hậu Kỳ NLE.
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Google Flow Takeout / Folder / Multi-Clip Importer Hub (3 Real Import Modes) */}
      <section ref={importerRef} className="glass-card p-6">
        <button
          type="button"
          onClick={() => setShowImporter((v) => !v)}
          className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-4 text-left"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
              <FolderInput className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                Nhập Dự Án / Video có sẵn từ Google Flow (3 chế độ: Takeout ZIP · Thư mục · Quét cục bộ)
              </h2>
              <p className="mt-0.5 text-[14.5px] text-[#475569]">
                Dùng khi bạn đã render sẵn clip từ trước trên Google Flow và muốn nhập hàng loạt vào thư viện để ghép hoặc tái chế Case C5.
              </p>
            </div>
          </div>
          <span className="btn-secondary min-h-[40px] shrink-0 px-3.5 py-1.5 text-[14px]">
            {showImporter ? (
              <>
                <span>Thu gọn</span>
                <ChevronUp className="h-4 w-4" />
              </>
            ) : (
              <>
                <span>Mở trình nhập dự án Flow</span>
                <ChevronDown className="h-4 w-4" />
              </>
            )}
          </span>
        </button>

        {showImporter && (
          <div className="mt-5 space-y-5 border-t border-[#E2E8F0] pt-5">
            <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/85 p-1">
              {(
                [
                  { id: 'takeout_zip' as ImporterTab, label: '1. Google Takeout .zip', icon: Archive },
                  { id: 'folder_upload' as ImporterTab, label: '2. Thư mục clip máy', icon: FolderOpen },
                  { id: 'local_folder' as ImporterTab, label: '3. Quét thư mục cấp phép', icon: FolderSearch },
                ] as const
              ).map((t) => {
                const TabIcon = t.icon;
                const active = importerTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setImporterTab(t.id)}
                    className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-sm font-semibold transition-all ${
                      active
                        ? 'bg-[#FF5A1F] text-white shadow-xs'
                        : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                    }`}
                  >
                    <TabIcon className="h-4 w-4 shrink-0" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              <div className="space-y-3.5 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 xl:col-span-4">
                <div className="text-[15px] font-bold text-[#0F172A]">Đích nhập vào thư viện</div>
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#475569]">
                    Series đích
                  </label>
                  <select
                    value={selectedImportSeries?.id ?? ''}
                    onChange={(e) => {
                      setImportSeriesId(e.target.value);
                      setImportEpisodeId('');
                    }}
                    className="input-control w-full text-sm"
                  >
                    {allSeries.length === 0 ? (
                      <option value="">Tự chọn Series mặc định</option>
                    ) : (
                      allSeries.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.channelName} · {s.title}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#475569]">
                    Tập đích (hoặc tạo tập mới)
                  </label>
                  <select
                    value={importEpisodeId}
                    onChange={(e) => setImportEpisodeId(e.target.value)}
                    className="input-control w-full text-sm"
                  >
                    <option value="">+ Tạo Tập mới tự động từ đợt nhập này</option>
                    {(selectedImportSeries?.episodes ?? []).map((ep) => (
                      <option key={ep.id} value={ep.id}>
                        Tập {ep.episodeNumber}: {ep.title}
                      </option>
                    ))}
                  </select>
                </div>

                {!importEpisodeId && (
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#475569]">
                      Tên Tập mới (tùy chọn)
                    </label>
                    <input
                      type="text"
                      value={importNewEpisodeTitle}
                      onChange={(e) => setImportNewEpisodeTitle(e.target.value)}
                      placeholder="VD: Google Flow Import — Tập 3"
                      className="input-control w-full text-sm"
                    />
                  </div>
                )}
              </div>

              <div className="xl:col-span-8">
                {importerTab === 'takeout_zip' && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setZipDragOver(true);
                    }}
                    onDragLeave={() => setZipDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setZipDragOver(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) void handleImportTakeoutZipFile(f);
                    }}
                    className={`flex h-full flex-col justify-between gap-4 rounded-[12px] border-2 border-dashed p-5 transition-colors ${
                      zipDragOver
                        ? 'border-[#FF5A1F] bg-[#FFF7ED]'
                        : 'border-[#CBD5E1] bg-white/85'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15.5px] font-bold text-[#0F172A]">
                          Tải lên gói nén Google Takeout (.zip)
                        </span>
                        <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                          TỐI ĐA 250 MB
                        </span>
                      </div>
                      <p className="text-[14.5px] leading-relaxed text-[#475569]">
                        Hỗ trợ chuẩn xuất <code className="font-mono font-semibold text-[#0F172A]">Takeout/Google Flow/</code> (kèm <code className="font-mono">projects.json</code>, <code className="font-mono">scenes.json</code>, sidecar metadata &amp; ảnh Bible).
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="font-mono text-[13px] text-[#64748B]">
                        POST /api/bridge/import/takeout-zip
                      </span>
                      <label className="btn-primary min-h-[44px] cursor-pointer px-4 py-2.5 text-[14.5px]">
                        <Upload className="h-4 w-4" />
                        <span>{importing ? 'Đang giải nén & FFmpeg...' : 'Chọn tệp Takeout .zip'}</span>
                        <input
                          type="file"
                          accept=".zip,application/zip"
                          disabled={importing}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleImportTakeoutZipFile(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {importerTab === 'folder_upload' && (
                  <div className="flex h-full flex-col justify-between gap-4 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-5">
                    <div className="space-y-2.5">
                      <div className="text-[15.5px] font-bold text-[#0F172A]">
                        Chọn nguyên thư mục clip Google Flow từ máy tính
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <label className="btn-secondary min-h-[42px] cursor-pointer px-4 py-2 text-[14.5px]">
                          <FolderOpen className="h-4 w-4 text-[#EA580C]" />
                          <span>Chọn Thư mục (webkitdirectory)</span>
                          <input
                            type="file"
                            multiple
                            {...FOLDER_PICKER_ATTRS}
                            disabled={importing}
                            className="hidden"
                            onChange={(e) => {
                              const list = Array.from(e.target.files ?? []);
                              if (list.length > 0) setSelectedClipFiles(list);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <label className="btn-secondary min-h-[42px] cursor-pointer px-4 py-2 text-[14.5px]">
                          <Upload className="h-4 w-4 text-[#0EA5E9]" />
                          <span>Hoặc chọn nhiều file .mp4 / .json</span>
                          <input
                            type="file"
                            multiple
                            accept="video/mp4,video/webm,video/quicktime,image/*,.json"
                            disabled={importing}
                            className="hidden"
                            onChange={(e) => {
                              const list = Array.from(e.target.files ?? []);
                              if (list.length > 0) setSelectedClipFiles(list);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>

                      {selectedClipFiles.length > 0 && (
                        <div className="rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-[13.5px] text-[#047857]">
                          <div className="flex items-center justify-between gap-2 font-bold">
                            <span>Đã chọn {selectedClipFiles.length} tệp sẵn sàng nhập</span>
                            <button
                              type="button"
                              onClick={() => setSelectedClipFiles([])}
                              className="cursor-pointer text-[#DC2626] hover:underline"
                            >
                              Xóa danh sách
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end border-t border-[#E2E8F0] pt-3">
                      <button
                        type="button"
                        disabled={importing || selectedClipFiles.length === 0}
                        onClick={() => void handleImportSelectedClips()}
                        className="btn-primary min-h-[44px] px-4 py-2.5 text-[14.5px]"
                      >
                        <FolderInput className="h-4 w-4" />
                        <span>
                          {importing
                            ? 'Đang tải lên & FFmpeg...'
                            : `Nhập ${selectedClipFiles.length} tệp vào FlowForge`}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {importerTab === 'local_folder' && (
                  <div className="flex h-full flex-col justify-between gap-4 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-5">
                    <div className="space-y-3">
                      <div className="text-[15.5px] font-bold text-[#0F172A]">
                        Quét thư mục cục bộ đã cấp phép (Zero-Upload)
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {[
                          { label: 'data/flow-inbox', value: inbox?.watchFolderPath ?? 'data/flow-inbox' },
                          { label: 'data/imports', value: 'data/imports' },
                          {
                            label: `Downloads (${allowedDownloadsDir.split(/[\\/]/).pop() || 'Downloads'})`,
                            value: allowedDownloadsDir,
                          },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setLocalFolderPath(preset.value)}
                            className={`cursor-pointer rounded-[7px] border px-2.5 py-1 font-mono text-[13px] font-semibold transition-colors ${
                              localFolderPath === preset.value
                                ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]'
                                : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={localFolderPath}
                        onChange={(e) => setLocalFolderPath(e.target.value)}
                        placeholder="data/flow-inbox hoặc C:\\Users\\...\\Downloads"
                        className="input-control w-full font-mono text-sm"
                      />
                    </div>

                    <div className="flex justify-end border-t border-[#E2E8F0] pt-3">
                      <button
                        type="button"
                        disabled={importing || !localFolderPath.trim()}
                        onClick={() => void handleImportLocalFolder()}
                        className="btn-primary min-h-[44px] px-4 py-2.5 text-[14.5px]"
                      >
                        <FolderSearch className="h-4 w-4" />
                        <span>{importing ? 'Đang quét & tách frame...' : 'Quét & Nhập bằng FFmpeg'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {importResult && (
              <div className="space-y-4 rounded-[12px] border border-[#A7F3D0] bg-[#ECFDF5]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <CheckCircle2 className="h-5 w-5 text-[#10B981]" />
                    <span className="font-display text-base font-bold text-[#0F172A]">
                      Đã nhập thành công {importResult.totalClipsImported} clip vào &ldquo;{importResult.episodeTitle}&rdquo;
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImportResult(null)}
                    className="btn-ghost min-h-[36px] px-2.5 py-1 text-[13.5px]"
                  >
                    Ẩn
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
