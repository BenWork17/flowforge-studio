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
  character: { label: 'Nhân vật', color: 'text-cyan-300 border-cyan-500/35 bg-cyan-500/10' },
  location: { label: 'Bối cảnh', color: 'text-violet-300 border-violet-500/35 bg-violet-500/10' },
  prop: { label: 'Đạo cụ', color: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10' },
  style_plate: { label: 'Style Plate', color: 'text-pink-300 border-pink-500/35 bg-pink-500/10' },
  product_plate: { label: 'Product Plate (C3)', color: 'text-amber-300 border-amber-500/45 bg-amber-500/15' },
  contact_sheet: { label: 'Contact Sheet', color: 'text-sky-300 border-sky-500/35 bg-sky-500/10' },
  sliced_tile: { label: 'Tile Đã Cắt', color: 'text-teal-300 border-teal-500/35 bg-teal-500/10' },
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
    <div className="mx-auto max-w-[1440px] space-y-5 p-5">
      {/* Top Bible Switcher + Veo 3-Image / Omni 6-Image Live Limit Meter */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1E2636] bg-[#0D1119] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <BookOpen className="h-5 w-5 text-violet-400" />
          <span className="text-xs font-semibold text-slate-300">Visual Bible:</span>
          {bibles.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedBibleId(b.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                b.id === activeBible?.id
                  ? 'border-violet-500/55 bg-violet-500/15 text-violet-100'
                  : 'border-[#253045] bg-[#131823] text-slate-400 hover:text-slate-100'
              }`}
            >
              {b.name} ({b.assets.length})
            </button>
          ))}
        </div>

        {/* Live Reference Image Limit Meter */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-lg border border-[#242F44] bg-[#090C12] px-3 py-1.5 text-xs">
            <span className="text-slate-400">Đang chọn làm Ingredients: </span>
            <span className="font-mono font-bold text-slate-100 tabular-nums">{refCount} ảnh</span>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-semibold ${
              veoOk
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
            }`}
          >
            {veoOk ? <ShieldCheck className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            <span>Veo 3.1: {refCount}/3 (8s lock)</span>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-semibold ${
              omniOk
                ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
                : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
            }`}
          >
            {omniOk ? <ShieldCheck className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            <span>Omni Flash: {refCount}/6</span>
          </div>
        </div>
      </section>

      {loading && !activeBible ? (
        <div className="studio-panel rounded-xl p-8 text-center text-xs text-slate-400">
          Đang tải Visual Bible &amp; Asset Vault...
        </div>
      ) : activeBible ? (
        <div className="grid gap-5 xl:grid-cols-12">
          {/* Left Column: Style DNA + 2x2/3x3 Contact Sheet Builder & FFmpeg Grid-Slicer */}
          <div className="space-y-5 xl:col-span-5">
            {/* 2x2 / 3x3 Contact Sheet Builder & Local FFmpeg Auto Grid-Slicer */}
            <section className="studio-panel space-y-3.5 rounded-xl border-cyan-500/30 p-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#1E2636] pb-3">
                <div className="flex items-center gap-2">
                  <Scissors className="h-4 w-4 text-cyan-400" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Contact Sheet Builder &amp; Local FFmpeg Grid-Slicer
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Giảm 4x–9x tiền ảnh Nano Banana rồi cắt tự động bằng <code className="font-mono text-cyan-300">ffmpeg -vf crop</code>
                    </p>
                  </div>
                </div>
                <div className="flex rounded-lg border border-[#253045] bg-[#090C12] p-0.5">
                  <button
                    type="button"
                    onClick={() => setGridLayout('2x2')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] font-semibold ${
                      gridLayout === '2x2' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                    }`}
                  >
                    <Grid2x2 className="h-3 w-3" /> 2x2 (4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGridLayout('3x3')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] font-semibold ${
                      gridLayout === '3x3' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                    }`}
                  >
                    <Grid3x3 className="h-3 w-3" /> 3x3 (9)
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Tài sản đích để tạo / gắn lưới Contact Sheet
                </label>
                <select
                  value={slicerTargetId}
                  onChange={(e) => setSlicerTargetId(e.target.value)}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-2 text-xs text-slate-100"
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
              <div className="rounded-lg border border-[#222C3F] bg-[#090C12] p-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-violet-300">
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
                    className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                  >
                    {copiedPrompt ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedPrompt ? 'Đã copy' : 'Copy prompt'}</span>
                  </button>
                </div>
                <p className="font-mono text-[10px] leading-relaxed text-slate-300">
                  {nanoBananaGridPrompt}
                </p>
              </div>

              {/* 1-Click Local FFmpeg Demo Grid + Manual Image Upload & Slice */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={slicing || !slicerTargetId}
                  onClick={() => void handleDemoGridAndSlice()}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {slicing
                      ? 'FFmpeg đang tạo & cắt PNG...'
                      : `Tạo Contact Sheet mẫu ${gridLayout} & Cắt bằng FFmpeg local`}
                  </span>
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2A364F] bg-[#141B29] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/45">
                  <Upload className="h-3.5 w-3.5 text-cyan-400" />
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
            <section className="studio-panel space-y-3 rounded-xl p-4 text-xs">
              <div className="flex items-center justify-between border-b border-[#1E2636] pb-2.5">
                <h2 className="text-sm font-semibold text-slate-100">
                  Khóa Style DNA Toàn Kênh ({activeBible.name})
                </h2>
                <button
                  type="button"
                  disabled={savingBible}
                  onClick={() => void handleSaveBibleStyle()}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                >
                  <Save className="h-3 w-3" />
                  <span>{savingBible ? 'Đang lưu...' : 'Lưu DNA'}</span>
                </button>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Style Token</label>
                <textarea
                  rows={2}
                  value={styleToken}
                  onChange={(e) => setStyleToken(e.target.value)}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Lighting Lock</label>
                <input
                  type="text"
                  value={lightingLock}
                  onChange={(e) => setLightingLock(e.target.value)}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Lens Grammar</label>
                <input
                  type="text"
                  value={lensGrammar}
                  onChange={(e) => setLensGrammar(e.target.value)}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Global Negative Prompt</label>
                <input
                  type="text"
                  value={negativeGlobal}
                  onChange={(e) => setNegativeGlobal(e.target.value)}
                  className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-rose-200"
                />
              </div>

              {activeBible.colorPalette.length > 0 && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-400">Bảng màu khóa:</span>
                  {activeBible.colorPalette.map((hex) => (
                    <span
                      key={hex}
                      className="inline-flex items-center gap-1 rounded border border-[#242F44] bg-[#090C12] px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                    >
                      <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: hex }} />
                      {hex}
                    </span>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Asset Vault Gallery & Sliced PNGs */}
          <div className="studio-panel flex flex-col space-y-4 rounded-xl p-4 xl:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2636] pb-3">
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
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                      filterType === f.id
                        ? 'bg-cyan-500/20 text-cyan-200'
                        : 'bg-[#121723] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm tài sản</span>
              </button>
            </div>

            {showAddForm && (
              <form
                onSubmit={handleCreateAsset}
                className="grid gap-2.5 rounded-xl border border-cyan-500/35 bg-[#0C121D] p-3.5 text-xs sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Tên tài sản (VD: Trà Thảo Mộc Lon 330ml)"
                  className="rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
                />
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as BibleAssetType)}
                  className="rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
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
                  className="rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
                {newType === 'product_plate' ? (
                  <input
                    type="text"
                    value={newBrandLabel}
                    onChange={(e) => setNewBrandLabel(e.target.value)}
                    placeholder="Chữ nhãn gốc trên bao bì (chỉ lưu metadata, không viết lại trong prompt)"
                    className="rounded border border-amber-500/40 bg-[#090C12] px-2.5 py-1.5 text-xs text-amber-200"
                  />
                ) : (
                  <div className="flex items-center text-[11px] text-slate-400">
                    Token khóa hình ảnh nhất quán giữa các tập
                  </div>
                )}
                <textarea
                  rows={2}
                  value={newPromptToken}
                  onChange={(e) => setNewPromptToken(e.target.value)}
                  placeholder="Prompt DNA token..."
                  className="rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 font-mono text-[11px] text-slate-100 sm:col-span-2"
                />
                <div className="flex justify-end gap-2 sm:col-span-2">
                  <button type="button" onClick={() => setShowAddForm(false)} className="px-2.5 py-1 text-slate-400">
                    Hủy
                  </button>
                  <button type="submit" className="rounded bg-cyan-500 px-3 py-1.5 font-semibold text-slate-950">
                    Lưu vào Vault
                  </button>
                </div>
              </form>
            )}

            {/* Asset Cards Grid */}
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredAssets.map((asset: BibleAsset) => {
                const badge = ASSET_TYPE_LABELS[asset.assetType];
                const isSelected = selectedRefIds.includes(asset.id);
                const imgUrl = resolveArtifactUrl(asset.previewUrl || asset.filePath);
                const isProduct = asset.assetType === 'product_plate' || asset.lockMetadata.packagingLocked;

                return (
                  <div
                    key={asset.id}
                    className={`flex flex-col rounded-xl border p-3 transition-colors ${
                      isSelected
                        ? 'border-cyan-500/55 bg-[#101826]'
                        : 'border-[#20293B] bg-[#10141E]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${badge.color}`}>
                            {badge.label}
                          </span>
                          {asset.roleTag && (
                            <span className="font-mono text-[10px] text-slate-500">{asset.roleTag}</span>
                          )}
                        </div>
                        <h3 className="mt-1 truncate text-xs font-semibold text-slate-100">
                          {asset.name}
                        </h3>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRefSelection(asset.id)}
                          title="Chọn làm ảnh Reference đo trần 3/6 ảnh"
                          className="h-4 w-4 cursor-pointer accent-cyan-400"
                        />
                        <button
                          type="button"
                          onClick={() => void handleDeleteAsset(asset.id)}
                          className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Real Image Preview if sliced / uploaded */}
                    {imgUrl ? (
                      <div className="mt-2.5 overflow-hidden rounded-lg border border-[#242F44] bg-[#07090E]">
                        <img
                          src={imgUrl}
                          alt={asset.name}
                          className="h-36 w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="mt-2.5 flex h-24 items-center justify-center rounded-lg border border-dashed border-[#242F44] bg-[#090C12] text-[11px] text-slate-500">
                        <ImageIcon className="mr-1.5 h-4 w-4" />
                        <span>Chưa có ảnh — bấm Tạo Contact Sheet hoặc Upload</span>
                      </div>
                    )}

                    {/* C3 Zero-Redescription Reminder on product_plate */}
                    {isProduct && (
                      <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-200">
                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>
                          <strong>Luật C3 Zero-Redescription:</strong> Không viết lại chữ trên nhãn bao bì trong prompt và cấm xoay camera 360° nhanh.
                        </span>
                      </div>
                    )}

                    <p className="mt-2 line-clamp-3 font-mono text-[10px] leading-relaxed text-slate-400">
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
