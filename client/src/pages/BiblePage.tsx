import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  Lock,
  Plus,
  Save,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BibleAsset, BibleAssetType } from '@shared/index';
import { api, resolveArtifactUrl, type BibleWithAssets } from '@/lib/api';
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
  const pushToast = useStudioStore((s) => s.pushToast);

  const [bibles, setBibles] = useState<BibleWithAssets[]>([]);
  const [selectedBibleId, setSelectedBibleId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<BibleAssetType | 'all'>('all');

  // Bible Style DNA Editor
  const [styleToken, setStyleToken] = useState('');
  const [lightingLock, setLightingLock] = useState('');
  const [lensGrammar, setLensGrammar] = useState('');
  const [negativeGlobal, setNegativeGlobal] = useState('');
  const [savingBible, setSavingBible] = useState(false);

  // Reference Image Limit Meter Selection (Veo <= 3, Omni <= 6)
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>([]);

  // New Asset Form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<BibleAssetType>('character');
  const [newRoleTag, setNewRoleTag] = useState('');
  const [newPromptToken, setNewPromptToken] = useState('');
  const [newBrandLabel, setNewBrandLabel] = useState('');

  // Contact Sheet Builder + Local FFmpeg Grid-Slicer
  const [gridLayout, setGridLayout] = useState<'2x2' | '3x3'>('2x2');
  const [slicerTargetId, setSlicerTargetId] = useState<string>('');
  const [slicing, setSlicing] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const loadBibles = async (): Promise<void> => {
    setLoading(true);
    try {
      const list = await api.getBibles();
      setBibles(list);
      if (list.length > 0 && !list.some((b) => b.id === selectedBibleId)) {
        setSelectedBibleId(list[0]!.id);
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

  const nanoBananaGridPrompt = useMemo(() => {
    const subj = slicerTargetAsset?.promptToken || activeBible?.name || 'Main character turnaround sheet';
    const tileDesc =
      gridLayout === '2x2'
        ? '2x2 clean grid Contact Sheet (4 equal panels, zero border padding): [Top-Left: Front hero portrait], [Top-Right: 3/4 side profile], [Bottom-Left: Back wardrobe & silhouette], [Bottom-Right: Dramatic close-up emotion]'
        : '3x3 clean storyboard Contact Sheet (9 equal panels, zero border padding): 9 sequential keyframe beats locking exact character face, wardrobe, lighting and lens continuity';
    return `${tileDesc}. Subject: ${subj}. Visual Style: ${styleToken}. Lighting: ${lightingLock}. Lens: ${lensGrammar}. Model: nano-banana-2.1 ($0.0336/1K). Negative: ${negativeGlobal}.`;
  }, [slicerTargetAsset, activeBible, gridLayout, styleToken, lightingLock, lensGrammar, negativeGlobal]);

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
      await loadBibles();
      pushToast({ tone: 'success', title: 'Đã lưu Style DNA cho Visual Bible' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Lưu Visual Bible thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setSavingBible(false);
    }
  };

  const handleCreateAsset = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeBible || !newName.trim()) return;
    try {
      const created = await api.createBibleAsset(activeBible.id, {
        assetType: newType,
        name: newName.trim(),
        roleTag: newRoleTag.trim() || newType.toUpperCase(),
        promptToken: newPromptToken.trim(),
        gridLayout: newType === 'contact_sheet' ? gridLayout : 'none',
        packagingLocked: newType === 'product_plate',
        brandLabelExactText: newType === 'product_plate' ? newBrandLabel.trim() || undefined : undefined,
      });
      await loadBibles();
      setSlicerTargetId(created.id);
      setShowAddForm(false);
      setNewName('');
      setNewRoleTag('');
      setNewPromptToken('');
      setNewBrandLabel('');
      pushToast({ tone: 'success', title: `Đã thêm tài sản "${created.name}"` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Thêm tài sản thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleDemoGridAndSlice = async (): Promise<void> => {
    if (!slicerTargetId) return;
    setSlicing(true);
    try {
      const res = await api.generateDemoGrid(slicerTargetId, gridLayout);
      await loadBibles();
      pushToast({
        tone: 'success',
        title: `FFmpeg local đã tạo & cắt lưới ${gridLayout} thành ${res.slicedAssets.length} ảnh PNG thật`,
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
      await loadBibles();
      pushToast({
        tone: 'success',
        title: `Đã tải ${file.name} & cắt thành ${sliced.slicedAssets.length} ảnh PNG`,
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
      await loadBibles();
      pushToast({ tone: 'info', title: 'Đã xóa tài sản khỏi Visual Bible' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa tài sản thất bại', description: err instanceof Error ? err.message : '' });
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
      {loading && !activeBible ? (
        <div className="glass-card p-10 text-center text-[15px] text-[#475569]">
          Đang tải Visual Bible &amp; Asset Vault...
        </div>
      ) : activeBible ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Left Column (4 cols): Visual Bibles Selector, Quick Ingredients List & Style DNA Lock */}
          <div className="space-y-6 xl:col-span-4">
            {/* Visual Bibles & Assets Quick List */}
            <section className="glass-card space-y-5 p-6">
              <div className="flex items-center gap-3 border-b border-[#E2E8F0] pb-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                    Visual Bibles &amp; Tài Sản Khóa
                  </h2>
                  <p className="text-[14.5px] text-[#475569]">
                    Chọn bộ nhận diện kênh &amp; đánh dấu Ingredients cho Veo/Omni
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                {bibles.map((b) => {
                  const active = b.id === activeBible.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSelectedBibleId(b.id)}
                      className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[10px] border px-4 py-3 text-left transition-all ${
                        active
                          ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#0F172A] shadow-[inset_3px_0_0_#FF5A1F]'
                          : 'border-[#E2E8F0] bg-white/80 text-[#0F172A] hover:border-[#FDBA74] hover:bg-white'
                      }`}
                    >
                      <span className="truncate font-display text-[1.0625rem] font-bold">{b.name}</span>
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
                  );
                })}
              </div>

              {/* Quick Asset Selector List */}
              <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
                <div className="flex items-center justify-between text-[14.5px]">
                  <span className="font-bold text-[#0F172A]">Danh mục tài sản ({activeBible.assets.length})</span>
                  <span className="font-mono text-[13px] font-semibold text-[#C2410C] tabular-nums">
                    Đã chọn {refCount} ref
                  </span>
                </div>
                <div className="max-h-[260px] space-y-1.5 overflow-y-auto pr-1">
                  {activeBible.assets.map((asset) => {
                    const isSelected = selectedRefIds.includes(asset.id);
                    const badge = ASSET_TYPE_LABELS[asset.assetType];
                    return (
                      <label
                        key={asset.id}
                        className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2.5 rounded-[8px] border px-3 py-2 text-[14px] transition-colors ${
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
                          <span className="truncate font-semibold text-[#0F172A]">{asset.name}</span>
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
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">Style Token</label>
                <textarea
                  rows={2}
                  value={styleToken}
                  onChange={(e) => setStyleToken(e.target.value)}
                  className="input-control w-full px-3.5 py-2.5 font-mono text-[14px] leading-relaxed text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">Lighting Lock</label>
                <input
                  type="text"
                  value={lightingLock}
                  onChange={(e) => setLightingLock(e.target.value)}
                  className="input-control min-h-[42px] w-full px-3.5 py-2 font-mono text-[14px] text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">Lens Grammar</label>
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

              {activeBible.colorPalette.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[14.5px] font-semibold text-[#475569]">Bảng màu khóa:</span>
                  {activeBible.colorPalette.map((hex) => (
                    <span
                      key={hex}
                      className="inline-flex items-center gap-2 rounded-[6px] border border-[#E2E8F0] bg-white px-2.5 py-1 font-mono text-[13px] font-semibold text-[#0F172A]"
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-[4px] border border-[#CBD5E1]"
                        style={{ backgroundColor: hex }}
                      />
                      {hex}
                    </span>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right Column (8 cols): Veo/Omni Ref Meter, Contact Sheet 2x2/3x3 FFmpeg Grid-Slicer & 4-col PNG Gallery */}
          <div className="space-y-6 xl:col-span-8">
            {/* Live Reference Image Limit Meter */}
            <section className="glass-card flex flex-wrap items-center justify-between gap-4 p-5">
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                  Giới Hạn Ảnh Tham Chiếu (Ingredients Reference Meter)
                </h2>
                <p className="mt-0.5 text-[15px] text-[#475569]">
                  Đang chọn{' '}
                  <strong className="font-mono text-[#C2410C] tabular-nums">{refCount} ảnh</strong> trong{' '}
                  <strong className="text-[#0F172A]">{activeBible.name}</strong> để khóa nhân vật / bối cảnh.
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

            {/* 2x2 / 3x3 Contact Sheet Builder & Local FFmpeg Auto Grid-Slicer */}
            <section className="glass-card space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                    <Scissors className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                      Contact Sheet Builder &amp; Local FFmpeg Grid-Slicer
                    </h2>
                    <p className="mt-0.5 text-[15px] text-[#475569]">
                      Giảm 4x–9x tiền ảnh Nano Banana rồi cắt tự động bằng{' '}
                      <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                        ffmpeg -vf crop
                      </code>
                    </p>
                  </div>
                </div>
                <div className="flex rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/85 p-1">
                  <button
                    type="button"
                    onClick={() => setGridLayout('2x2')}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 font-mono text-sm font-bold transition-colors ${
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
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 font-mono text-sm font-bold transition-colors ${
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
                    <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                      Tài sản đích để tạo / gắn lưới Contact Sheet
                    </label>
                    <select
                      value={slicerTargetId}
                      onChange={(e) => setSlicerTargetId(e.target.value)}
                      className="input-control min-h-[44px] w-full px-3.5 py-2.5 text-[15px]"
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

                  {/* 1-Click Local FFmpeg Demo Grid + Manual Image Upload & Slice */}
                  <div className="flex flex-col gap-2.5 sm:flex-row lg:flex-col">
                    <button
                      type="button"
                      disabled={slicing || !slicerTargetId}
                      onClick={() => void handleDemoGridAndSlice()}
                      className="btn-primary min-h-[44px] w-full whitespace-nowrap px-4 py-2.5 text-[15px]"
                    >
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>
                        {slicing
                          ? 'FFmpeg đang tạo & cắt PNG...'
                          : `Tạo Contact Sheet ${gridLayout} & Cắt FFmpeg`}
                      </span>
                    </button>
                    <label className="btn-secondary min-h-[44px] w-full cursor-pointer whitespace-nowrap px-4 py-2.5 text-[15px]">
                      <Upload className="h-4 w-4 shrink-0" />
                      <span>Tải ảnh Contact Sheet &amp; Cắt</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => void handleUploadAndSlice(e)}
                      />
                    </label>
                  </div>
                </div>

                {/* Generated Nano Banana Grid Prompt DNA */}
                <div className="flex flex-col rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 lg:col-span-7">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[15px] font-bold text-[#C2410C]">
                      Nano Banana {gridLayout} Prompt DNA
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(nanoBananaGridPrompt);
                        setCopiedPrompt(true);
                        pushToast({ tone: 'success', title: 'Đã sao chép Prompt Contact Sheet Nano Banana' });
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
                    {nanoBananaGridPrompt}
                  </p>
                </div>
              </div>
            </section>

            {/* Asset Vault & 4-Column PNG Tile Gallery */}
            <section className="glass-card space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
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
                      className={`min-h-[40px] rounded-[8px] border px-3.5 py-1.5 text-[14.5px] font-semibold transition-colors ${
                        filterType === f.id
                          ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-sm'
                          : 'border-[#E2E8F0] bg-white/85 text-[#475569] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm((v) => !v)}
                  className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Thêm tài sản</span>
                </button>
              </div>

              {showAddForm && (
                <form
                  onSubmit={handleCreateAsset}
                  className="grid grid-cols-1 gap-3.5 rounded-[12px] border border-[#FED7AA] bg-white/95 p-5 shadow-sm sm:grid-cols-2"
                >
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Tên tài sản (VD: Trà Thảo Mộc Lon 330ml)"
                    className="input-control min-h-[42px] px-3.5 py-2 text-[15px]"
                  />
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as BibleAssetType)}
                    className="input-control min-h-[42px] px-3.5 py-2 text-[15px]"
                  >
                    <option value="character">character (Nhân vật)</option>
                    <option value="location">location (Bối cảnh)</option>
                    <option value="prop">prop (Đạo cụ)</option>
                    <option value="style_plate">style_plate</option>
                    <option value="product_plate">product_plate (C3 Zero-Redescription)</option>
                    <option value="contact_sheet">contact_sheet</option>
                  </select>
                  <input
                    type="text"
                    value={newRoleTag}
                    onChange={(e) => setNewRoleTag(e.target.value)}
                    placeholder="Role Tag (VD: PROTAGONIST, LOCKED_PRODUCT_PLATE)"
                    className="input-control min-h-[42px] px-3.5 py-2 font-mono text-[14px]"
                  />
                  {newType === 'product_plate' ? (
                    <input
                      type="text"
                      value={newBrandLabel}
                      onChange={(e) => setNewBrandLabel(e.target.value)}
                      placeholder="Chữ nhãn gốc trên bao bì (chỉ lưu metadata, không viết lại trong prompt)"
                      className="input-control min-h-[42px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2 text-[14.5px] text-[#C2410C]"
                    />
                  ) : (
                    <div className="flex items-center text-[14px] text-[#475569]">
                      Token khóa hình ảnh nhất quán giữa các tập
                    </div>
                  )}
                  <textarea
                    rows={2}
                    value={newPromptToken}
                    onChange={(e) => setNewPromptToken(e.target.value)}
                    placeholder="Prompt DNA token..."
                    className="input-control px-3.5 py-2.5 font-mono text-[14px] sm:col-span-2"
                  />
                  <div className="flex justify-end gap-2.5 sm:col-span-2">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="btn-secondary min-h-[40px] px-4 py-2 text-[14.5px]"
                    >
                      Hủy
                    </button>
                    <button type="submit" className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]">
                      Lưu vào Vault
                    </button>
                  </div>
                </form>
              )}

              {/* 4-Column Responsive Asset & Sliced PNG Gallery */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {filteredAssets.map((asset: BibleAsset) => {
                  const badge = ASSET_TYPE_LABELS[asset.assetType];
                  const isSelected = selectedRefIds.includes(asset.id);
                  const imgUrl = resolveArtifactUrl(asset.previewUrl || asset.filePath);
                  const isProduct = asset.assetType === 'product_plate' || asset.lockMetadata.packagingLocked;

                  return (
                    <div
                      key={asset.id}
                      className={`flex flex-col rounded-[12px] border p-4 transition-all ${
                        isSelected
                          ? 'border-[#FF5A1F] bg-white/95 shadow-sm ring-1 ring-[#FF5A1F]/20'
                          : 'border-[#E2E8F0] bg-white/85 hover:border-[#FDBA74] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-semibold ${badge.color}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <h3 className="mt-2 truncate font-display text-[1.0625rem] font-bold text-[#0F172A]">
                            {asset.name}
                          </h3>
                          {asset.roleTag && (
                            <div className="truncate font-mono text-[13px] text-[#475569]">
                              {asset.roleTag}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleRefSelection(asset.id)}
                            title="Chọn làm ảnh Reference đo trần 3/6 ảnh"
                            className="h-[18px] w-[18px] cursor-pointer rounded-[4px] accent-[#FF5A1F]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleDeleteAsset(asset.id)}
                            className="rounded-[8px] p-1.5 text-[#475569] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                            title="Xóa tài sản"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Real Image Preview if sliced / uploaded */}
                      {imgUrl ? (
                        <div className="mt-3 overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC]">
                          <img
                            src={imgUrl}
                            alt={asset.name}
                            className="h-40 w-full object-contain"
                          />
                        </div>
                      ) : (
                        <div className="mt-3 flex h-32 flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 text-center text-[13.5px] text-[#475569]">
                          <ImageIcon className="h-5 w-5 shrink-0 text-[#EA580C]" />
                          <span>Chưa có ảnh — bấm Tạo Contact Sheet hoặc Upload</span>
                        </div>
                      )}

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
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
