import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clapperboard,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderInput,
  Image as ImageIcon,
  MonitorPlay,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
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
import { PublishExportTab } from '@/components/bridge/PublishExportTab';
import { VisionQaRetakeCard } from '@/components/bridge/VisionQaRetakeCard';
import { api, resolveArtifactUrl, type BridgeInboxStatus } from '@/lib/api';
import { FLOW_MODE_LABELS } from '@/lib/flow-modes';
import { navigateTo, useRoute } from '@/lib/router';
import { subscribeBridgeStream } from '@/lib/sse';
import { useStudioStore } from '@/lib/store';

const FlowImporterModal = lazy(() =>
  import('@/components/bridge/FlowImporterModal').then((m) => ({
    default: m.FlowImporterModal,
  })),
);

const AntigravityBridgeModal = lazy(() =>
  import('@/components/bridge/AntigravityBridgeModal').then((m) => ({
    default: m.AntigravityBridgeModal,
  })),
);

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

const DEFAULT_CHECKED_ITEMS = [
  'ffprobe_verified',
  'continuity_checked',
  'vn_watermark_reviewed',
];

export type BridgeWorkspaceTab = 'takes' | 'vision_qa' | 'nle_finishing' | 'publish';

interface BridgeQaPageProps {
  initialTab?: BridgeWorkspaceTab;
}

