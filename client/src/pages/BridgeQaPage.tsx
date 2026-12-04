import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderInput,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  Pencil,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import type {
  BridgeQueueIngredient,
  BridgeQueueItem,
  CameraMovement,
  FlowImportResponse,
  ShotOperationMode,
} from '@shared/index';
import {
  cameraMovementToPhrase,
  findPromptJargonLeaks,
  sanitizeFlowPrompt,
} from '@shared/prompt-sanitizer';
import { api, resolveArtifactUrl, type BridgeInboxStatus } from '@/lib/api';
import { FLOW_MODE_LABELS } from '@/lib/flow-modes';
import { navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

type AxisKey =
  | 'character_identity'
  | 'wardrobe_props'
  | 'lighting_palette'
  | 'camera_motion'
  | 'artifacts_text_warp';

const AXIS_DEFINITIONS: Array<{ key: AxisKey; label: string; hint: string }> = [
  { key: 'character_identity', label: '1. Nhận diện nhân vật', hint: 'Khuôn mặt, tóc, tỷ lệ cơ thể khớp Bible' },
  { key: 'wardrobe_props', label: '2. Trang phục & đạo cụ', hint: 'Không biến dạng trang phục, đạo cụ, sản phẩm' },
  { key: 'lighting_palette', label: '3. Ánh sáng & bảng màu', hint: 'Khớp Lighting Lock và nhiệt màu cảnh trước' },
  { key: 'camera_motion', label: '4. Chuyển động camera', hint: 'Mượt, không giật hoặc xoay 360° vỡ hình' },
  { key: 'artifacts_text_warp', label: '5. Sạch lỗi vật lý / chữ', hint: 'Không thừa ngón tay, không méo nhãn / watermark' },
];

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
type QueueShot = BridgeQueueItem['shots'][number];
type QueueTake = QueueShot['takes'][number];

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
  const [selectedRunKey, setSelectedRunKey] = useState<string>('');
  const [selectedShotId, setSelectedShotId] = useState<string>('');
  const [copiedShotId, setCopiedShotId] = useState<string | null>(null);

  // Inline Shot Editor & Add/Delete Shot state
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState('');
  const [editCamera, setEditCamera] = useState<CameraMovement>('dolly_in');
  const [editDuration, setEditDuration] = useState(6);
  const [editFlowMode, setEditFlowMode] = useState<ShotOperationMode>('ingredients_to_video');
  const [editRefIds, setEditRefIds] = useState<string[]>([]);
  const [savingShot, setSavingShot] = useState(false);

  const [showAddShotForm, setShowAddShotForm] = useState(false);
  const [newShotCode, setNewShotCode] = useState('');
  const [newShotPrompt, setNewShotPrompt] = useState('');
  const [newShotCamera, setNewShotCamera] = useState<CameraMovement>('dolly_in');
  const [newShotDuration, setNewShotDuration] = useState(6);
  const [newShotMode, setNewShotMode] = useState<ShotOperationMode>('ingredients_to_video');
  const [addingShot, setAddingShot] = useState(false);
  const [deletingShotId, setDeletingShotId] = useState<string | null>(null);

  // Actions state
  const [generatingSample, setGeneratingSample] = useState(false);
  const [uploadingTake, setUploadingTake] = useState(false);
  const [auditingTake, setAuditingTake] = useState(false);
  const [approvingShot, setApprovingShot] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [confirmIncompleteMaster, setConfirmIncompleteMaster] = useState(false);
  const [rerolling, setRerolling] = useState(false);
  const [undoingTake, setUndoingTake] = useState(false);
  const [reassigningTake, setReassigningTake] = useState(false);
  const [reassignTargetShotId, setReassignTargetShotId] = useState('');
  const [dragOver, setDragOver] = useState(false);

  // Google Flow Project / Video Importer state (collapsible so active run is front-and-center)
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

  const extConnected = Boolean(extensionStatus?.connected && !extensionStatus?.stale);
  const extArmed = Boolean(extConnected && extensionStatus?.armedState?.armed);
  const allowedDownloadsDir =
    extensionStatus?.allowedDownloadsDir || settings?.allowedDownloadsDir || 'Downloads';

  // Honest Manual 5-Axis Rubric Sliders
  const [manualScores, setManualScores] = useState<Record<AxisKey, number>>({
    character_identity: 8.5,
    wardrobe_props: 8.0,
    lighting_palette: 8.5,
    camera_motion: 8.0,
    artifacts_text_warp: 8.5,
  });
  const [directorNotes, setDirectorNotes] = useState('');
  const [checkedChecklist, setCheckedChecklist] = useState<string[]>([
    'ffprobe_verified',
    'continuity_checked',
    'vn_watermark_reviewed',
  ]);

  const queryRunId = route.params.get('runId');
  const appliedQueryRunIdRef = useRef<string | null>(null);
  const selectedRunKeyRef = useRef<string>('');
  selectedRunKeyRef.current = selectedRunKey;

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

  // Live lightweight polling every 5s so clips caught by Chrome Extension appear automatically!
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!editingShotId && !showAddShotForm) {
        void loadBridgeData(true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [editingShotId, showAddShotForm, loadBridgeData]);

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

  const activeShot: QueueShot | null = useMemo(
    () => activeItem?.shots.find((s) => s.id === selectedShotId) ?? activeItem?.shots[0] ?? null,
    [activeItem, selectedShotId],
  );

  const latestTake: QueueTake | null = useMemo(() => {
    if (!activeShot || activeShot.takes.length === 0) return null;
    return activeShot.takes[activeShot.takes.length - 1] ?? null;
  }, [activeShot]);

  // Prefer server-computed videoUrl / lastFrameUrl BEFORE falling back to resolveArtifactUrl(filePath)
  const latestVideoSrc = latestTake
    ? latestTake.videoUrl || resolveArtifactUrl(latestTake.filePath)
    : '';
  const latestLastFrameSrc = latestTake
    ? latestTake.lastFrameUrl || resolveArtifactUrl(latestTake.lastFramePath)
    : '';

  // Map ingredient IDs -> real metadata + thumbnails
  const ingredientsById = useMemo(() => {
    const map = new Map<string, BridgeQueueIngredient>();
    for (const ing of activeItem?.ingredients ?? []) {
      map.set(ing.id, ing);
    }
    return map;
  }, [activeItem?.ingredients]);

  // Shot completion progress metrics for the active run
  const shotStats = useMemo(() => {
    const shots = activeItem?.shots ?? [];
    const total = shots.length;
    const withClip = shots.filter((s) => s.takes.length > 0).length;
    const approved = shots.filter(
      (s) => s.status === 'approved' || s.takes.some((t) => t.status === 'approved'),
    ).length;
    return {
      total,
      withClip,
      approved,
      missingClips: Math.max(0, total - withClip),
    };
  }, [activeItem?.shots]);

  const startEditShot = (shot: QueueShot): void => {
    setEditingShotId(shot.id);
    setEditPrompt(shot.promptDna.compiledPrompt);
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
        description: 'Prompt mới đã đồng bộ tự động sang Chrome Side-Panel Extension.',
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

  const handleDeleteShot = async (shot: QueueShot): Promise<void> => {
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
      await loadBridgeData(false);
      pushToast({
        tone: 'info',
        title: 'FFmpeg local đã tạo clip mẫu test thử & tách last_frame.png',
        description: res.message ?? `Take #${res.take.takeNumber} sẵn sàng kiểm thử 5 trục.`,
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
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title: `Đã nạp ${file.name} (Take #${res.take.takeNumber})`,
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

  const handleRunAudit = async (): Promise<void> => {
    if (!latestTake) return;
    setAuditingTake(true);
    try {
      const res = await api.auditTake(latestTake.id, {
        manualScores,
        notes: directorNotes,
        useLiveVisionIfAvailable: Boolean(health?.tracks.geminiApiConfigured),
      });
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title:
          res.audit.mode === 'live_gemini_vision'
            ? `Gemini Vision chấm ${res.audit.overallScore?.toFixed(1) ?? 'N/A'}/10`
            : `Đã lưu bảng chấm Đạo diễn (${res.audit.overallScore?.toFixed(1) ?? 'N/A'}/10) + ffprobe thật`,
        description: res.audit.honestNotice,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Kiểm định Take thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setAuditingTake(false);
    }
  };

  // Button 1: Approve THIS Shot only & auto-advance to next unapproved shot
  const handleApproveCurrentShot = async (): Promise<void> => {
    if (!latestTake || !activeItem) return;
    setApprovingShot(true);
    try {
      await api.approveTake(latestTake.id, directorNotes);
      const nextUnapproved = activeItem.shots.find(
        (s) => s.id !== activeShot?.id && s.status !== 'approved',
      );
      await loadBridgeData(false);
      if (nextUnapproved) {
        setSelectedShotId(nextUnapproved.id);
      }
      pushToast({
        tone: 'success',
        title: `Đã duyệt Shot ${activeShot?.shotCode ?? ''}!`,
        description: nextUnapproved
          ? `Tự động chuyển sang ${nextUnapproved.shotCode} tiếp theo.`
          : 'Tất cả shot đã sẵn sàng! Bạn có thể bấm "Hoàn tất & Ghép MasterVideo".',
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

  // Button 2: Finish Gate & Resume DAG to assemble MasterVideo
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
        title: `Còn ${shotStats.missingClips}/${shotStats.total} shot chưa có clip video`,
        description:
          'Bấm "Vẫn ghép Master ngay" nếu bạn chắc chắn muốn tiếp tục, hoặc nạp thêm clip từ Google Flow cho các shot còn thiếu.',
      });
      return;
    }

    setResuming(true);
    setConfirmIncompleteMaster(false);
    try {
      if (latestTake && latestTake.status !== 'approved') {
        await api.approveTake(latestTake.id, directorNotes);
      }
      const res = await api.resumeRun(activeItem.runId, {
        nodeId: activeItem.nodeId,
        decision: 'approved',
        reviewer: 'Director QA',
        notes: directorNotes || 'Đã duyệt các Shot & ghép MasterVideo tại /bridge',
        checkedItems: checkedChecklist,
      });
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title: 'Đã hoàn tất duyệt & Ghép MasterVideo!',
        description: `Trạng thái Run hiện tại: ${res.run.status}. Kiểm tra MasterVideo tại /distribution.`,
      });
      if (res.run.status === 'completed') {
        navigateTo('/distribution');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Hoàn tất & ghép MasterVideo thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setResuming(false);
    }
  };

  const handleTriggerReroll = async (): Promise<void> => {
    if (!latestTake) return;
    setRerolling(true);
    try {
      await api.rerollTake(latestTake.id, directorNotes || 'Đạo diễn yêu cầu re-roll take v2/v3');
      await loadBridgeData(false);
      pushToast({
        tone: 'warning',
        title: `Đã gắn cờ Re-roll (v${latestTake.takeNumber + 1})`,
        description: 'Tạo take mới từ Google Flow và tải lên thay thế.',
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

  const handleUndoIngest = async (): Promise<void> => {
    if (!latestTake) return;
    setUndoingTake(true);
    try {
      const res = await api.undoTakeIngest(latestTake.id);
      await loadBridgeData(false);
      pushToast({
        tone: 'info',
        title: `Đã hoàn tác Take #${latestTake.takeNumber}`,
        description: `Shot trở về trạng thái ${res.shotStatus}. Bạn có thể bắt lại clip khác từ Google Flow.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Hoàn tác Take thất bại',
        description: err instanceof Error ? err.message : 'Không thể gọi undo-ingest.',
      });
    } finally {
      setUndoingTake(false);
    }
  };

  const handleReassignTake = async (): Promise<void> => {
    if (!latestTake || !reassignTargetShotId || reassignTargetShotId === activeShot?.id) return;
    setReassigningTake(true);
    try {
      const res = await api.reassignTake(latestTake.id, { targetShotId: reassignTargetShotId });
      await loadBridgeData(false);
      setSelectedShotId(res.targetShotId);
      setReassignTargetShotId('');
      pushToast({
        tone: 'success',
        title: `Đã chuyển Take #${latestTake.takeNumber} sang ${res.targetShotCode}`,
        description: 'Metadata shot và trạng thái kiểm định đã được cập nhật.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Chuyển Shot cho Take thất bại',
        description: err instanceof Error ? err.message : 'Không thể gọi reassign.',
      });
    } finally {
      setReassigningTake(false);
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
          'Hãy giải nén tệp ZIP này trên máy rồi chuyển sang tab "Chọn thư mục clip" hoặc "Quét thư mục cục bộ" để nhập không giới hạn dung lượng.',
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

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Top Chrome Extension Pairing & Live Armed Status Bar */}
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
                    ? 'Chrome Side-Panel Extension · Đã ghép nối (tự đồng bộ mỗi 5s)'
                    : 'Chrome Side-Panel Extension · Chưa kết nối'}
                </span>
                {extArmed && (
                  <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                    <span className="h-2 w-2 rounded-full bg-white" />
                    Armed: {extensionStatus?.armedState?.shotCode ?? 'Shot'}
                  </span>
                )}
                {extensionStatus?.pairedExtensionId && (
                  <span className="rounded-[6px] border border-[#E2E8F0] bg-white px-2.5 py-0.5 font-mono text-[13px] font-semibold text-[#475569]">
                    ID: {extensionStatus.pairedExtensionId.slice(0, 12)}…
                  </span>
                )}
              </div>
              <p className="mt-1 text-[14.5px] leading-snug text-[#475569]">
                {extConnected
                  ? `An toàn ToS 100% — 1-Click điền Prompt vào flow.google + tự bắt clip .mp4 tải về vào thư mục cấp phép (${allowedDownloadsDir}).`
                  : 'Cài tiện ích Chrome MV3 tại d:\\google-flow\\extension và dán Pairing Token trong /settings để điền Prompt 1 chạm & tự bắt clip tải về.'}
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

      {/* Main Full-Width Grid: Left 4-col Queue & Watch-Folder | Right 8-col Flow Companion & 5-Axis QA */}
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
                  Tự làm mới khi Extension bắt được clip mới
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadBridgeData(false)}
              className="btn-secondary min-h-[40px] shrink-0 px-3 py-2"
              title="Làm mới hàng đợi"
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
                Mở <strong className="font-mono text-[#C2410C]">AI Tạo Phim (/autopilot)</strong> để tạo kịch bản &amp; đẩy thẳng sang đây trong 1 chạm, hoặc chạy từ <strong className="font-mono text-[#0F172A]">/studio</strong>.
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
                const clipsCount = item.shots.filter((s) => s.takes.length > 0).length;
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
                        {item.caseId} · {item.nodeType === 'flow_bridge_handoff' ? 'GOOGLE FLOW' : 'HUMAN GATE'}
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

          {/* Watch-Folder Status Panel */}
          <div className="mt-auto rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 text-[14.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                <FolderSearch className="h-5 w-5 text-[#EA580C]" />
                Watch-Folder Cục Bộ
              </span>
              <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                {inbox?.watching ? 'ACTIVE · 750ms' : 'READY'}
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
          </div>
        </section>

        {/* Right Column: Flow Companion Panel + Editable Shots + Real Ingredient Thumbnails + Split QA */}
        <div className="space-y-6 xl:col-span-8">
          {activeItem ? (
            <>
              {/* Flow Companion Pack, Progress Strip & Editable Shotlist */}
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
                    {/* Shot Progress Counter */}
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
                          shot.status === 'approved' ||
                          shot.takes.some((t) => t.status === 'approved');
                        const hasClip = shot.takes.length > 0;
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
                                  : hasClip
                                    ? 'bg-[#FFF7ED] text-[#C2410C]'
                                    : 'bg-[#F1F5F9] text-[#64748B]'
                              }`}
                            >
                              {shot.takes.length} clip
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

                  {/* Active Shot Detail & Inline Editor */}
                  {activeShot && (
                    <div className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/92 p-5">
                      {editingShotId === activeShot.id ? (
                        /* Inline Shot Editor */
                        <div className="space-y-4">
                          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                            <span className="font-display text-base font-bold text-[#C2410C]">
                              Chỉnh sửa Shot {activeShot.shotCode} (đồng bộ thẳng sang Chrome Extension)
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingShotId(null)}
                              className="cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#F1F5F9]"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                                Chọn ảnh Ingredients đính kèm Shot này:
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
                                            : [...prev, ing.id].slice(0, 6),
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
                        /* Read Mode with Edit / Delete / Copy + Real Ingredient Thumbnails */
                        <>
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

                          <p className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 font-mono text-[14px] leading-relaxed text-[#0F172A]">
                            {activeShot.promptDna.compiledPrompt}
                          </p>

                          {/* REAL Ingredient Thumbnails + Vietnamese Names (Replaces raw ✓ asset_linh_char!) */}
                          <div className="space-y-2.5 border-t border-[#E2E8F0] pt-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
                              <span className="font-bold text-[#0F172A]">
                                Ảnh Nhân Vật &amp; Bối Cảnh đính kèm Shot này (Ingredients):
                              </span>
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
                                        },
                                    )
                                  : (activeItem.ingredients ?? []).slice(0, 6)
                                ).map((ing) => {
                                  const thumbUrl = resolveArtifactUrl(ing.previewUrl);
                                  const typeLabel =
                                    ASSET_TYPE_SHORT_VI[ing.assetType] ?? ing.assetType;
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
                                        <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[#475569]">
                                          <span className="rounded-[5px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">
                                            {typeLabel}
                                          </span>
                                          {!thumbUrl && (
                                            <span className="truncate text-[#C2410C]">Chưa có ảnh</span>
                                          )}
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

                {/* Take Ingest Zone: REAL Google Flow MP4 Upload is PRIMARY; FFmpeg sample is subtle secondary ghost */}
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
                      Chrome Extension tự động bắt clip khi bạn tải về từ Google Flow — hoặc kéo-thả / chọn file{' '}
                      <code className="font-mono font-semibold text-[#0F172A]">.mp4</code> trực tiếp tại đây để tự chạy{' '}
                      <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                        ffprobe
                      </code>{' '}
                      &amp; trích{' '}
                      <code className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#047857]">
                        last_frame.png
                      </code>
                      .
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
                      title="Chỉ dùng để kiểm thử luồng hậu kỳ FFmpeg cục bộ khi chưa có clip Google Flow"
                      className="btn-ghost min-h-[42px] shrink-0 whitespace-nowrap border border-[#E2E8F0] px-3.5 py-2 text-[13.5px] text-[#475569]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>
                        {generatingSample
                          ? 'Đang tạo mẫu...'
                          : 'Test thử bằng clip FFmpeg'}
                      </span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Preview + Honest Continuity Drift Auditor + SEPARATE "Duyệt Shot này" vs "Hoàn tất & Ghép MasterVideo" */}
              <section className="glass-card space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                  <div className="flex items-center gap-2.5">
                    <Sliders className="h-5 w-5 text-[#EA580C]" />
                    <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                      Kiểm Định Liên Tục 5 Trục &amp; Duyệt Từng Shot
                    </h3>
                  </div>
                  <span
                    className={`rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                      health?.tracks.geminiApiConfigured
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    {health?.tracks.geminiApiConfigured
                      ? 'LIVE · GEMINI VISION'
                      : 'FFPROBE THẬT + ĐẠO DIỄN TỰ CHẤM'}
                  </span>
                </div>

                {/* Real Take Video + Real last_frame.png (Prefers videoUrl/lastFrameUrl!) */}
                {latestTake ? (
                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4">
                      <div className="flex items-center justify-between text-[14.5px]">
                        <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                          <Film className="h-4 w-4 text-[#EA580C]" />
                          Take #{latestTake.takeNumber} ({latestTake.status})
                        </span>
                        <span className="font-mono text-sm font-semibold text-[#475569] tabular-nums">
                          {latestTake.resolution} · {latestTake.durationSec}s
                        </span>
                      </div>
                      <video
                        key={latestVideoSrc}
                        src={latestVideoSrc}
                        controls
                        className="h-56 w-full rounded-[12px] border border-[#E2E8F0] bg-[#0F172A] object-contain"
                      />
                      {/* 1-Click Undo Ingest & Optional Reassign Shot */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
                        <button
                          type="button"
                          disabled={undoingTake}
                          onClick={() => void handleUndoIngest()}
                          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1.5 text-[13.5px] font-semibold text-[#C2410C] transition-colors hover:border-[#FF5A1F] hover:bg-[#FFEDD5] disabled:opacity-50"
                        >
                          <Undo2 className="h-4 w-4" />
                          <span>{undoingTake ? 'Đang hoàn tác...' : 'Hoàn tác (Undo)'}</span>
                        </button>
                        {activeItem.shots.length > 1 && (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={reassignTargetShotId}
                              onChange={(e) => setReassignTargetShotId(e.target.value)}
                              aria-label="Chọn shot đích để chuyển take"
                              className="input-control min-h-[38px] px-2.5 py-1 font-mono text-[13px]"
                            >
                              <option value="">Chuyển sang shot...</option>
                              {activeItem.shots
                                .filter((s) => s.id !== activeShot?.id)
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.shotCode}
                                  </option>
                                ))}
                            </select>
                            <button
                              type="button"
                              disabled={!reassignTargetShotId || reassigningTake}
                              onClick={() => void handleReassignTake()}
                              className="btn-secondary min-h-[38px] px-2.5 py-1 text-[13px]"
                              title="Chuyển Take này sang Shot khác"
                            >
                              <ArrowRightLeft className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4">
                      <div className="flex items-center justify-between text-[14.5px]">
                        <span className="flex items-center gap-2 font-bold text-[#047857]">
                          <ImageIcon className="h-4 w-4" />
                          last_frame.png (FFmpeg trích thật)
                        </span>
                        <span className="font-mono text-sm font-semibold text-[#475569]">
                          Match-Cut Anchor
                        </span>
                      </div>
                      {latestLastFrameSrc ? (
                        <div className="overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC]">
                          <img
                            src={latestLastFrameSrc}
                            alt="Last Frame extracted by FFmpeg"
                            className="h-56 w-full object-contain"
                          />
                        </div>
                      ) : (
                        <div className="flex h-56 items-center justify-center rounded-[12px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-[15px] text-[#475569]">
                          Chưa có last_frame.png
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/95 p-4 text-[15px] leading-relaxed text-[#C2410C]">
                    Chưa có clip video nào cho <strong>{activeShot?.shotCode ?? 'shot này'}</strong>. Hãy tạo clip trên{' '}
                    <a
                      href="https://flow.google/"
                      target="_blank"
                      rel="noreferrer"
                      className="font-bold underline"
                    >
                      Google Flow
                    </a>{' '}
                    (Chrome Side-Panel sẽ tự bắt khi bạn tải xuống) hoặc kéo-thả tệp{' '}
                    <code className="rounded-[6px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13.5px] font-semibold">
                      .mp4
                    </code>{' '}
                    vào khung tải lên phía trên.
                  </div>
                )}

                {/* ffprobe Real Metrics Strip (if available) */}
                {latestTake?.auditReport?.ffprobeMetrics && (
                  <div className="grid grid-cols-2 gap-3 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/75 p-4 font-mono tabular-nums sm:grid-cols-5">
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                      <span className="block text-[13px] font-semibold text-[#475569]">ĐỘ PHÂN GIẢI</span>
                      <span className="mt-1 block text-[15px] font-bold text-[#047857]">
                        {latestTake.auditReport.ffprobeMetrics.width}×{latestTake.auditReport.ffprobeMetrics.height}
                      </span>
                    </div>
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                      <span className="block text-[13px] font-semibold text-[#475569]">THỜI LƯỢNG</span>
                      <span className="mt-1 block text-[15px] font-bold text-[#0369A1]">
                        {latestTake.auditReport.ffprobeMetrics.durationSec.toFixed(2)}s
                      </span>
                    </div>
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                      <span className="block text-[13px] font-semibold text-[#475569]">FPS / CODEC</span>
                      <span className="mt-1 block text-[15px] font-bold text-[#0F172A]">
                        {latestTake.auditReport.ffprobeMetrics.fps.toFixed(1)} · {latestTake.auditReport.ffprobeMetrics.codec}
                      </span>
                    </div>
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                      <span className="block text-[13px] font-semibold text-[#475569]">AUDIO TRACK</span>
                      <span
                        className={`mt-1 block text-[15px] font-bold ${
                          latestTake.auditReport.ffprobeMetrics.hasAudio
                            ? 'text-[#047857]'
                            : 'text-[#C2410C]'
                        }`}
                      >
                        {latestTake.auditReport.ffprobeMetrics.hasAudio ? 'Có âm thanh' : 'Im lặng'}
                      </span>
                    </div>
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                      <span className="block text-[13px] font-semibold text-[#475569]">DUNG LƯỢNG</span>
                      <span className="mt-1 block text-[15px] font-bold text-[#0F172A]">
                        {(latestTake.auditReport.ffprobeMetrics.fileSizeBytes / 1024).toFixed(1)} KB
                      </span>
                    </div>
                  </div>
                )}

                {/* 5-Axis Director Rubric Sliders */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {AXIS_DEFINITIONS.map((axis) => (
                    <div
                      key={axis.key}
                      className="rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4"
                    >
                      <div className="flex items-center justify-between text-[15px]">
                        <span className="font-bold text-[#0F172A]">{axis.label}</span>
                        <span className="font-mono text-base font-bold text-[#C2410C] tabular-nums">
                          {manualScores[axis.key].toFixed(1)} / 10
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={10}
                        step={0.5}
                        value={manualScores[axis.key]}
                        onChange={(e) =>
                          setManualScores((prev) => ({ ...prev, [axis.key]: Number(e.target.value) }))
                        }
                        className="range-orange mt-3 w-full"
                      />
                      <div className="mt-1.5 text-[14px] text-[#475569]">{axis.hint}</div>
                    </div>
                  ))}
                  <div className="flex flex-col justify-between rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4">
                    <div>
                      <label className="block text-[15px] font-bold text-[#0F172A]">
                        Ghi chú Đạo diễn / Yêu cầu sửa Drift
                      </label>
                      <textarea
                        rows={2}
                        value={directorNotes}
                        onChange={(e) => setDirectorNotes(e.target.value)}
                        placeholder="VD: Khớp khuôn mặt và ánh sáng tốt, duyệt ghép Master..."
                        className="input-control mt-2 w-full px-3.5 py-2.5 text-[15px]"
                      />
                    </div>
                    {latestTake && (
                      <button
                        type="button"
                        disabled={auditingTake}
                        onClick={() => void handleRunAudit()}
                        className="btn-secondary mt-3 min-h-[42px] w-full text-[14.5px]"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        <span>
                          {auditingTake
                            ? 'Đang kiểm định...'
                            : health?.tracks.geminiApiConfigured
                              ? 'Chạy Gemini Vision 5-Axis Audit'
                              : 'Lưu Chấm 5 Trục + Đo ffprobe'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Warning if missing clips before Master assembly */}
                {confirmIncompleteMaster && shotStats.missingClips > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-[14.5px] text-[#B91C1C]">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
                      <div>
                        <strong>
                          Cảnh báo: Mới có {shotStats.withClip}/{shotStats.total} shot có clip video!
                        </strong>{' '}
                        Các shot chưa có clip sẽ bị thiếu hoặc dùng khung tạm khi ghép MasterVideo. Bạn có chắc chắn muốn ghép ngay không?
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

                {/* Director Checklist & SEPARATE Approve Shot vs Finish & Assemble MasterVideo */}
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
                      {latestTake && (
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
                                ? 'Đang tạo Re-roll...'
                                : `Yêu cầu Re-roll (v${latestTake.takeNumber + 1})`}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={approvingShot || latestTake.status === 'approved'}
                            onClick={() => void handleApproveCurrentShot()}
                            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2 text-[14.5px] font-bold text-[#047857] transition-colors hover:bg-[#D1FAE5] disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Check className="h-4 w-4" />
                            <span>
                              {latestTake.status === 'approved'
                                ? `Đã duyệt ${activeShot?.shotCode ?? 'Shot'}`
                                : approvingShot
                                  ? 'Đang duyệt Shot...'
                                  : `Duyệt Shot này (${activeShot?.shotCode ?? ''})`}
                            </span>
                          </button>
                        </>
                      )}
                    </div>

                    {/* Final Run Resume & MasterVideo Assembly Button */}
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
              Chọn một mục đang chờ duyệt ở cột trái để thao tác Flow Companion Bridge &amp; Kiểm định 5 trục.
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Google Flow Takeout / Folder / Multi-Clip Importer Hub (3 Real Import Modes) */}
      <section className="glass-card p-6">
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
            {/* 3 Mode Switcher Pills */}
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
              {/* Target Series / Episode Destination (4 cols) */}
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

              {/* Active Importer Mode Panel (8 cols) */}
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
