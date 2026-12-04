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
  character: { label: 'Nhân vật', color: 'border-[#0284C7]/25 bg-[#0284C7]/10 text-[#0369A1]' },
  location: { label: 'Bối cảnh', color: 'border-[#92400E]/25 bg-[#FEF3C7] text-[#92400E]' },
  prop: { label: 'Đạo cụ', color: 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]' },
  style_plate: { label: 'Style Plate', color: 'border-[#92400E]/20 bg-[#92400E]/10 text-[#78350F]' },
  product_plate: { label: 'Product Plate (C3)', color: 'border-[#D97706]/30 bg-[#D97706]/12 text-[#B45309]' },
  contact_sheet: { label: 'Contact Sheet', color: 'border-[#0284C7]/25 bg-[#0284C7]/10 text-[#0369A1]' },
  sliced_tile: { label: 'Tile Đã Cắt', color: 'border-[#84CC16]/35 bg-[#84CC16]/18 text-[#3F6212]' },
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
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 font-sans text-[#1C1917]">
      {/* Top Bible Switcher + Veo 3-Image / Omni 6-Image Live Limit Meter */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-4 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#92400E]/20 bg-[#FEF3C7] text-[#92400E]">
            <BookOpen className="h-4 w-4" />
          </div>
          <span className="font-display text-sm font-normal text-[#1C1917]">Visual Bible:</span>
          {bibles.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedBibleId(b.id)}
              className={`rounded-[8px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
                b.id === activeBible?.id
                  ? 'border-[#92400E] bg-[#92400E] text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                  : 'border-[#E7E5E4] bg-white text-[#1C1917] hover:border-[#92400E] hover:text-[#92400E]'
              }`}
            >
              {b.name} (<span className="font-mono tabular-nums">{b.assets.length}</span>)
            </button>
          ))}
        </div>

        {/* Live Reference Image Limit Meter */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-1.5 text-xs">
            <span className="text-[#78716C]">Đang chọn làm Ingredients: </span>
            <span className="font-mono font-bold text-[#1C1917] tabular-nums">{refCount} ảnh</span>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums ${
              veoOk
                ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                : 'border-[#DC2626]/25 bg-[#DC2626]/10 text-[#DC2626]'
            }`}
          >
            {veoOk ? <ShieldCheck className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            <span>Veo 3.1: {refCount}/3 (8s lock)</span>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums ${
              omniOk
                ? 'border-[#0284C7]/25 bg-[#0284C7]/10 text-[#0369A1]'
                : 'border-[#DC2626]/25 bg-[#DC2626]/10 text-[#DC2626]'
            }`}
          >
            {omniOk ? <ShieldCheck className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            <span>Omni Flash: {refCount}/6</span>
          </div>
        </div>
      </section>

      {loading && !activeBible ? (
        <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-8 text-center text-xs text-[#78716C] shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
          Đang tải Visual Bible &amp; Asset Vault...
        </div>
      ) : activeBible ? (
        <div className="grid gap-6 xl:grid-cols-12">
          {/* Left Column: Style DNA + 2x2/3x3 Contact Sheet Builder & FFmpeg Grid-Slicer */}
          <div className="space-y-5 xl:col-span-5">
            {/* 2x2 / 3x3 Contact Sheet Builder & Local FFmpeg Auto Grid-Slicer */}
            <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#92400E]/20 bg-[#FEF3C7] text-[#92400E]">
                    <Scissors className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-normal text-[#1C1917]">
                      Contact Sheet Builder &amp; Local FFmpeg Grid-Slicer
                    </h2>
                    <p className="text-[11px] text-[#78716C]">
                      Giảm 4x–9x tiền ảnh Nano Banana rồi cắt tự động bằng{' '}
                      <code className="rounded-[4px] border border-[#E7E5E4] bg-white px-1 py-0.5 font-mono text-[10px] text-[#92400E]">
                        ffmpeg -vf crop
                      </code>
                    </p>
                  </div>
                </div>
                <div className="flex rounded-[8px] border border-[#E7E5E4] bg-[#FEF3C7]/60 p-1">
                  <button
                    type="button"
                    onClick={() => setGridLayout('2x2')}
                    className={`inline-flex items-center gap-1 rounded-[4px] px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                      gridLayout === '2x2'
                        ? 'bg-[#92400E] text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                        : 'text-[#57534E] hover:bg-white hover:text-[#1C1917]'
                    }`}
                  >
                    <Grid2x2 className="h-3 w-3" /> 2x2 (4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGridLayout('3x3')}
                    className={`inline-flex items-center gap-1 rounded-[4px] px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                      gridLayout === '3x3'
                        ? 'bg-[#92400E] text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                        : 'text-[#57534E] hover:bg-white hover:text-[#1C1917]'
                    }`}
                  >
                    <Grid3x3 className="h-3 w-3" /> 3x3 (9)
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                  Tài sản đích để tạo / gắn lưới Contact Sheet
                </label>
                <select
                  value={slicerTargetId}
                  onChange={(e) => setSlicerTargetId(e.target.value)}
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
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

              {/* Generated Nano Banana Grid Prompt */}
              <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-3.5">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#92400E]">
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
                    className="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[11px] font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7]"
                  >
                    {copiedPrompt ? <Check className="h-3 w-3 text-[#15803D]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedPrompt ? 'Đã copy' : 'Copy prompt'}</span>
                  </button>
                </div>
                <p className="font-mono text-[11px] leading-relaxed text-[#57534E]">
                  {nanoBananaGridPrompt}
                </p>
              </div>

              {/* 1-Click Local FFmpeg Demo Grid + Manual Image Upload & Slice */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={slicing || !slicerTargetId}
                  onClick={() => void handleDemoGridAndSlice()}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-[#92400E] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {slicing
                      ? 'FFmpeg đang tạo & cắt PNG...'
                      : `Tạo Contact Sheet mẫu ${gridLayout} & Cắt bằng FFmpeg local`}
                  </span>
                </button>
                <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#92400E] bg-transparent px-3 py-2 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Tải ảnh &amp; Cắt</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => void handleUploadAndSlice(e)}
                  />
                </label>
              </div>
            </section>

            {/* Structured Bible Style DNA Editor */}
            <section className="space-y-3.5 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 text-xs shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
              <div className="flex items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3">
                <h2 className="font-display text-base font-normal text-[#1C1917]">
                  Khóa Style DNA Toàn Kênh ({activeBible.name})
                </h2>
                <button
                  type="button"
                  disabled={savingBible}
                  onClick={() => void handleSaveBibleStyle()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[#92400E] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingBible ? 'Đang lưu...' : 'Lưu DNA'}</span>
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">Style Token</label>
                <textarea
                  rows={2}
                  value={styleToken}
                  onChange={(e) => setStyleToken(e.target.value)}
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-[11px] text-[#1C1917] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">Lighting Lock</label>
                <input
                  type="text"
                  value={lightingLock}
                  onChange={(e) => setLightingLock(e.target.value)}
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-[11px] text-[#1C1917] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">Lens Grammar</label>
                <input
                  type="text"
                  value={lensGrammar}
                  onChange={(e) => setLensGrammar(e.target.value)}
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-[11px] text-[#1C1917] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">Global Negative Prompt</label>
                <input
                  type="text"
                  value={negativeGlobal}
                  onChange={(e) => setNegativeGlobal(e.target.value)}
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-[11px] text-[#B91C1C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>

              {activeBible.colorPalette.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs font-medium text-[#78716C]">Bảng màu khóa:</span>
                  {activeBible.colorPalette.map((hex) => (
                    <span
                      key={hex}
                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#E7E5E4] bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-[#1C1917]"
                    >
                      <span
                        className="h-3 w-3 rounded-[4px] border border-[#E7E5E4]"
                        style={{ backgroundColor: hex }}
                      />
                      {hex}
                    </span>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Asset Vault Gallery & Sliced PNGs */}
          <div className="flex flex-col space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)] xl:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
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
                    className={`rounded-[4px] border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      filterType === f.id
                        ? 'border-[#92400E] bg-[#92400E] text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                        : 'border-[#E7E5E4] bg-white text-[#1C1917] hover:border-[#92400E] hover:text-[#92400E]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm tài sản</span>
              </button>
            </div>

            {showAddForm && (
              <form
                onSubmit={handleCreateAsset}
                className="grid gap-2.5 rounded-[8px] border border-[#92400E]/30 bg-white p-4 text-xs shadow-[0_4px_16px_rgba(146,64,14,0.10)] sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Tên tài sản (VD: Trà Thảo Mộc Lon 330ml)"
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as BibleAssetType)}
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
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
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
                {newType === 'product_plate' ? (
                  <input
                    type="text"
                    value={newBrandLabel}
                    onChange={(e) => setNewBrandLabel(e.target.value)}
                    placeholder="Chữ nhãn gốc trên bao bì (chỉ lưu metadata, không viết lại trong prompt)"
                    className="rounded-[8px] border border-[#D97706]/45 bg-[#FEF3C7]/35 px-3 py-2 text-xs text-[#92400E] placeholder:text-[#78716C] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                  />
                ) : (
                  <div className="flex items-center text-[11px] text-[#78716C]">
                    Token khóa hình ảnh nhất quán giữa các tập
                  </div>
                )}
                <textarea
                  rows={2}
                  value={newPromptToken}
                  onChange={(e) => setNewPromptToken(e.target.value)}
                  placeholder="Prompt DNA token..."
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-[11px] text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none sm:col-span-2"
                />
                <div className="flex justify-end gap-2 sm:col-span-2">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="rounded-[8px] px-3 py-1.5 text-xs font-medium text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#1C1917]"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="rounded-[8px] bg-[#92400E] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
                  >
                    Lưu vào Vault
                  </button>
                </div>
              </form>
            )}

            {/* Asset Cards Grid */}
            <div className="grid gap-4 sm:grid-cols-2">
              {filteredAssets.map((asset: BibleAsset) => {
                const badge = ASSET_TYPE_LABELS[asset.assetType];
                const isSelected = selectedRefIds.includes(asset.id);
                const imgUrl = resolveArtifactUrl(asset.previewUrl || asset.filePath);
                const isProduct = asset.assetType === 'product_plate' || asset.lockMetadata.packagingLocked;

                return (
                  <div
                    key={asset.id}
                    className={`flex flex-col rounded-[8px] border p-4 transition-all ${
                      isSelected
                        ? 'border-[#92400E] bg-white shadow-[0_4px_16px_rgba(146,64,14,0.10)] ring-1 ring-[#92400E]/15'
                        : 'border-[#E7E5E4] bg-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] hover:border-[#92400E]/45 hover:shadow-[0_2px_8px_rgba(146,64,14,0.08)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-[4px] border px-2 py-0.5 font-mono text-[10px] font-semibold ${badge.color}`}
                          >
                            {badge.label}
                          </span>
                          {asset.roleTag && (
                            <span className="font-mono text-[10px] text-[#78716C]">{asset.roleTag}</span>
                          )}
                        </div>
                        <h3 className="mt-1.5 truncate font-display text-sm font-normal text-[#1C1917]">
                          {asset.name}
                        </h3>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRefSelection(asset.id)}
                          title="Chọn làm ảnh Reference đo trần 3/6 ảnh"
                          className="h-4 w-4 cursor-pointer rounded-[4px] accent-[#92400E]"
                        />
                        <button
                          type="button"
                          onClick={() => void handleDeleteAsset(asset.id)}
                          className="rounded-[8px] p-1 text-[#78716C] transition-colors hover:bg-[#DC2626]/10 hover:text-[#DC2626]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Real Image Preview if sliced / uploaded (rounded-[16px] lg gallery radius per DESIGN.md) */}
                    {imgUrl ? (
                      <div className="mt-3 overflow-hidden rounded-[16px] border border-[#E7E5E4] bg-[#FEF3C7]/35 shadow-[0_2px_8px_rgba(146,64,14,0.08)]">
                        <img
                          src={imgUrl}
                          alt={asset.name}
                          className="h-36 w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="mt-3 flex h-24 items-center justify-center rounded-[16px] border border-dashed border-[#D6D3D1] bg-[#FEF3C7]/30 px-3 text-center text-[11px] text-[#78716C]">
                        <ImageIcon className="mr-1.5 h-4 w-4 shrink-0 text-[#92400E]/60" />
                        <span>Chưa có ảnh — bấm Tạo Contact Sheet hoặc Upload</span>
                      </div>
                    )}

                    {/* C3 Zero-Redescription Reminder on product_plate */}
                    {isProduct && (
                      <div className="mt-2.5 flex items-start gap-1.5 rounded-[8px] border border-[#D97706]/30 bg-[#D97706]/10 px-2.5 py-2 text-[11px] text-[#92400E]">
                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                        <span>
                          <strong>Luật C3 Zero-Redescription:</strong> Không viết lại chữ trên nhãn bao bì trong prompt và cấm xoay camera 360° nhanh.
                        </span>
                      </div>
                    )}

                    <p className="mt-2.5 line-clamp-3 font-mono text-[11px] leading-relaxed text-[#57534E]">
                      {asset.promptToken || '(Chưa có Prompt DNA token)'}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
