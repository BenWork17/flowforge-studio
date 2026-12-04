import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { BibleAsset, BibleAssetType } from '@shared/index';
import { sanitizeFlowPrompt } from '@shared/prompt-sanitizer';
import { api, resolveArtifactUrl, type BibleWithAssets } from '@/lib/api';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

const ASSET_TYPE_LABELS: Record<BibleAssetType, { label: string; color: string }> = {
  character: { label: 'Nhân vật', color: 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]' },
  location: { label: 'Bối cảnh', color: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
  prop: { label: 'Đạo cụ', color: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' },
  style_plate: { label: 'Style Plate', color: 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]' },
  product_plate: { label: 'Product Plate (C3)', color: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
  contact_sheet: { label: 'Contact Sheet', color: 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]' },
  sliced_tile: { label: 'Tile Đã Cắt', color: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' },
};

export function BiblePage(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [bibles, setBibles] = useState<BibleWithAssets[]>([]);
  const [selectedBibleId, setSelectedBibleId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<BibleAssetType | 'all'>('all');

  // Create / Delete Visual Bible state
  const [showCreateBible, setShowCreateBible] = useState(false);
  const [newBibleChannelId, setNewBibleChannelId] = useState('');
  const [newBibleName, setNewBibleName] = useState('');
  const [newBibleStyle, setNewBibleStyle] = useState('35mm cinematic realism, cohesive color grading');
  const [newBibleLighting, setNewBibleLighting] = useState('Balanced atmospheric cinematic key lighting');
  const [creatingBible, setCreatingBible] = useState(false);
  const [confirmDeleteBibleId, setConfirmDeleteBibleId] = useState<string | null>(null);

  // Bible Style DNA Editor
  const [styleToken, setStyleToken] = useState('');
  const [lightingLock, setLightingLock] = useState('');
  const [lensGrammar, setLensGrammar] = useState('');
  const [negativeGlobal, setNegativeGlobal] = useState('');
  const [savingBible, setSavingBible] = useState(false);

  // Reference Image Limit Meter Selection (Veo <= 3, Omni <= 6)
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>([]);

  // New Asset Form (WITH direct portrait image upload!)
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<BibleAssetType>('character');
  const [newRoleTag, setNewRoleTag] = useState('');
  const [newPromptToken, setNewPromptToken] = useState('');
  const [newWardrobeLock, setNewWardrobeLock] = useState('');
  const [newBrandLabel, setNewBrandLabel] = useState('');
  const [newAssetFile, setNewAssetFile] = useState<File | null>(null);
  const [newAssetPreview, setNewAssetPreview] = useState<string>('');
  const [creatingAsset, setCreatingAsset] = useState(false);
  const newAssetPreviewRef = useRef<string>('');
  newAssetPreviewRef.current = newAssetPreview;

  // Direct per-card image upload (NO slicing!)
  const [uploadingAssetId, setUploadingAssetId] = useState<string | null>(null);

  // Inline Edit Asset state
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<BibleAssetType>('character');
  const [editRoleTag, setEditRoleTag] = useState('');
  const [editPromptToken, setEditPromptToken] = useState('');
  const [editWardrobeLock, setEditWardrobeLock] = useState('');
  const [editBrandLabel, setEditBrandLabel] = useState('');
  const [savingAsset, setSavingAsset] = useState(false);

  // Collapsible Advanced Contact Sheet Slicer (collapsed by default so real uploads stay primary!)
  const [showAdvancedSlicer, setShowAdvancedSlicer] = useState(false);
  const [gridLayout, setGridLayout] = useState<'2x2' | '3x3'>('2x2');
  const [slicerTargetId, setSlicerTargetId] = useState<string>('');
  const [slicing, setSlicing] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  useEffect(() => {
    return () => {
      if (newAssetPreviewRef.current) {
        URL.revokeObjectURL(newAssetPreviewRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!newBibleChannelId && channels[0]?.id) {
      setNewBibleChannelId(channels[0].id);
    }
  }, [channels, newBibleChannelId]);

  const loadBibles = async (preferBibleId?: string): Promise<void> => {
    setLoading(true);
    try {
      const list = await api.getBibles();
      setBibles(list);
      if (preferBibleId && list.some((b) => b.id === preferBibleId)) {
        setSelectedBibleId(preferBibleId);
      } else if (list.length > 0 && !list.some((b) => b.id === selectedBibleId)) {
        setSelectedBibleId(list[0]!.id);
      } else if (list.length === 0) {
        setSelectedBibleId('');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tải Visual Bible',
        description: err instanceof Error ? err.message : 'Lỗi kết nối /api/bibles.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshChannels();
    void loadBibles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeBible = useMemo(
    () => bibles.find((b) => b.id === selectedBibleId) ?? bibles[0] ?? null,
    [bibles, selectedBibleId],
  );

  useEffect(() => {
    if (!activeBible) return;
    setStyleToken(activeBible.styleToken);
    setLightingLock(activeBible.lightingLock);
    setLensGrammar(activeBible.lensGrammar);
    setNegativeGlobal(activeBible.negativePromptGlobal);
    const defaultTarget =
      activeBible.assets.find((a) => a.assetType === 'character' || a.assetType === 'contact_sheet') ??
      activeBible.assets[0];
    setSlicerTargetId(defaultTarget?.id ?? '');
    setSelectedRefIds(activeBible.assets.slice(0, 2).map((a) => a.id));
  }, [activeBible]);

  const filteredAssets = useMemo(() => {
    if (!activeBible) return [];
    if (filterType === 'all') return activeBible.assets;
    return activeBible.assets.filter((a) => a.assetType === filterType);
  }, [activeBible, filterType]);

  const slicerTargetAsset = useMemo(
    () => activeBible?.assets.find((a) => a.id === slicerTargetId) ?? null,
    [activeBible, slicerTargetId],
  );

  // Clean Contact Sheet prompt — ZERO pricing/model leak (no "$0.0336/1K" or "Model: nano-banana")!
  const cleanContactSheetPrompt = useMemo(() => {
    const subj = slicerTargetAsset?.promptToken || activeBible?.name || 'Main character turnaround sheet';
    const tileDesc =
      gridLayout === '2x2'
        ? '2x2 clean grid turnaround reference sheet (4 equal panels, zero border padding): [Top-Left: Front hero portrait], [Top-Right: 3/4 side profile], [Bottom-Left: Back wardrobe & silhouette], [Bottom-Right: Dramatic close-up emotion]'
        : '3x3 clean storyboard reference sheet (9 equal panels, zero border padding): 9 sequential keyframe beats locking exact character face, wardrobe, lighting and lens continuity';
    return sanitizeFlowPrompt(
      `${tileDesc}. Subject: ${subj}. Visual Style: ${styleToken}. Lighting: ${lightingLock}. Lens: ${lensGrammar}. Avoid: ${negativeGlobal}.`,
    );
  }, [slicerTargetAsset, activeBible, gridLayout, styleToken, lightingLock, lensGrammar, negativeGlobal]);

  const handleCreateBible = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newBibleName.trim()) return;
    let channelId = newBibleChannelId || channels[0]?.id;

    setCreatingBible(true);
    try {
      if (!channelId) {
        const ch = await api.createChannel({
          name: newBibleName.trim(),
          niche: 'creative_series',
          language: 'vi-VN',
          defaultAspectRatio: '9:16',
          defaultCaseId: 'C2',
          targetPlatform: 'youtube_shorts',
          weeklyCadenceTarget: 3,
          styleManifesto: newBibleStyle.trim(),
        });
        channelId = ch.id;
        await refreshChannels();
      }

      const created = await api.createVisualBible({
        channelId,
        name: newBibleName.trim(),
        styleToken: newBibleStyle.trim() || '35mm cinematic realism, cohesive color grading',
        lightingLock: newBibleLighting.trim() || 'Balanced atmospheric cinematic lighting',
        colorPalette: [],
        lensGrammar: '35mm anamorphic, shallow depth of field',
        audioTheme: '',
        negativePromptGlobal: 'blurry, watermark, distorted text, morphing limbs',
      });
      await Promise.all([loadBibles(created.id), refreshChannels()]);
      setShowCreateBible(false);
      setNewBibleName('');
      pushToast({ tone: 'success', title: `Đã tạo Visual Bible "${created.name}"` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo Visual Bible thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setCreatingBible(false);
    }
  };

  const handleDeleteBible = async (bibleId: string): Promise<void> => {
    try {
      await api.deleteVisualBible(bibleId);
      setConfirmDeleteBibleId(null);
      await Promise.all([loadBibles(), refreshChannels()]);
      pushToast({ tone: 'info', title: 'Đã xóa Visual Bible' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xóa Visual Bible thất bại',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleSaveBibleStyle = async (): Promise<void> => {
    if (!activeBible) return;
    setSavingBible(true);
    try {
      await api.updateBible(activeBible.id, {
        styleToken,
        lightingLock,
        lensGrammar,
        negativePromptGlobal: negativeGlobal,
      });
      await loadBibles(activeBible.id);
      pushToast({ tone: 'success', title: 'Đã lưu Style DNA cho Visual Bible' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu Visual Bible thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setSavingBible(false);
    }
  };

  const handlePickNewAssetFile = (file: File | undefined): void => {
    if (newAssetPreview) {
      URL.revokeObjectURL(newAssetPreview);
    }
    if (!file) {
      setNewAssetFile(null);
      setNewAssetPreview('');
      return;
    }
    setNewAssetFile(file);
    setNewAssetPreview(URL.createObjectURL(file));
  };

  const handleCreateAsset = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeBible || !newName.trim()) return;
    setCreatingAsset(true);
    try {
      const created = await api.createBibleAsset(activeBible.id, {
        assetType: newType,
        name: newName.trim(),
        roleTag: newRoleTag.trim() || newType.toUpperCase(),
        promptToken: newPromptToken.trim(),
        wardrobeLock: newWardrobeLock.trim() || undefined,
        gridLayout: newType === 'contact_sheet' ? gridLayout : 'none',
        packagingLocked: newType === 'product_plate',
        brandLabelExactText: newType === 'product_plate' ? newBrandLabel.trim() || undefined : undefined,
      });

      // Immediately upload selected single portrait image WITHOUT slicing!
      if (newAssetFile) {
        await api.uploadBibleAssetImage(created.id, newAssetFile);
      }

      await Promise.all([loadBibles(activeBible.id), refreshBridgeQueue()]);
      setSlicerTargetId(created.id);
      setShowAddForm(false);
      setNewName('');
      setNewRoleTag('');
      setNewPromptToken('');
      setNewWardrobeLock('');
      setNewBrandLabel('');
      handlePickNewAssetFile(undefined);

      pushToast({
        tone: 'success',
        title: newAssetFile
          ? `Đã thêm "${created.name}" kèm ảnh gốc nguyên vẹn`
          : `Đã thêm tài sản "${created.name}"`,
        description: newAssetFile
          ? 'Ảnh đã đồng bộ sẵn sàng cho Google Flow Ingredients.'
          : 'Bạn có thể bấm "Tải ảnh lên" ngay trên thẻ bất kỳ lúc nào.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Thêm tài sản thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setCreatingAsset(false);
    }
  };

  // Direct single-image upload on ANY Vault card — NEVER slices!
  const handleDirectUploadAssetImage = async (
    asset: BibleAsset,
    file: File | undefined,
  ): Promise<void> => {
    if (!file) return;
    setUploadingAssetId(asset.id);
    try {
      await api.uploadBibleAssetImage(asset.id, file);
      await Promise.all([loadBibles(activeBible?.id), refreshBridgeQueue()]);
      pushToast({
        tone: 'success',
        title: `Đã tải ảnh "${file.name}" cho ${asset.name}`,
        description: 'Giữ nguyên ảnh gốc (không cắt lưới) và đã đẩy cập nhật tới Chrome Side-Panel.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tải ảnh thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra định dạng ảnh (.png/.jpg/.webp, ≤15MB).',
      });
    } finally {
      setUploadingAssetId(null);
    }
  };

  const startEditAsset = (asset: BibleAsset): void => {
    setEditingAssetId(asset.id);
    setEditName(asset.name);
    setEditType(asset.assetType);
    setEditRoleTag(asset.roleTag);
    setEditPromptToken(asset.promptToken);
    setEditWardrobeLock(asset.lockMetadata.wardrobeLock ?? '');
    setEditBrandLabel(asset.lockMetadata.brandLabelExactText ?? '');
  };

  const handleSaveEditAsset = async (assetId: string): Promise<void> => {
    if (!editName.trim()) return;
    setSavingAsset(true);
    try {
      await api.updateBibleAsset(assetId, {
        name: editName.trim(),
        assetType: editType,
        roleTag: editRoleTag.trim(),
        promptToken: editPromptToken.trim(),
        wardrobeLock: editWardrobeLock.trim() || undefined,
        packagingLocked: editType === 'product_plate',
        brandLabelExactText: editType === 'product_plate' ? editBrandLabel.trim() || undefined : undefined,
      });
      setEditingAssetId(null);
      await Promise.all([loadBibles(activeBible?.id), refreshBridgeQueue()]);
      pushToast({ tone: 'success', title: 'Đã cập nhật thông tin tài sản' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Cập nhật tài sản thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setSavingAsset(false);
    }
  };

  const handleDemoGridAndSlice = async (): Promise<void> => {
    if (!slicerTargetId) return;
    setSlicing(true);
    try {
      const res = await api.generateDemoGrid(slicerTargetId, gridLayout);
      await loadBibles(activeBible?.id);
      pushToast({
        tone: 'success',
        title: `FFmpeg local đã tạo & cắt lưới ${gridLayout} thành ${res.slicedAssets.length} ảnh PNG`,
        description: res.refCeilingWarning,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo & cắt Contact Sheet thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra endpoint /demo-grid & FFmpeg local.',
      });
    } finally {
      setSlicing(false);
    }
  };

  const handleUploadAndSlice = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file || !slicerTargetId) return;
    setSlicing(true);
    try {
      await api.uploadBibleAssetImage(slicerTargetId, file);
      const sliced = await api.sliceGrid(slicerTargetId, { gridLayout });
      await loadBibles(activeBible?.id);
      pushToast({
        tone: 'success',
        title: `Đã tải lưới ${file.name} & cắt thành ${sliced.slicedAssets.length} ảnh PNG`,
        description: sliced.refCeilingWarning,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Upload / cắt lưới thất bại',
        description: err instanceof Error ? err.message : 'Lỗi xử lý ảnh.',
      });
    } finally {
      setSlicing(false);
      e.target.value = '';
    }
  };

  const handleDeleteAsset = async (assetId: string): Promise<void> => {
    try {
      await api.deleteBibleAsset(assetId);
      setSelectedRefIds((prev) => prev.filter((id) => id !== assetId));
      if (editingAssetId === assetId) setEditingAssetId(null);
      await Promise.all([loadBibles(activeBible?.id), refreshBridgeQueue()]);
      pushToast({ tone: 'info', title: 'Đã xóa tài sản khỏi Visual Bible' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xóa tài sản thất bại',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  const toggleRefSelection = (id: string): void => {
    setSelectedRefIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const refCount = selectedRefIds.length;
  const veoOk = refCount <= 3;
  const omniOk = refCount <= 6;

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {loading && bibles.length === 0 ? (
        <div className="glass-card p-10 text-center text-[15px] text-[#475569]">
          Đang tải Visual Bible &amp; Asset Vault...
        </div>
      ) : !activeBible ? (
        /* Clear Empty State — NEVER returns null blank page! */
        <div className="mx-auto max-w-2xl">
          <div className="border-beam p-8 text-center">
            <div className="relative z-[2] space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <BookOpen className="h-7 w-7" />
              </div>
              <h2 className="font-display text-2xl font-bold text-[#0F172A]">
                Chưa có Visual Bible nào trong Workspace
              </h2>
              <p className="text-[15px] leading-relaxed text-[#475569]">
                Visual Bible lưu ảnh chân dung nhân vật, bối cảnh và khóa phong cách điện ảnh cho từng dự án. Bạn có thể tạo mới ngay tại đây hoặc để <strong>AI Tạo Phim</strong> tự dựng trọn bộ.
              </p>

              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => navigateTo('/autopilot')}
                  className="btn-primary min-h-[44px] px-5 py-2.5 text-[15px]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Dùng AI Tạo Phim tự dựng</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateBible((v) => !v)}
                  className="btn-secondary min-h-[44px] px-5 py-2.5 text-[15px]"
                >
                  <Plus className="h-4 w-4 text-[#EA580C]" />
                  <span>Tạo Visual Bible thủ công</span>
                </button>
              </div>

              {showCreateBible && (
                <form
                  onSubmit={handleCreateBible}
                  className="mt-5 space-y-3.5 rounded-[12px] border border-[#FED7AA] bg-white/95 p-5 text-left shadow-sm"
                >
                  <div className="font-display text-lg font-bold text-[#0F172A]">
                    Tạo Visual Bible mới
                  </div>
                  {channels.length > 0 && (
                    <div>
                      <label className="mb-1 block text-sm font-semibold text-[#475569]">
                        Thuộc kênh
                      </label>
                      <select
                        value={newBibleChannelId}
                        onChange={(e) => setNewBibleChannelId(e.target.value)}
                        className="input-control w-full text-[15px]"
                      >
                        {channels.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    value={newBibleName}
                    onChange={(e) => setNewBibleName(e.target.value)}
                    placeholder="Tên Visual Bible (VD: Bộ Nhân Vật Drama Tổng Tài)"
                    className="input-control w-full text-[15px]"
                  />
                  <input
                    type="text"
                    value={newBibleStyle}
                    onChange={(e) => setNewBibleStyle(e.target.value)}
                    placeholder="Style Token điện ảnh..."
                    className="input-control w-full font-mono text-[14px]"
                  />
                  <input
                    type="text"
                    value={newBibleLighting}
                    onChange={(e) => setNewBibleLighting(e.target.value)}
                    placeholder="Lighting Lock..."
                    className="input-control w-full font-mono text-[14px]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateBible(false)}
                      className="btn-secondary min-h-[40px] px-4 py-2 text-[14.5px]"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={creatingBible}
                      className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]"
                    >
                      {creatingBible ? 'Đang tạo...' : 'Tạo Visual Bible'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Left Column (4 cols): Visual Bibles Selector (with Create/Delete) & Style DNA Lock */}
          <div className="space-y-6 xl:col-span-4">
            <section className="glass-card space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                      Visual Bibles ({bibles.length})
                    </h2>
                    <p className="text-[14px] text-[#475569]">
                      Chọn hoặc tạo bộ nhân vật cho kênh
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateBible((v) => !v)}
                  className="btn-secondary min-h-[38px] shrink-0 px-3 py-1.5 text-[14px]"
                >
                  <Plus className="h-4 w-4 text-[#EA580C]" />
                  <span>Tạo Bible</span>
                </button>
              </div>

              {showCreateBible && (
                <form
                  onSubmit={handleCreateBible}
                  className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-white/95 p-4 shadow-xs"
                >
                  <div className="font-display text-base font-bold text-[#0F172A]">
                    Tạo Visual Bible mới
                  </div>
                  {channels.length > 0 && (
                    <select
                      value={newBibleChannelId}
                      onChange={(e) => setNewBibleChannelId(e.target.value)}
                      className="input-control min-h-[40px] w-full text-[14.5px]"
                    >
                      {channels.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          Kênh: {ch.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    required
                    value={newBibleName}
                    onChange={(e) => setNewBibleName(e.target.value)}
                    placeholder="Tên Visual Bible..."
                    className="input-control min-h-[40px] w-full text-[14.5px]"
                  />
                  <input
                    type="text"
                    value={newBibleStyle}
                    onChange={(e) => setNewBibleStyle(e.target.value)}
                    placeholder="Style Token..."
                    className="input-control min-h-[40px] w-full font-mono text-[13.5px]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateBible(false)}
                      className="btn-secondary min-h-[38px] px-3 py-1.5 text-[14px]"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={creatingBible}
                      className="btn-primary min-h-[38px] px-3.5 py-1.5 text-[14px]"
                    >
                      {creatingBible ? 'Đang tạo...' : 'Lưu Bible'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2.5">
                {bibles.map((b) => {
                  const active = b.id === activeBible.id;
                  const confirmingDel = confirmDeleteBibleId === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`rounded-[10px] border transition-all ${
                        active
                          ? 'border-[#FF5A1F] bg-[#FFF7ED] shadow-[inset_3px_0_0_#FF5A1F]'
                          : 'border-[#E2E8F0] bg-white/80 hover:border-[#FDBA74] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => setSelectedBibleId(b.id)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                        >
                          <span className="truncate font-display text-[1.0625rem] font-bold text-[#0F172A]">
                            {b.name}
                          </span>
                          <span
                            className={`shrink-0 rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold tabular-nums ${
                              active
                                ? 'border-[#FED7AA] bg-white text-[#C2410C]'
                                : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                            }`}
                          >
                            {b.assets.length} tài sản
                          </span>
                        </button>
                        {!confirmingDel ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBibleId(b.id)}
                            title="Xóa Visual Bible này"
                            className="cursor-pointer rounded-[7px] p-1.5 text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDeleteBible(b.id)}
                              className="cursor-pointer rounded-[6px] bg-[#DC2626] px-2 py-1 text-[13px] font-bold text-white hover:bg-[#B91C1C]"
                            >
                              Xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBibleId(null)}
                              className="cursor-pointer rounded-[6px] border border-[#E2E8F0] bg-white px-2 py-1 text-[13px] font-semibold text-[#475569]"
                            >
                              Hủy
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Quick Asset Selector List */}
              <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
                <div className="flex items-center justify-between text-[14.5px]">
                  <span className="font-bold text-[#0F172A]">
                    Danh mục tài sản ({activeBible.assets.length})
                  </span>
                  <span className="font-mono text-[13px] font-semibold text-[#C2410C] tabular-nums">
                    Đã chọn {refCount} ref
                  </span>
                </div>
                <div className="max-h-[240px] space-y-1.5 overflow-y-auto pr-1">
                  {activeBible.assets.map((asset) => {
                    const isSelected = selectedRefIds.includes(asset.id);
                    const badge = ASSET_TYPE_LABELS[asset.assetType];
                    return (
                      <label
                        key={asset.id}
                        className={`flex min-h-[42px] cursor-pointer items-center justify-between gap-2.5 rounded-[8px] border px-3 py-1.5 text-[14px] transition-colors ${
                          isSelected
                            ? 'border-[#FED7AA] bg-[#FFF7ED]/90 text-[#0F172A]'
                            : 'border-[#E2E8F0] bg-white/75 text-[#475569] hover:border-[#FDBA74] hover:bg-white'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleRefSelection(asset.id)}
                            className="h-[18px] w-[18px] shrink-0 rounded-[4px] accent-[#FF5A1F]"
                          />
                          <span className="truncate font-semibold text-[#0F172A]">
                            {asset.name}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-semibold ${badge.color}`}
                        >
                          {badge.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Structured Bible Style DNA Editor */}
            <section className="glass-card space-y-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                  Khóa Style DNA Toàn Kênh
                </h2>
                <button
                  type="button"
                  disabled={savingBible}
                  onClick={() => void handleSaveBibleStyle()}
                  className="btn-secondary min-h-[40px] shrink-0 whitespace-nowrap px-3.5 py-2 text-[14.5px]"
                >
                  <Save className="h-4 w-4" />
                  <span>{savingBible ? 'Đang lưu...' : 'Lưu DNA'}</span>
                </button>
              </div>

              <div>
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">
                  Style Token
                </label>
                <textarea
                  rows={2}
                  value={styleToken}
                  onChange={(e) => setStyleToken(e.target.value)}
                  className="input-control w-full px-3.5 py-2.5 font-mono text-[14px] leading-relaxed text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">
                  Lighting Lock
                </label>
                <input
                  type="text"
                  value={lightingLock}
                  onChange={(e) => setLightingLock(e.target.value)}
                  className="input-control min-h-[42px] w-full px-3.5 py-2 font-mono text-[14px] text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">
                  Lens Grammar
                </label>
                <input
                  type="text"
                  value={lensGrammar}
                  onChange={(e) => setLensGrammar(e.target.value)}
                  className="input-control min-h-[42px] w-full px-3.5 py-2 font-mono text-[14px] text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">
                  Global Negative Prompt
                </label>
                <input
                  type="text"
                  value={negativeGlobal}
                  onChange={(e) => setNegativeGlobal(e.target.value)}
                  className="input-control min-h-[42px] w-full px-3.5 py-2 font-mono text-[14px] text-[#B91C1C]"
                />
              </div>
            </section>
          </div>

          {/* Right Column (8 cols): Asset Vault FIRST (Direct Image Upload + Inline Edit), Ref Meter, Collapsible Slicer */}
          <div className="space-y-6 xl:col-span-8">
            {/* PRIMARY SECTION: Asset Vault with Direct Portrait Upload on EVERY Card & Add Form */}
            <section className="glass-card space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                    Kho Ảnh Nhân Vật, Bối Cảnh &amp; Tài Sản ({activeBible.name})
                  </h2>
                  <p className="mt-0.5 text-[14.5px] text-[#475569]">
                    Tải trực tiếp ảnh nhân vật / sản phẩm lên từng thẻ — <strong>giữ nguyên ảnh gốc (không tự cắt lưới)</strong> để đẩy sang Google Flow Ingredients.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm((v) => !v)}
                  className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Thêm nhân vật / tài sản</span>
                </button>
              </div>

              {/* Filter Tabs */}
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'character', label: 'Nhân vật' },
                    { id: 'location', label: 'Bối cảnh' },
                    { id: 'prop', label: 'Đạo cụ' },
                    { id: 'product_plate', label: 'Product Plate' },
                    { id: 'sliced_tile', label: 'PNG Đã Cắt' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterType(f.id)}
                    className={`min-h-[38px] cursor-pointer rounded-[8px] border px-3.5 py-1.5 text-[14px] font-semibold transition-colors ${
                      filterType === f.id
                        ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-sm'
                        : 'border-[#E2E8F0] bg-white/85 text-[#475569] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Add Asset Form WITH Direct Image Upload! */}
              {showAddForm && (
                <form
                  onSubmit={handleCreateAsset}
                  className="grid grid-cols-1 gap-3.5 rounded-[12px] border border-[#FED7AA] bg-white/95 p-5 shadow-sm sm:grid-cols-2"
                >
                  <div className="font-display text-[1.125rem] font-bold text-[#0F172A] sm:col-span-2">
                    Thêm nhân vật / tài sản mới (có tải ảnh trực tiếp)
                  </div>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Tên tài sản (VD: Tổng Tài Minh Quân, Nữ Chính Hạ Vy...)"
                    className="input-control min-h-[42px] px-3.5 py-2 text-[15px]"
                  />
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as BibleAssetType)}
                    className="input-control min-h-[42px] px-3.5 py-2 text-[15px]"
                  >
                    <option value="character">Nhân vật (character)</option>
                    <option value="location">Bối cảnh (location)</option>
                    <option value="prop">Đạo cụ (prop)</option>
                    <option value="style_plate">Style Plate (style_plate)</option>
                    <option value="product_plate">Sản phẩm khóa bao bì (C3 product_plate)</option>
                    <option value="contact_sheet">Contact Sheet</option>
                  </select>
                  <input
                    type="text"
                    value={newRoleTag}
                    onChange={(e) => setNewRoleTag(e.target.value)}
                    placeholder="Vai trò (VD: NAM CHÍNH, NỮ CHÍNH, BỐI CẢNH...)"
                    className="input-control min-h-[42px] px-3.5 py-2 font-mono text-[14px]"
                  />
                  {newType === 'product_plate' ? (
                    <input
                      type="text"
                      value={newBrandLabel}
                      onChange={(e) => setNewBrandLabel(e.target.value)}
                      placeholder="Chữ nhãn gốc trên bao bì (chỉ lưu metadata, không lặp trong prompt)"
                      className="input-control min-h-[42px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2 text-[14.5px] text-[#C2410C]"
                    />
                  ) : (
                    <input
                      type="text"
                      value={newWardrobeLock}
                      onChange={(e) => setNewWardrobeLock(e.target.value)}
                      placeholder="Khóa trang phục (VD: Vest đen, sơ mi lụa trắng...)"
                      className="input-control min-h-[42px] px-3.5 py-2 text-[14.5px]"
                    />
                  )}
                  <textarea
                    rows={2}
                    value={newPromptToken}
                    onChange={(e) => setNewPromptToken(e.target.value)}
                    placeholder="Mô tả ngoại hình / Prompt DNA tiếng Anh khóa nhân vật nhất quán..."
                    className="input-control px-3.5 py-2.5 font-mono text-[14px] sm:col-span-2"
                  />

                  {/* Direct Image Upload Picker inside Add Form */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-dashed border-[#FDBA74] bg-[#FFF7ED]/70 p-3.5 sm:col-span-2">
                    <div className="flex items-center gap-3">
                      {newAssetPreview ? (
                        <img
                          src={newAssetPreview}
                          alt="Xem trước ảnh tải lên"
                          className="h-14 w-14 rounded-[8px] border border-[#FED7AA] object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-[8px] border border-[#FED7AA] bg-white text-[#EA580C]">
                          <ImageIcon className="h-5 w-5" />
                        </div>
                      )}
                      <div>
                        <div className="text-[14.5px] font-bold text-[#0F172A]">
                          {newAssetFile ? newAssetFile.name : 'Tải ảnh nhân vật / tài sản ngay (tùy chọn)'}
                        </div>
                        <div className="text-[13.5px] text-[#475569]">
                          Lưu nguyên ảnh gốc (.png/.jpg/.webp) — tuyệt đối không tự động cắt lưới.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {newAssetFile && (
                        <button
                          type="button"
                          onClick={() => handlePickNewAssetFile(undefined)}
                          className="btn-ghost min-h-[38px] px-2.5 py-1 text-[13.5px] text-[#DC2626]"
                        >
                          Bỏ ảnh
                        </button>
                      )}
                      <label className="btn-secondary min-h-[40px] cursor-pointer px-4 py-1.5 text-[14px]">
                        <Upload className="h-4 w-4 text-[#EA580C]" />
                        <span>{newAssetFile ? 'Đổi ảnh' : 'Tải ảnh nhân vật / tài sản'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/*"
                          className="hidden"
                          onChange={(e) => {
                            handlePickNewAssetFile(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2.5 sm:col-span-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddForm(false);
                        handlePickNewAssetFile(undefined);
                      }}
                      className="btn-secondary min-h-[40px] px-4 py-2 text-[14.5px]"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={creatingAsset}
                      className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]"
                    >
                      {creatingAsset ? 'Đang lưu...' : 'Lưu vào Vault'}
                    </button>
                  </div>
                </form>
              )}

              {/* Responsive Asset Gallery — Direct Upload + Inline Edit on EVERY Card */}
              {filteredAssets.length === 0 ? (
                <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/75 p-8 text-center text-[15px] text-[#475569]">
                  Chưa có tài sản nào trong mục này. Bấm <strong>&ldquo;Thêm nhân vật / tài sản&rdquo;</strong> ở góc trên để thêm và tải ảnh trực tiếp.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredAssets.map((asset: BibleAsset) => {
                    const badge = ASSET_TYPE_LABELS[asset.assetType];
                    const isSelected = selectedRefIds.includes(asset.id);
                    const imgUrl = resolveArtifactUrl(asset.previewUrl || asset.filePath);
                    const isProduct =
                      asset.assetType === 'product_plate' || asset.lockMetadata.packagingLocked;
                    const isEditing = editingAssetId === asset.id;
                    const isUploading = uploadingAssetId === asset.id;

                    return (
                      <div
                        key={asset.id}
                        className={`flex flex-col rounded-[12px] border p-4 transition-all ${
                          isSelected
                            ? 'border-[#FF5A1F] bg-white/95 shadow-sm ring-1 ring-[#FF5A1F]/20'
                            : 'border-[#E2E8F0] bg-white/85 hover:border-[#FDBA74] hover:bg-white'
                        }`}
                      >
                        {isEditing ? (
                          /* Inline Asset Edit Form */
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="font-display text-base font-bold text-[#C2410C]">
                                Chỉnh sửa tài sản
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditingAssetId(null)}
                                className="cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#F1F5F9]"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="Tên tài sản..."
                              className="input-control min-h-[38px] w-full text-[14.5px] font-bold"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <select
                                value={editType}
                                onChange={(e) => setEditType(e.target.value as BibleAssetType)}
                                className="input-control min-h-[38px] px-2 text-[13.5px]"
                              >
                                <option value="character">Nhân vật</option>
                                <option value="location">Bối cảnh</option>
                                <option value="prop">Đạo cụ</option>
                                <option value="style_plate">Style Plate</option>
                                <option value="product_plate">Product Plate</option>
                                <option value="contact_sheet">Contact Sheet</option>
                              </select>
                              <input
                                type="text"
                                value={editRoleTag}
                                onChange={(e) => setEditRoleTag(e.target.value)}
                                placeholder="Role tag..."
                                className="input-control min-h-[38px] px-2.5 font-mono text-[13px]"
                              />
                            </div>
                            <input
                              type="text"
                              value={editWardrobeLock}
                              onChange={(e) => setEditWardrobeLock(e.target.value)}
                              placeholder="Khóa trang phục..."
                              className="input-control min-h-[38px] w-full text-[13.5px]"
                            />
                            {editType === 'product_plate' && (
                              <input
                                type="text"
                                value={editBrandLabel}
                                onChange={(e) => setEditBrandLabel(e.target.value)}
                                placeholder="Nhãn bao bì gốc..."
                                className="input-control min-h-[38px] w-full text-[13.5px]"
                              />
                            )}
                            <textarea
                              rows={3}
                              value={editPromptToken}
                              onChange={(e) => setEditPromptToken(e.target.value)}
                              placeholder="Mô tả Prompt DNA..."
                              className="input-control w-full font-mono text-[13.5px]"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingAssetId(null)}
                                className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                disabled={savingAsset}
                                onClick={() => void handleSaveEditAsset(asset.id)}
                                className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]"
                              >
                                <Save className="h-3.5 w-3.5" />
                                <span>{savingAsset ? 'Đang lưu...' : 'Lưu'}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span
                                  className={`inline-block rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-semibold ${badge.color}`}
                                >
                                  {badge.label}
                                </span>
                                <h3 className="mt-2 truncate font-display text-[1.0625rem] font-bold text-[#0F172A]">
                                  {asset.name}
                                </h3>
                                {asset.roleTag && (
                                  <div className="truncate font-mono text-[13px] text-[#475569]">
                                    {asset.roleTag}
                                  </div>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleRefSelection(asset.id)}
                                  title="Chọn làm ảnh Reference đo trần 3/6 ảnh"
                                  className="h-[18px] w-[18px] cursor-pointer rounded-[4px] accent-[#FF5A1F]"
                                />
                                <button
                                  type="button"
                                  onClick={() => startEditAsset(asset)}
                                  className="cursor-pointer rounded-[8px] p-1.5 text-[#475569] transition-colors hover:bg-[#FFF7ED] hover:text-[#C2410C]"
                                  title="Chỉnh sửa thông tin tài sản"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteAsset(asset.id)}
                                  className="cursor-pointer rounded-[8px] p-1.5 text-[#475569] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                                  title="Xóa tài sản"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>

                            {/* Real Image Preview */}
                            {imgUrl ? (
                              <div className="mt-3 overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC]">
                                <img
                                  src={imgUrl}
                                  alt={asset.name}
                                  className="h-44 w-full object-contain"
                                />
                              </div>
                            ) : (
                              <div className="mt-3 flex h-36 flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 text-center text-[13.5px] text-[#475569]">
                                <ImageIcon className="h-5 w-5 shrink-0 text-[#EA580C]" />
                                <span>Chưa có ảnh — bấm nút tải ảnh ngay bên dưới</span>
                              </div>
                            )}

                            {/* PRIMARY Direct Upload Button on EVERY Card (NO forced grid slicing!) */}
                            <div className="mt-3 flex items-center gap-2">
                              <label
                                className={`min-h-[38px] flex-1 cursor-pointer whitespace-nowrap px-3 py-1.5 text-[13.5px] ${
                                  imgUrl ? 'btn-secondary' : 'btn-primary'
                                }`}
                              >
                                {isUploading ? (
                                  <RefreshCw className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Upload className="h-4 w-4 shrink-0" />
                                )}
                                <span>
                                  {isUploading
                                    ? 'Đang tải ảnh...'
                                    : imgUrl
                                      ? 'Đổi ảnh nhân vật'
                                      : 'Tải ảnh nhân vật / tài sản'}
                                </span>
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp,image/*"
                                  disabled={isUploading}
                                  className="hidden"
                                  onChange={(e) => {
                                    void handleDirectUploadAssetImage(asset, e.target.files?.[0]);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            </div>

                            {/* C3 Zero-Redescription Reminder on product_plate */}
                            {isProduct && (
                              <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13.5px] leading-snug text-[#C2410C]">
                                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
                                <span>
                                  <strong>Luật C3 Zero-Redescription:</strong> Không viết lại chữ nhãn bao bì trong prompt và cấm xoay 360° nhanh.
                                </span>
                              </div>
                            )}

                            <p className="mt-3 line-clamp-3 font-mono text-[13.5px] leading-relaxed text-[#475569]">
                              {asset.promptToken || '(Chưa có Prompt DNA token)'}
                            </p>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Live Reference Image Limit Meter */}
            <section className="glass-card flex flex-wrap items-center justify-between gap-4 p-5">
              <div>
                <h2 className="font-display text-lg font-bold tracking-[-0.02em] text-[#0F172A]">
                  Giới Hạn Ảnh Tham Chiếu (Ingredients Reference Meter)
                </h2>
                <p className="mt-0.5 text-[14.5px] text-[#475569]">
                  Đang đánh dấu thử{' '}
                  <strong className="font-mono text-[#C2410C] tabular-nums">{refCount} ảnh</strong>{' '}
                  để kiểm tra giới hạn Ingredients cho mỗi cảnh quay.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div
                  className={`inline-flex items-center gap-2 rounded-[8px] border px-3.5 py-2 font-mono text-sm font-bold tabular-nums ${
                    veoOk
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {veoOk ? <ShieldCheck className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                  <span>Veo 3.1: {refCount}/3 (8s lock)</span>
                </div>
                <div
                  className={`inline-flex items-center gap-2 rounded-[8px] border px-3.5 py-2 font-mono text-sm font-bold tabular-nums ${
                    omniOk
                      ? 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]'
                      : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {omniOk ? <ShieldCheck className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                  <span>Omni Flash: {refCount}/6</span>
                </div>
              </div>
            </section>

            {/* COLLAPSIBLE Advanced FFmpeg Contact Sheet Grid-Slicer (Optional — collapsed by default!) */}
            <section className="glass-card p-5">
              <button
                type="button"
                onClick={() => setShowAdvancedSlicer((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between gap-4 text-left"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#E2E8F0] bg-white text-[#475569]">
                    <Scissors className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold tracking-[-0.02em] text-[#0F172A]">
                      Công cụ cắt lưới Contact Sheet nâng cao (tùy chọn · 2x2 / 3x3)
                    </h2>
                    <p className="text-[14px] text-[#475569]">
                      Chỉ dùng khi bạn có sẵn 1 ảnh bảng nhiều góc (2x2 hoặc 3x3) muốn cắt thành nhiều khung bằng FFmpeg. Nếu chỉ tải 1 ảnh chân dung, hãy dùng nút <strong>Tải ảnh nhân vật</strong> trực tiếp trên thẻ ở trên!
                    </p>
                  </div>
                </div>
                <span className="btn-secondary min-h-[38px] shrink-0 px-3 py-1.5 text-[13.5px]">
                  {showAdvancedSlicer ? (
                    <>
                      <span>Thu gọn</span>
                      <ChevronUp className="h-4 w-4" />
                    </>
                  ) : (
                    <>
                      <span>Mở công cụ cắt lưới</span>
                      <ChevronDown className="h-4 w-4" />
                    </>
                  )}
                </span>
              </button>

              {showAdvancedSlicer && (
                <div className="mt-5 space-y-5 border-t border-[#E2E8F0] pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[14.5px] font-semibold text-[#475569]">
                      Chọn kích thước lưới Contact Sheet cần cắt:
                    </span>
                    <div className="flex rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/85 p-1">
                      <button
                        type="button"
                        onClick={() => setGridLayout('2x2')}
                        className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 font-mono text-sm font-bold transition-colors ${
                          gridLayout === '2x2'
                            ? 'bg-[#FF5A1F] text-white shadow-sm'
                            : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                        }`}
                      >
                        <Grid2x2 className="h-4 w-4" /> 2x2 (4 ô)
                      </button>
                      <button
                        type="button"
                        onClick={() => setGridLayout('3x3')}
                        className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 font-mono text-sm font-bold transition-colors ${
                          gridLayout === '3x3'
                            ? 'bg-[#FF5A1F] text-white shadow-sm'
                            : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                        }`}
                      >
                        <Grid3x3 className="h-4 w-4" /> 3x3 (9 ô)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                    <div className="space-y-4 lg:col-span-5">
                      <div>
                        <label className="mb-2 block text-[14.5px] font-semibold text-[#0F172A]">
                          Tài sản đích để gắn lưới Contact Sheet
                        </label>
                        <select
                          value={slicerTargetId}
                          onChange={(e) => setSlicerTargetId(e.target.value)}
                          className="input-control min-h-[42px] w-full px-3.5 py-2 text-[14.5px]"
                        >
                          {activeBible.assets
                            .filter((a) => a.assetType !== 'sliced_tile')
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                [{ASSET_TYPE_LABELS[a.assetType].label}] {a.name}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="flex flex-col gap-2.5">
                        <label className="btn-secondary min-h-[42px] w-full cursor-pointer whitespace-nowrap px-4 py-2 text-[14.5px]">
                          <Upload className="h-4 w-4 shrink-0 text-[#EA580C]" />
                          <span>Tải ảnh lưới {gridLayout} &amp; Cắt thành nhiều góc</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => void handleUploadAndSlice(e)}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={slicing || !slicerTargetId}
                          onClick={() => void handleDemoGridAndSlice()}
                          className="btn-ghost min-h-[40px] w-full whitespace-nowrap border border-[#E2E8F0] px-4 py-2 text-[14px] text-[#475569]"
                        >
                          <Sparkles className="h-4 w-4 shrink-0" />
                          <span>
                            {slicing
                              ? 'FFmpeg đang tạo & cắt PNG...'
                              : `Tạo lưới mẫu test thử (${gridLayout}) bằng FFmpeg`}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Clean Contact Sheet Reference Prompt (ZERO pricing/model leaks!) */}
                    <div className="flex flex-col rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 lg:col-span-7">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-[14.5px] font-bold text-[#C2410C]">
                          Prompt tạo ảnh lưới {gridLayout} sạch (dán sang công cụ tạo ảnh)
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(cleanContactSheetPrompt);
                            setCopiedPrompt(true);
                            pushToast({
                              tone: 'success',
                              title: 'Đã sao chép Prompt tạo ảnh Contact Sheet sạch',
                            });
                            window.setTimeout(() => setCopiedPrompt(false), 1600);
                          }}
                          className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
                        >
                          {copiedPrompt ? (
                            <Check className="h-4 w-4 text-[#047857]" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                          <span>{copiedPrompt ? 'Đã copy' : 'Copy prompt'}</span>
                        </button>
                      </div>
                      <p className="flex-1 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
                        {cleanContactSheetPrompt}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