export function BridgeQaPage({ initialTab }: BridgeQaPageProps): React.ReactElement {
  const route = useRoute();
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const refreshExtensionStatus = useStudioStore((s) => s.refreshExtensionStatus);
  const health = useStudioStore((s) => s.health);
  const settings = useStudioStore((s) => s.settings);
  const extensionStatus = useStudioStore((s) => s.extensionStatus);
  const pushToast = useStudioStore((s) => s.pushToast);

  const queryTab = route.params.get('tab') as BridgeWorkspaceTab | null;
  const queryRunId = route.params.get('runId');
  const queryOpenAntigravity = route.params.get('openAntigravity') === '1';

  const [queue, setQueue] = useState<BridgeQueueItem[]>([]);
  const [inbox, setInbox] = useState<BridgeInboxStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [bridgeSseLive, setBridgeSseLive] = useState(false);

  const [selectedRunKey, setSelectedRunKey] = useState('');
  const [selectedShotId, setSelectedShotId] = useState('');
  const [selectedTakeId, setSelectedTakeId] = useState('');
  const [workspaceTab, setWorkspaceTab] = useState<BridgeWorkspaceTab>(
    queryTab && ['takes', 'vision_qa', 'nle_finishing', 'publish'].includes(queryTab)
      ? queryTab
      : initialTab ?? 'takes',
  );
  const [copiedShotId, setCopiedShotId] = useState<string | null>(null);
  const [importerModalOpen, setImporterModalOpen] = useState(false);
  const [antigravityModalOpen, setAntigravityModalOpen] = useState(queryOpenAntigravity);

  useEffect(() => {
    if (queryOpenAntigravity) {
      setAntigravityModalOpen(true);
    }
  }, [queryOpenAntigravity]);

  // Inline Shot Editor & Add Shot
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

  // Actions
  const [generatingSample, setGeneratingSample] = useState(false);
  const [uploadingTake, setUploadingTake] = useState(false);
  const [approvingShot, setApprovingShot] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [confirmIncompleteMaster, setConfirmIncompleteMaster] = useState(false);
  const [rerolling, setRerolling] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [directorNotes, setDirectorNotes] = useState('');

  useEffect(() => {
    if (queryTab && ['takes', 'vision_qa', 'nle_finishing', 'publish'].includes(queryTab)) {
      setWorkspaceTab(queryTab);
    } else if (initialTab) {
      setWorkspaceTab(initialTab);
    }
  }, [initialTab, queryTab]);

  const geminiConfigured = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );
  const allowedDownloadsDir =
    extensionStatus?.allowedDownloadsDir || settings?.allowedDownloadsDir || 'Downloads';

  const appliedQueryRunIdRef = useRef<string | null>(null);
  const selectedRunKeyRef = useRef('');
  selectedRunKeyRef.current = selectedRunKey;
  const editingFlagRef = useRef(false);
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
            title: 'Không thể tải hàng đợi Dựng & Xuất Phim',
            description: err instanceof Error ? err.message : '',
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [pushToast, queryRunId, refreshBridgeQueue, refreshExtensionStatus],
  );

  useEffect(() => {
    void loadBridgeData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryRunId]);

  useEffect(() => {
    let debounceTimer: number | null = null;
    const scheduleSilentRefresh = (): void => {
      if (editingFlagRef.current) return;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (!editingFlagRef.current) void loadBridgeData(true);
      }, 150);
    };
    const handle = subscribeBridgeStream(
      (evt) => {
        if (evt.type === 'heartbeat' || evt.type === 'connected') return;
        scheduleSilentRefresh();
      },
      { onStatusChange: (connected) => setBridgeSseLive(connected) },
    );
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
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

  const ingredientsById = useMemo(() => {
    const map = new Map<string, BridgeQueueIngredient>();
    for (const ing of activeItem?.ingredients ?? []) map.set(ing.id, ing);
    return map;
  }, [activeItem?.ingredients]);

  const shotStats = useMemo(() => {
    const shots = activeItem?.shots ?? [];
    const total = shots.length;
    const withClip = shots.filter(
      (s) =>
        (s.selectedTakeId && s.takes.some((t) => t.id === s.selectedTakeId)) ||
        s.takes.some((t) => t.status !== 'rejected'),
    ).length;
    const approved = shots.filter((s) => s.status === 'approved' || Boolean(s.selectedTakeId)).length;
    return { total, withClip, approved, missingClips: Math.max(0, total - withClip) };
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
      pushToast({ tone: 'success', title: `Đã cập nhật Shot ${activeShot.shotCode}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Lưu Shot thất bại', description: err instanceof Error ? err.message : '' });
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
      const defaultCode = newShotCode.trim() || `SH${String(nextIdx + 1).padStart(2, '0')}`;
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
      pushToast({ tone: 'success', title: `Đã thêm Shot ${created.shotCode}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Thêm Shot thất bại', description: err instanceof Error ? err.message : '' });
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
      pushToast({ tone: 'error', title: 'Xóa Shot thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setDeletingShotId(null);
    }
  };

  const handleDownloadPack = async (): Promise<void> => {
    if (!activeItem) return;
    try {
      await api.downloadFlowProductionPack(activeItem.runId);
      pushToast({ tone: 'success', title: 'Đã tải FlowProductionPack.zip' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tải FlowProductionPack.zip thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleGenerateSampleTake = async (): Promise<void> => {
    if (!activeItem) return;
    setGeneratingSample(true);
    try {
      const res = await api.generateSampleTake(activeItem.runId, activeShot?.id);
      setSelectedTakeId(res.take.id);
      await loadBridgeData(false);
      pushToast({ tone: 'info', title: `FFmpeg đã tạo Take mẫu v${res.take.takeNumber}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo clip mẫu FFmpeg thất bại', description: err instanceof Error ? err.message : '' });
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
      pushToast({ tone: 'success', title: `Đã nạp ${file.name} (Take v${res.take.takeNumber})` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Upload clip thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setUploadingTake(false);
    }
  };

  const handleApproveCurrentShot = async (): Promise<void> => {
    if (!activeTake || !activeItem) return;
    setApprovingShot(true);
    try {
      await api.selectTake(activeTake.id);
      await api.approveTake(activeTake.id, directorNotes);
      const nextUnapproved = activeItem.shots.find((s) => s.id !== activeShot?.id && s.status !== 'approved');
      await loadBridgeData(false);
      if (nextUnapproved) setSelectedShotId(nextUnapproved.id);
      pushToast({ tone: 'success', title: `Đã duyệt ${activeShot?.shotCode ?? 'Shot'} (Winner v${activeTake.takeNumber})` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Duyệt Shot thất bại', description: err instanceof Error ? err.message : '' });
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
      pushToast({ tone: 'warning', title: `Đã loại Take v${activeTake.takeNumber} & mở Re-roll` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Trigger Re-roll thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setRerolling(false);
    }
  };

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
        title: `Còn ${shotStats.missingClips}/${shotStats.total} shot chưa có clip`,
        description: 'Bấm lần nữa nếu vẫn muốn ghép Master ngay.',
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
            ? 'Đạo diễn ký duyệt Gate 3 hoàn tất phát hành'
            : 'Đã duyệt Shot & ghép MasterVideo'),
        checkedItems: DEFAULT_CHECKED_ITEMS,
      });
      await loadBridgeData(false);
      pushToast({
        tone: 'success',
        title:
          activeItem.nodeType === 'human_approval_gate'
            ? 'Đã ký duyệt Gate & Hoàn tất Tập phim!'
            : 'Đã hoàn tất duyệt & Ghép MasterVideo!',
      });
      if (res.run.status === 'completed') {
        setWorkspaceTab('publish');
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tiếp tục DAG thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setResuming(false);
    }
  };

  const editPromptLeaks = editingShotId ? findPromptJargonLeaks(editPrompt) : [];
  const startFramePreviewSrc = activeShot
    ? resolveArtifactUrl(activeShot.startFrameUrl || activeShot.previousLastFrameUrl || '')
    : '';
  const refCapVeo = activeItem?.refCapVeo ?? 3;
  const refCapOmni = activeItem?.refCapOmni ?? 6;

  const shotIngredients = useMemo(() => {
    if (!activeShot || !activeItem) return [];
    if (activeShot.referenceAssetIds.length > 0) {
      return activeShot.referenceAssetIds.map(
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
      );
    }
    return (activeItem.ingredients ?? []).slice(0, refCapOmni);
  }, [activeShot, activeItem, ingredientsById, refCapOmni]);

  return (
    <div className="w-full space-y-5 font-sans text-[#0F172A]">
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left 4 cols: Run Queue (with inline SSE dot + Lazy Importer button) */}
        <section className="glass-card flex flex-col space-y-4 p-5 xl:col-span-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5">
            <div className="flex items-center gap-2">
              <Clapperboard className="h-5 w-5 text-[#EA580C]" />
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                Hàng Đợi ({queue.length})
              </h2>
              <span
                title={bridgeSseLive ? 'SSE trực tuyến' : 'Đang kết nối SSE'}
                className={`h-2.5 w-2.5 rounded-full ${bridgeSseLive ? 'pulse-dot-green bg-[#10B981]' : 'bg-[#94A3B8]'}`}
              />
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setImporterModalOpen(true)}
                className="btn-secondary min-h-[36px] px-2.5 py-1 text-[13px]"
              >
                <FolderInput className="h-4 w-4 text-[#EA580C]" />
                <span>Nhập từ Flow / ZIP</span>
              </button>
              <button
                type="button"
                onClick={() => void loadBridgeData(false)}
                className="btn-secondary min-h-[36px] px-2.5 py-1"
                title="Làm mới"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {queue.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/75 p-6 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-[#10B981]" />
              <div className="mt-2 font-display text-base font-bold">Không có phiên chờ duyệt</div>
              <p className="mt-1 text-sm text-[#475569]">
                Tạo phim mới bằng AI hoặc chuyển sang Tab 4 để tải PublishKit.zip các tập đã xuất.
              </p>
              <div className="mt-3.5 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => navigateTo('/autopilot')} className="btn-primary min-h-[38px] px-3.5 py-1.5 text-sm">
                  <Sparkles className="h-4 w-4" /> AI Tạo Phim
                </button>
                <button type="button" onClick={() => setWorkspaceTab('publish')} className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm">
                  <Send className="h-4 w-4 text-[#EA580C]" /> Xuất &amp; Phát Hành
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {queue.map((item) => {
                const key = `${item.runId}:${item.nodeId}`;
                const active = activeItem && `${activeItem.runId}:${activeItem.nodeId}` === key;
                const clipsCount = item.shots.filter(
                  (s) => Boolean(s.selectedTakeId) || s.takes.some((t) => t.status !== 'rejected'),
                ).length;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      appliedQueryRunIdRef.current = queryRunId ?? item.runId;
                      setSelectedRunKey(key);
                    }}
                    className={`w-full cursor-pointer rounded-[11px] border p-3.5 text-left transition-all ${
                      active
                        ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 shadow-[inset_3px_0_0_#FF5A1F]'
                        : 'border-[#E2E8F0] bg-white/85 hover:border-[#FDBA74]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                        {item.caseId} · {item.nodeType === 'flow_bridge_handoff' ? 'FLOW' : 'GATE'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {item.n8nWaiting && <Webhook className="h-3.5 w-3.5 text-[#0369A1]" />}
                        <span className="font-mono text-[13px] font-bold text-[#047857]">
                          {clipsCount}/{item.shots.length} clip
                        </span>
                      </div>
                    </div>
                    <div className="mt-1.5 truncate font-display text-[15px] font-bold text-[#0F172A]">
                      {item.workflowName}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13.5px] text-[#64748B]">
                      <span className="truncate">{item.episodeTitle ?? item.nodeId}</span>
                      {item.flowMode && (
                        <span className="font-mono text-[13px] text-[#C2410C]">
                          · {FLOW_MODE_LABELS[item.flowMode] ?? item.flowMode}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right 8 cols: Active Run Shot Workspace + Unified 4-Tab Studio */}
        <div className="space-y-5 xl:col-span-8">
          {activeItem && workspaceTab !== 'publish' && (
            <>
              {isGate3PostStitch && (
                <section className="border-beam p-4">
                  <div className="relative z-[2] flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[13px] font-bold text-[#047857]">
                        GATE 3 · CHỜ KÝ DUYỆT PHÁT HÀNH ({activeItem.caseId})
                      </div>
                      <div className="font-display text-base font-bold text-[#0F172A]">
                        MasterVideo.mp4 đã ghép xong — xem ở Hậu Kỳ NLE hoặc ký duyệt ngay
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setWorkspaceTab('nle_finishing')} className="btn-secondary min-h-[38px] px-3 py-1.5 text-sm">
                        <Film className="h-4 w-4 text-[#EA580C]" /> Xem Master
                      </button>
                      <button type="button" disabled={resuming} onClick={() => void handleFinishAndAssembleMaster()} className="btn-primary min-h-[38px] px-4 py-1.5 text-sm">
                        <CheckCircle2 className="h-4 w-4" /> {resuming ? 'Đang duyệt...' : 'Ký Duyệt Gate 3'}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Active Run Header + Shot Bar + Shot Detail + Take Upload */}
              <section className="glass-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0F172A]">{activeItem.workflowName}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[13px]">
                      <span className={`rounded border px-2 py-0.5 font-bold ${shotStats.missingClips === 0 && shotStats.total > 0 ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'}`}>
                        {shotStats.withClip}/{shotStats.total} có clip
                      </span>
                      <span className="rounded border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-bold text-[#0369A1]">
                        {shotStats.approved}/{shotStats.total} đã duyệt
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeItem.episodeId && (
                      <button
                        type="button"
                        onClick={() => setAntigravityModalOpen(true)}
                        className="btn-secondary min-h-[38px] border-[#FDBA74] bg-[#FFF7ED] px-3 py-1.5 text-[13.5px] font-semibold text-[#C2410C] hover:bg-[#FFEDD5]"
                      >
                        <Sparkles className="h-4 w-4 text-[#EA580C]" />
                        <span>Antigravity (Neon XHigh)</span>
                      </button>
                    )}
                    <button type="button" onClick={() => void handleDownloadPack()} className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]">
                      <Download className="h-4 w-4 text-[#EA580C]" /> FlowPack.zip
                    </button>
                    <a href="https://flow.google/" target="_blank" rel="noreferrer" className="btn-primary min-h-[38px] px-3.5 py-1.5 text-[13.5px]">
                      <span>Mở Google Flow</span>
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                </div>

                {/* Shot Selector Bar + Add Shot + 1-Click Explainer 60fps Shortcut */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {activeItem.shots.map((shot) => {
                      const sel = shot.id === activeShot?.id;
                      const isApproved = shot.status === 'approved' || Boolean(shot.selectedTakeId);
                      return (
                        <button
                          key={shot.id}
                          type="button"
                          onClick={() => {
                            setSelectedShotId(shot.id);
                            setEditingShotId(null);
                          }}
                          className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 py-1.5 font-mono text-sm font-bold ${
                            sel
                              ? 'border-[#EA580C] bg-[#FF5A1F] text-white'
                              : isApproved
                                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#FDBA74]'
                          }`}
                        >
                          {isApproved && <CheckCircle2 className={`h-3.5 w-3.5 ${sel ? 'text-white' : 'text-[#10B981]'}`} />}
                          <span>{shot.shotCode}</span>
                          <span className={`rounded px-1.5 text-[13px] ${sel ? 'bg-white/20 text-white' : 'bg-[#F1F5F9] text-[#64748B]'}`}>
                            {shot.takes.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeItem.episodeId && activeShot && (
                      <button
                        type="button"
                        onClick={() =>
                          navigateTo('/explainer', {
                            episodeId: activeItem.episodeId!,
                            shotId: activeShot.id,
                          })
                        }
                        className="btn-secondary min-h-[38px] border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1.5 text-[13.5px] text-[#0369A1] hover:border-[#0EA5E9]"
                      >
                        <MonitorPlay className="h-4 w-4" />
                        <span>Chèn cảnh Explainer 60fps</span>
                      </button>
                    )}
                    {activeItem.episodeId && (
                      <button type="button" onClick={() => setShowAddShotForm((v) => !v)} className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]">
                        <Plus className="h-4 w-4 text-[#EA580C]" /> Thêm Shot
                      </button>
                    )}
                  </div>
                </div>

                {showAddShotForm && activeItem.episodeId && (
                  <form onSubmit={handleCreateShot} className="space-y-2.5 rounded-[10px] border border-[#FED7AA] bg-white p-4">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                      <input type="text" value={newShotCode} onChange={(e) => setNewShotCode(e.target.value)} placeholder={`SH${String(activeItem.shots.length + 1).padStart(2, '0')}`} className="input-control min-h-[38px] font-mono text-sm" />
                      <select value={newShotMode} onChange={(e) => setNewShotMode(e.target.value as ShotOperationMode)} className="input-control min-h-[38px] text-sm">
                        {SHOT_OP_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      <select value={newShotCamera} onChange={(e) => setNewShotCamera(e.target.value as CameraMovement)} className="input-control min-h-[38px] text-sm">
                        {CAMERA_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      <input type="number" min={2} max={15} value={newShotDuration} onChange={(e) => setNewShotDuration(Number(e.target.value) || 6)} className="input-control min-h-[38px] font-mono text-sm" />
                    </div>
                    <input type="text" value={newShotNarrationVi} onChange={(e) => setNewShotNarrationVi(e.target.value)} placeholder="Lời dẫn Tiếng Việt (tùy chọn)..." className="input-control w-full text-sm" />
                    <textarea rows={2} required value={newShotPrompt} onChange={(e) => setNewShotPrompt(e.target.value)} placeholder="Prompt tiếng Anh sạch..." className="input-control w-full font-mono text-[13.5px]" />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowAddShotForm(false)} className="btn-secondary min-h-[36px] px-3 text-sm">Hủy</button>
                      <button type="submit" disabled={addingShot} className="btn-primary min-h-[36px] px-4 text-sm">{addingShot ? 'Đang thêm...' : 'Lưu Shot'}</button>
                    </div>
                  </form>
                )}

                {/* Active Shot Read / Inline Edit + Compact 32px Ingredients Avatar Chips */}
                {activeShot && (
                  <div className="space-y-3 rounded-[10px] border border-[#E2E8F0] bg-white p-4">
                    {editingShotId === activeShot.id ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="font-display text-base font-bold text-[#C2410C]">Sửa {activeShot.shotCode}</span>
                          <button type="button" onClick={() => setEditingShotId(null)} className="cursor-pointer rounded p-1 text-[#64748B]"><X className="h-4 w-4" /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                          <select value={editFlowMode} onChange={(e) => setEditFlowMode(e.target.value as ShotOperationMode)} className="input-control min-h-[38px] text-[13.5px]">
                            {SHOT_OP_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <select value={editCamera} onChange={(e) => setEditCamera(e.target.value as CameraMovement)} className="input-control min-h-[38px] text-[13.5px]">
                            {CAMERA_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <select value={editTransition} onChange={(e) => setEditTransition(e.target.value as ShotTransitionType)} className="input-control min-h-[38px] text-[13.5px]">
                            {TRANSITION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <input type="number" min={2} max={15} value={editDuration} onChange={(e) => setEditDuration(Number(e.target.value) || 6)} className="input-control min-h-[38px] font-mono text-sm" />
                        </div>
                        <textarea rows={2} value={editNarrationVi} onChange={(e) => setEditNarrationVi(e.target.value)} placeholder="Lời dẫn tiếng Việt..." className="input-control w-full text-sm" />
                        <div className="space-y-1">
                          {editPromptLeaks.length > 0 && (
                            <button type="button" onClick={() => setEditPrompt(sanitizeFlowPrompt(editPrompt))} className="chip-warning cursor-pointer font-mono">
                              <AlertTriangle className="h-3.5 w-3.5" /> Lọc {editPromptLeaks.length} từ khóa code
                            </button>
                          )}
                          <textarea rows={3} value={editPrompt} onChange={(e) => setEditPrompt(e.target.value)} className="input-control w-full font-mono text-[13.5px]" />
                        </div>
                        {(activeItem.ingredients ?? []).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {(activeItem.ingredients ?? []).map((ing) => {
                              const selected = editRefIds.includes(ing.id);
                              const thumb = resolveArtifactUrl(ing.previewUrl);
                              return (
                                <button
                                  key={ing.id}
                                  type="button"
                                  onClick={() => setEditRefIds((prev) => prev.includes(ing.id) ? prev.filter((id) => id !== ing.id) : [...prev, ing.id].slice(0, refCapOmni))}
                                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] font-semibold ${selected ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]' : 'border-[#E2E8F0] bg-white text-[#475569]'}`}
                                >
                                  {thumb && <img src={thumb} alt={ing.name} className="h-6 w-6 rounded-full object-cover" />}
                                  <span>{ing.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <div className="flex justify-end gap-2">
                          <button type="button" onClick={() => setEditingShotId(null)} className="btn-secondary min-h-[36px] px-3 text-sm">Hủy</button>
                          <button type="button" disabled={savingShot} onClick={() => void handleSaveShot()} className="btn-primary min-h-[36px] px-4 text-sm">
                            <Save className="h-4 w-4" /> {savingShot ? 'Đang lưu...' : 'Lưu Shot'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[13.5px]">
                            <span className="font-bold text-[#C2410C]">{activeShot.shotCode}</span>
                            <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[#0F172A]">
                              {activeShot.aspectRatio} · {activeShot.durationSec}s
                            </span>
                            <span className="rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-sans text-[13px] font-semibold text-[#C2410C]">
                              {cameraMovementToPhrase(activeShot.cameraMovement)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => startEditShot(activeShot)} className="btn-secondary min-h-[34px] px-2.5 py-1 text-[13px]">
                              <Pencil className="h-3.5 w-3.5 text-[#EA580C]" /> Sửa
                            </button>
                            <button type="button" disabled={deletingShotId === activeShot.id} onClick={() => void handleDeleteShot(activeShot)} title="Xóa Shot" className="cursor-pointer rounded-[7px] border border-[#FECACA] bg-[#FEF2F2] p-1.5 text-[#DC2626]">
                              <Trash2 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard.writeText(activeShot.promptDna.compiledPrompt);
                                setCopiedShotId(activeShot.id);
                                pushToast({ tone: 'success', title: `Đã copy Prompt ${activeShot.shotCode}` });
                                window.setTimeout(() => setCopiedShotId(null), 1600);
                              }}
                              className="btn-primary min-h-[34px] px-3 py-1 text-[13px]"
                            >
                              {copiedShotId === activeShot.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                              <span>{copiedShotId === activeShot.id ? 'Đã Copy' : 'Copy Prompt'}</span>
                            </button>
                          </div>
                        </div>

                        {(activeShot.narrationVi || activeShot.subtitleText) && (
                          <div className="rounded-[8px] border border-[#BAE6FD] bg-[#F0F9FF]/70 px-3 py-2 text-sm text-[#0F172A]">
                            <strong className="mr-1.5 font-mono text-[13px] text-[#0369A1]">LỜI DẪN:</strong>
                            {activeShot.narrationVi || activeShot.subtitleText}
                          </div>
                        )}

                        <div className="flex flex-col gap-3 lg:flex-row">
                          <p className="flex-1 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
                            {activeShot.promptDna.compiledPrompt}
                          </p>
                          {startFramePreviewSrc && (
                            <div className="flex w-full shrink-0 flex-col items-center gap-1.5 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-2 lg:w-36">
                              <img src={startFramePreviewSrc} alt="Start Frame" className="h-20 w-full rounded bg-[#0F172A] object-contain" />
                              <a href={startFramePreviewSrc} download={`${activeShot.shotCode}-start-frame.png`} className="font-mono text-[13px] font-bold text-[#047857] hover:underline">
                                ↓ Start Frame
                              </a>
                            </div>
                          )}
                        </div>

                        {/* Compact 32px Ingredients Avatar Chips */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-semibold text-[#64748B]">
                              Nhân vật (≤{refCapVeo} Veo):
                            </span>
                            {shotIngredients.length === 0 ? (
                              <span className="text-[13px] text-[#64748B]">Chưa gắn ảnh tham chiếu</span>
                            ) : (
                              shotIngredients.map((ing) => {
                                const thumb = resolveArtifactUrl(ing.previewUrl);
                                return (
                                  <span key={ing.id} className="inline-flex items-center gap-1.5 rounded-full border border-[#FED7AA] bg-[#FFF7ED] py-0.5 pr-2.5 pl-1 text-[13px] font-semibold text-[#0F172A]">
                                    {thumb ? (
                                      <img src={thumb} alt={ing.name} className="h-8 w-8 rounded-full border border-[#FED7AA] object-cover" />
                                    ) : (
                                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#EA580C]">
                                        <ImageIcon className="h-4 w-4" />
                                      </span>
                                    )}
                                    <span>{ing.name}</span>
                                  </span>
                                );
                              })
                            )}
                          </div>
                          <button type="button" onClick={() => navigateTo('/library', { tab: 'bible' })} className="cursor-pointer text-[13px] font-semibold text-[#C2410C] hover:underline">
                            Visual Bible →
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Compact Take Dropzone */}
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
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-[10px] border-2 border-dashed px-4 py-3 transition-colors ${
                    dragOver ? 'border-[#FF5A1F] bg-[#FFF7ED]' : 'border-[#CBD5E1] bg-white/80'
                  }`}
                >
                  <div className="text-sm">
                    <strong className="text-[#0F172A]">Nạp Clip MP4 cho {activeShot?.shotCode ?? 'Shot'}:</strong>{' '}
                    <span className="text-[#475569]">Extension tự bắt qua SSE hoặc kéo-thả .mp4 vào đây.</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="btn-primary min-h-[38px] cursor-pointer px-3.5 py-1.5 text-[13.5px]">
                      <Upload className="h-4 w-4" />
                      <span>{uploadingTake ? 'Đang nạp...' : 'Chọn .mp4'}</span>
                      <input
                        type="file"
                        accept="video/mp4,video/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadTakeFile(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button type="button" disabled={generatingSample} onClick={() => void handleGenerateSampleTake()} className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13px]">
                      <Play className="h-3.5 w-3.5" />
                      <span>{generatingSample ? 'Đang tạo...' : 'Clip test FFmpeg'}</span>
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* Unified 4-Tab Production & Export Hub */}
          <section className="glass-card space-y-5 p-5">
            <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-1">
              {(
                [
                  { id: 'takes' as BridgeWorkspaceTab, label: `1. Duyệt & So Sánh (${activeShot?.takes.length ?? 0})`, icon: Columns2 },
                  { id: 'vision_qa' as BridgeWorkspaceTab, label: '2. Vision QA & Retake', icon: Eye },
                  { id: 'nle_finishing' as BridgeWorkspaceTab, label: '3. Hậu Kỳ NLE', icon: Sliders },
                  { id: 'publish' as BridgeWorkspaceTab, label: '4. Xuất & Phát Hành', icon: Send },
                ] as const
              ).map((t) => {
                const TabIcon = t.icon;
                const active = workspaceTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setWorkspaceTab(t.id)}
                    className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[13.5px] font-bold transition-all ${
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

            {workspaceTab === 'publish' ? (
              <PublishExportTab episodeId={activeItem?.episodeId} />
            ) : !activeItem ? (
              <div className="py-10 text-center text-sm text-[#64748B]">
                Chọn 1 phiên ở cột bên trái để duyệt Take / NLE, hoặc mở Tab <strong>4. Xuất &amp; Phát Hành</strong>.
              </div>
            ) : (
              <>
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

                {workspaceTab === 'nle_finishing' && (
                  <NleFinishingPanel
                    item={activeItem}
                    geminiConfigured={geminiConfigured}
                    onRefresh={() => loadBridgeData(false)}
                  />
                )}

                {confirmIncompleteMaster && shotStats.missingClips > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
                    <span className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      Mới có {shotStats.withClip}/{shotStats.total} shot có clip. Bấm lại để vẫn ghép ngay.
                    </span>
                    <button type="button" onClick={() => setConfirmIncompleteMaster(false)} className="btn-secondary min-h-[34px] px-2.5 text-[13px]">
                      Quay lại
                    </button>
                  </div>
                )}

                {/* Clean Decision Bar (pre-checked 3-item checklist UI removed; defaults sent cleanly) */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeTake && (
                      <>
                        <button
                          type="button"
                          disabled={rerolling}
                          onClick={() => void handleTriggerReroll()}
                          className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-1.5 text-sm font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-50"
                        >
                          <RotateCcw className="h-4 w-4" />
                          <span>{rerolling ? 'Đang loại...' : `Loại v${activeTake.takeNumber}`}</span>
                        </button>
                        <button
                          type="button"
                          disabled={
                            approvingShot ||
                            (activeShot?.selectedTakeId === activeTake.id && activeTake.status === 'approved')
                          }
                          onClick={() => void handleApproveCurrentShot()}
                          className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-1.5 text-sm font-bold text-[#047857] hover:bg-[#D1FAE5] disabled:opacity-60"
                        >
                          <Check className="h-4 w-4" />
                          <span>
                            {activeShot?.selectedTakeId === activeTake.id && activeTake.status === 'approved'
                              ? `Đã duyệt ${activeShot?.shotCode}`
                              : approvingShot
                                ? 'Đang duyệt...'
                                : `Duyệt Shot (v${activeTake.takeNumber})`}
                          </span>
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={resuming}
                    onClick={() => void handleFinishAndAssembleMaster()}
                    className="btn-primary min-h-[42px] px-5 py-2 text-sm font-bold"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {activeItem.nodeType === 'human_approval_gate'
                        ? resuming
                          ? 'Đang phê duyệt...'
                          : 'Phê Duyệt Gate & Hoàn Tất'
                        : resuming
                          ? 'Đang ghép Master...'
                          : confirmIncompleteMaster
                            ? 'Vẫn Ghép Master Ngay'
                            : `Hoàn Tất & Ghép Master (${shotStats.withClip}/${shotStats.total})`}
                    </span>
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      {/* Lazy-Loaded Takeout / Folder / Local Flow Importer Modal */}
      {importerModalOpen && (
        <Suspense fallback={null}>
          <FlowImporterModal
            open={importerModalOpen}
            onClose={() => setImporterModalOpen(false)}
            allowedDownloadsDir={allowedDownloadsDir}
            watchFolderPath={inbox?.watchFolderPath}
            onImported={() => loadBridgeData(false)}
          />
        </Suspense>
      )}

      {/* Lazy-Loaded Antigravity Neon XHigh Fallback Modal ($0 Google Flow Credit) */}
      {antigravityModalOpen && activeItem?.episodeId && (
        <Suspense fallback={null}>
          <AntigravityBridgeModal
            open={antigravityModalOpen}
            episodeId={activeItem.episodeId}
            episodeTitle={activeItem.episodeTitle}
            onClose={() => setAntigravityModalOpen(false)}
            onIngested={() => loadBridgeData(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
