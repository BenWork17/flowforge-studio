import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Database,
  FileText,
  Layers,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  EXPLAINER_SCENE_RENDERERS,
  type ExplainerArchEdge,
  type ExplainerArchNode,
  type ExplainerBarItem,
  type ExplainerCodeLine,
  type ExplainerCurveType,
  type ExplainerKpiCard,
  type ExplainerMapPin,
  type ExplainerOrbitItem,
  type ExplainerScene,
  type ExplainerSceneData,
  type ExplainerSceneTemplateId,
  type ExplainerTimelineStep,
  type ExplainerTransition,
} from '@shared/index';

interface ExplainerSceneEditorProps {
  scenes: ExplainerScene[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onChangeScenes: (nextScenes: ExplainerScene[]) => void;
}

const TRANSITION_OPTIONS: Array<{ id: ExplainerTransition; label: string }> = [
  { id: 'fade', label: 'Mờ dần (Fade)' },
  { id: 'slide_left', label: 'Trượt ngang (Slide)' },
  { id: 'zoom_push', label: 'Thu phóng (Zoom Push)' },
  { id: 'wipe', label: 'Quét màn (Wipe)' },
  { id: 'cut', label: 'Cắt thẳng (Cut)' },
];

const CURVE_OPTIONS: Array<{ id: ExplainerCurveType; label: string }> = [
  { id: 'sigmoid', label: 'Sigmoid — Đường cong chữ S' },
  { id: 'exponential', label: 'Exponential — Hàm mũ bứt phá' },
  { id: 'compound', label: 'Compound — Lãi kép tăng tốc' },
  { id: 'bell_curve', label: 'Gaussian — Chuông phân phối chuẩn' },
  { id: 'sine_wave', label: 'Sine Wave — Chu kỳ dao động' },
  { id: 'parabola', label: 'Parabola — Bậc hai tăng trưởng' },
];

const NODE_TIERS: Array<{ id: NonNullable<ExplainerArchNode['tier']>; label: string }> = [
  { id: 'client', label: 'Client' },
  { id: 'edge', label: 'Edge' },
  { id: 'service', label: 'Service' },
  { id: 'data', label: 'Data/DB' },
  { id: 'ai', label: 'AI Engine' },
];

const CODE_KINDS: Array<{ id: ExplainerCodeLine['kind']; label: string }> = [
  { id: 'context', label: 'Bình thường' },
  { id: 'add', label: '+ Thêm' },
  { id: 'remove', label: '- Xóa' },
  { id: 'highlight', label: 'Nổi bật' },
  { id: 'comment', label: '// Ghi chú' },
];

function hydrateDefaultDataForTemplate(
  templateId: ExplainerSceneTemplateId,
  existing: ExplainerSceneData,
): ExplainerSceneData {
  const next: ExplainerSceneData = { ...existing };
  if (templateId === 'bar_chart_race' && (!next.bars || next.bars.length === 0)) {
    next.bars = [
      { label: 'Mức cũ', value: 34, unit: '%' },
      { label: 'Trung bình ngành', value: 60, unit: '%' },
      { label: 'Phương án mới', value: 94, unit: '%', highlight: true },
    ];
  } else if (templateId === 'system_arch_flow' && (!next.nodes || next.nodes.length === 0)) {
    next.nodes = [
      { id: 'in', label: 'Đầu vào', sublabel: 'Client', x: 18, y: 50, tier: 'client' },
      { id: 'core', label: 'Lõi 60fps', sublabel: 'Canvas + AI', x: 52, y: 34, tier: 'ai' },
      { id: 'db', label: 'Kho Dữ Liệu', sublabel: 'SQLite', x: 52, y: 74, tier: 'data' },
      { id: 'out', label: 'Xuất MP4', sublabel: 'FFmpeg CFR', x: 84, y: 50, tier: 'service' },
    ];
    next.edges = [
      { from: 'in', to: 'core', label: 'Stream', animated: true },
      { from: 'core', to: 'db', label: 'Lưu', animated: true },
      { from: 'core', to: 'out', label: 'Encode', animated: true },
    ];
  } else if (templateId === 'code_terminal_diff' && (!next.codeLines || next.codeLines.length === 0)) {
    next.codeLines = [
      { text: '// Nâng cấp luồng render 60fps', kind: 'comment' },
      { text: '- const out = slowCloudRender(scenes);', kind: 'remove' },
      { text: '+ const out = streamFfmpegPipe(scenes, { fps: 60 });', kind: 'add' },
      { text: '  return attachToBridgeShot(out);', kind: 'highlight' },
    ];
  } else if (templateId === 'vox_map_pins' && (!next.mapPins || next.mapPins.length === 0)) {
    next.mapPins = [
      { label: 'Hà Nội', sublabel: 'Trung tâm', x: 32, y: 40, value: 'Hub #1', primary: true },
      { label: 'TP.HCM', sublabel: 'Thương mại', x: 50, y: 66, value: '+35%' },
      { label: 'Tokyo', sublabel: 'Công nghệ', x: 78, y: 36, value: 'R&D' },
    ];
  } else if (templateId === 'math_curve_graph' && !next.curveType) {
    next.curveType = 'sigmoid';
    next.curveLabel = 'Đường cong tăng trưởng';
    next.formulaText = 'f(t) = L / (1 + e⁻ᵏᵗ)';
    next.xAxisLabel = 'Thời gian';
    next.yAxisLabel = 'Hiệu quả';
  } else if (templateId === 'algo_sort_bars' && (!next.algoValues || next.algoValues.length === 0)) {
    next.algoName = 'Sắp xếp trực quan theo bước';
    next.algoValues = [76, 32, 91, 45, 64, 21, 84, 52];
  } else if (templateId === 'kurzgesagt_orbit' && (!next.orbitItems || next.orbitItems.length === 0)) {
    next.orbitCenterLabel = 'Lõi hệ thống';
    next.orbitItems = [
      { label: 'Vòng lõi', sublabel: 'Động lực chính', radiusPct: 44 },
      { label: 'Vòng tương tác', sublabel: 'Phản hồi nhanh', radiusPct: 68 },
      { label: 'Vòng mở rộng', sublabel: 'Quy mô lớn', radiusPct: 90 },
    ];
  } else if (templateId === 'split_compare_vs' && (!next.compareLeft || !next.compareRight)) {
    next.compareLeft = next.compareLeft ?? {
      heading: 'Cách làm cũ',
      badge: 'Giới hạn',
      points: ['Chậm và tốn credit API', 'Chữ dễ mờ hoặc sai dấu tiếng Việt', 'Khó sửa từng giây'],
    };
    next.compareRight = next.compareRight ?? {
      heading: 'Code Explainer 60fps',
      badge: 'Tối ưu',
      points: ['Chi phí $0 API · 60fps mượt', 'Chữ tiếng Việt nét 100%', 'Chỉnh sửa tức thì từng cảnh'],
    };
  } else if (templateId === 'dossier_timeline' && (!next.timelineSteps || next.timelineSteps.length === 0)) {
    next.timelineSteps = [
      { yearOrTag: 'MỐC 01', heading: 'Khởi nguồn', detail: 'Vấn đề bắt đầu xuất hiện trong hệ thống.' },
      { yearOrTag: 'MỐC 02', heading: 'Bước ngoặt', detail: 'Thay đổi kiến trúc giúp bứt phá tốc độ.', highlight: true },
      { yearOrTag: 'MỐC 03', heading: 'Chuẩn mới', detail: 'Tối ưu toàn chuỗi sản xuất video.' },
    ];
  } else if (templateId === 'bento_keynote_grid' && (!next.kpiCards || next.kpiCards.length === 0)) {
    next.kpiCards = [
      { label: 'Chi phí API', value: '$0', delta: 'Chạy 100% cục bộ', accent: true },
      { label: 'Tốc độ khung hình', value: '60 FPS', detail: 'Chuẩn H.264 CFR' },
      { label: 'Kiểm lỗi chữ', value: 'Readcheck', detail: 'Tự động từng cảnh' },
    ];
  }
  return next;
}

export function ExplainerSceneEditor({
  scenes,
  activeIndex,
  onSelectIndex,
  onChangeScenes,
}: ExplainerSceneEditorProps): React.ReactElement {
  const [editorTab, setEditorTab] = useState<'content' | 'data'>('content');

  const safeIndex = Math.max(0, Math.min(activeIndex, Math.max(0, scenes.length - 1)));
  const activeScene = scenes[safeIndex];

  const updateActiveScene = (patch: Partial<ExplainerScene>): void => {
    if (!activeScene) return;
    const next = scenes.map((sc, idx) => (idx === safeIndex ? { ...sc, ...patch } : sc));
    onChangeScenes(next);
  };

  const updateActiveData = (patch: Partial<ExplainerSceneData>): void => {
    if (!activeScene) return;
    updateActiveScene({ data: { ...activeScene.data, ...patch } });
  };

  const handleChangeTemplate = (templateId: ExplainerSceneTemplateId): void => {
    if (!activeScene) return;
    const desc = EXPLAINER_SCENE_RENDERERS.find((r) => r.id === templateId);
    updateActiveScene({
      templateId,
      durationSec: activeScene.durationSec || desc?.defaultDurationSec || 4.5,
      data: hydrateDefaultDataForTemplate(templateId, activeScene.data ?? {}),
    });
  };

  const handleAddScene = (): void => {
    const newIdx = scenes.length;
    const tpl: ExplainerSceneTemplateId = newIdx === 0 ? 'hook_kinetic' : 'bento_keynote_grid';
    const newScene: ExplainerScene = {
      id: `sc_${Date.now().toString(36)}_${newIdx}`,
      index: newIdx,
      templateId: tpl,
      eyebrow: `PHẦN ${newIdx + 1}`,
      title: `Ý Chính Cảnh ${newIdx + 1}`,
      subtitle: '',
      bullets: ['Điểm nhấn số 1', 'Điểm nhấn số 2'],
      narrationVi: `Giải thích ngắn gọn nội dung quan trọng của cảnh số ${newIdx + 1}.`,
      durationSec: 4.5,
      transition: 'fade',
      seed: 1100 + newIdx * 103,
      data: hydrateDefaultDataForTemplate(tpl, {}),
    };
    const next = [...scenes, newScene].map((s, idx) => ({ ...s, index: idx }));
    onChangeScenes(next);
    onSelectIndex(newIdx);
  };

  const handleDuplicateScene = (): void => {
    if (!activeScene || scenes.length >= 20) return;
    const cloned: ExplainerScene = {
      ...activeScene,
      id: `sc_${Date.now().toString(36)}_dup`,
      title: `${activeScene.title} (Bản sao)`,
      seed: activeScene.seed + 37,
      bullets: [...activeScene.bullets],
      data: structuredClone(activeScene.data),
    };
    const next = [
      ...scenes.slice(0, safeIndex + 1),
      cloned,
      ...scenes.slice(safeIndex + 1),
    ].map((s, idx) => ({ ...s, index: idx }));
    onChangeScenes(next);
    onSelectIndex(safeIndex + 1);
  };

  const handleMoveScene = (dir: -1 | 1): void => {
    const target = safeIndex + dir;
    if (target < 0 || target >= scenes.length) return;
    const next = [...scenes];
    const tmp = next[safeIndex]!;
    next[safeIndex] = next[target]!;
    next[target] = tmp;
    onChangeScenes(next.map((s, idx) => ({ ...s, index: idx })));
    onSelectIndex(target);
  };

  const handleDeleteScene = (): void => {
    if (scenes.length <= 1) return;
    const next = scenes
      .filter((_, idx) => idx !== safeIndex)
      .map((s, idx) => ({ ...s, index: idx }));
    onChangeScenes(next);
    onSelectIndex(Math.max(0, safeIndex - 1));
  };

  const activeRenderer = EXPLAINER_SCENE_RENDERERS.find((r) => r.id === activeScene?.templateId);

  return (
    <div className="glass-card flex flex-col gap-3.5 p-4">
      {/* Header & Scene Management Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-display text-[16px] font-bold text-[#0F172A]">
          <Layers className="h-4.5 w-4.5 text-[#EA580C]" />
          <span>Danh sách Cảnh ({scenes.length})</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={scenes.length >= 20}
            onClick={handleAddScene}
            className="btn-secondary min-h-[34px] px-2.5 py-1 text-[13px]"
          >
            <Plus className="h-4 w-4 text-[#EA580C]" />
            <span>Thêm cảnh</span>
          </button>
          <button
            type="button"
            disabled={!activeScene || scenes.length >= 20}
            onClick={handleDuplicateScene}
            title="Nhân bản cảnh đang chọn"
            className="btn-ghost min-h-[34px] border border-[#E2E8F0] px-2 text-[13px]"
          >
            <Copy className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={safeIndex <= 0}
            onClick={() => handleMoveScene(-1)}
            title="Đưa cảnh lên trước"
            className="btn-ghost min-h-[34px] border border-[#E2E8F0] px-2 text-[13px]"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={safeIndex >= scenes.length - 1}
            onClick={() => handleMoveScene(1)}
            title="Đưa cảnh xuống sau"
            className="btn-ghost min-h-[34px] border border-[#E2E8F0] px-2 text-[13px]"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={scenes.length <= 1}
            onClick={handleDeleteScene}
            title="Xóa cảnh đang chọn"
            className="btn-ghost min-h-[34px] border border-[#FECACA] px-2 text-[13px] text-[#DC2626] hover:bg-[#FEF2F2]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Horizontal Compact Scene Pill Strip */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {scenes.map((sc, idx) => {
          const isSel = idx === safeIndex;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => onSelectIndex(idx)}
              className={`flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-[9px] border px-3 py-1.5 text-left transition-all ${
                isSel
                  ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C] shadow-sm'
                  : 'border-[#E2E8F0] bg-white/80 text-[#334155] hover:border-[#FDBA74]'
              }`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-[6px] font-mono text-[13px] font-bold ${
                  isSel ? 'bg-[#FF5A1F] text-white' : 'bg-[#F1F5F9] text-[#475569]'
                }`}
              >
                {idx + 1}
              </span>
              <div className="max-w-[140px]">
                <div className="truncate text-[13.5px] font-bold leading-tight">{sc.title}</div>
                <div className="font-mono text-[13px] text-[#64748B] tabular-nums">{sc.durationSec}s</div>
              </div>
            </button>
          );
        })}
      </div>

      {activeScene && (
        <div className="space-y-3.5 rounded-[11px] border border-[#E2E8F0] bg-white/90 p-3.5">
          {/* Sub-tabs: Content vs Structured Visual Data */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
            <div className="inline-flex rounded-[9px] border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
              <button
                type="button"
                onClick={() => setEditorTab('content')}
                className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] px-3 text-[13.5px] font-bold transition-colors ${
                  editorTab === 'content'
                    ? 'bg-[#FF5A1F] text-white shadow-sm'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <FileText className="h-4 w-4" />
                <span>Nội dung &amp; Lời thoại</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorTab('data')}
                className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] px-3 text-[13.5px] font-bold transition-colors ${
                  editorTab === 'data'
                    ? 'bg-[#FF5A1F] text-white shadow-sm'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Database className="h-4 w-4" />
                <span>Dữ liệu Đồ họa</span>
              </button>
            </div>

            <span className="font-mono text-[13px] font-semibold text-[#64748B]">
              Cảnh #{safeIndex + 1} · Cập nhật live 60fps
            </span>
          </div>

          {/* Template Picker (Always visible at top of active scene) */}
          <div className="space-y-1">
            <label className="block text-[13.5px] font-bold text-[#0F172A]">
              Loại đồ họa chuyển động (12 Renderer)
            </label>
            <select
              value={activeScene.templateId}
              onChange={(e) => handleChangeTemplate(e.target.value as ExplainerSceneTemplateId)}
              className="input-control min-h-[40px] w-full text-[14px] font-semibold"
            >
              {EXPLAINER_SCENE_RENDERERS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.labelVi} ({r.labelEn})
                </option>
              ))}
            </select>
            {activeRenderer && (
              <p className="text-[13px] text-[#475569]">{activeRenderer.summaryVi}</p>
            )}
          </div>

          {editorTab === 'content' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-[13px] font-bold text-[#334155]">
                    Nhãn mở đầu (Eyebrow)
                  </label>
                  <input
                    type="text"
                    value={activeScene.eyebrow}
                    onChange={(e) => updateActiveScene({ eyebrow: e.target.value })}
                    placeholder="VD: GIẢI MÃ CÔNG NGHỆ"
                    className="input-control min-h-[38px] w-full text-[14px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[13px] font-bold text-[#334155]">
                    Chuyển cảnh (Transition)
                  </label>
                  <select
                    value={activeScene.transition}
                    onChange={(e) =>
                      updateActiveScene({ transition: e.target.value as ExplainerTransition })
                    }
                    className="input-control min-h-[38px] w-full text-[14px]"
                  >
                    {TRANSITION_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[13px] font-bold text-[#334155]">
                  Tiêu đề chính (Headline)
                </label>
                <input
                  type="text"
                  value={activeScene.title}
                  onChange={(e) => updateActiveScene({ title: e.target.value })}
                  placeholder="Tiêu đề ngắn gọn, sắc nét..."
                  className="input-control min-h-[40px] w-full text-[14.5px] font-semibold"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[13px] font-bold text-[#334155]">
                  Phụ đề phụ (Subtitle — tùy chọn)
                </label>
                <input
                  type="text"
                  value={activeScene.subtitle}
                  onChange={(e) => updateActiveScene({ subtitle: e.target.value })}
                  placeholder="Câu bổ trợ ngắn 1 dòng..."
                  className="input-control min-h-[38px] w-full text-[14px]"
                />
              </div>

              {/* Duration & Optional Accent Override */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[13px] font-bold text-[#334155]">
                    <span>Thời lượng cảnh</span>
                    <span className="font-mono text-[#EA580C] tabular-nums">
                      {activeScene.durationSec.toFixed(1)} giây
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={15}
                    step={0.5}
                    value={activeScene.durationSec}
                    onChange={(e) => updateActiveScene({ durationSec: Number(e.target.value) })}
                    className="h-2.5 w-full cursor-pointer accent-[#FF5A1F]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[13px] font-bold text-[#334155]">
                    Màu nhấn riêng (tùy chọn)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={activeScene.accentColor || '#FF5A1F'}
                      onChange={(e) => updateActiveScene({ accentColor: e.target.value })}
                      className="h-[36px] w-12 cursor-pointer rounded-[7px] border border-[#CBD5E1] bg-white p-0.5"
                    />
                    <span className="font-mono text-[13px] text-[#475569]">
                      {activeScene.accentColor || 'Theo Style'}
                    </span>
                    {activeScene.accentColor && (
                      <button
                        type="button"
                        onClick={() => updateActiveScene({ accentColor: undefined })}
                        className="btn-ghost min-h-[32px] px-2 text-[13px] text-[#64748B]"
                        title="Về màu mặc định của Style"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Metric Fields (Hook / CTA) */}
              {(activeScene.templateId === 'hook_kinetic' ||
                activeScene.templateId === 'cta_takeaway_card') && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-[13px] font-bold text-[#334155]">
                      Nhãn chỉ số nổi bật
                    </label>
                    <input
                      type="text"
                      value={activeScene.metricLabel ?? ''}
                      onChange={(e) =>
                        updateActiveScene({ metricLabel: e.target.value || undefined })
                      }
                      placeholder="VD: CHI PHÍ API"
                      className="input-control min-h-[38px] w-full text-[14px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[13px] font-bold text-[#334155]">
                      Giá trị chỉ số / Nhãn CTA
                    </label>
                    <input
                      type="text"
                      value={activeScene.metricValue ?? ''}
                      onChange={(e) =>
                        updateActiveScene({ metricValue: e.target.value || undefined })
                      }
                      placeholder="VD: $0 · 60 FPS"
                      className="input-control min-h-[38px] w-full font-mono text-[14px] font-bold"
                    />
                  </div>
                </div>
              )}

              {/* Bullets (Hook / CTA) */}
              {(activeScene.templateId === 'hook_kinetic' ||
                activeScene.templateId === 'cta_takeaway_card') && (
                <div className="space-y-1">
                  <label className="block text-[13px] font-bold text-[#334155]">
                    Các ý chính (mỗi dòng 1 ý, tối đa 4 dòng)
                  </label>
                  <textarea
                    rows={3}
                    value={activeScene.bullets.join('\n')}
                    onChange={(e) =>
                      updateActiveScene({
                        bullets: e.target.value
                          .split('\n')
                          .map((line) => line.trim())
                          .filter(Boolean)
                          .slice(0, 4),
                      })
                    }
                    placeholder="Ý cốt lõi 1&#10;Ý cốt lõi 2&#10;Ý cốt lõi 3"
                    className="input-control w-full px-3 py-2 text-[14px] leading-relaxed"
                  />
                </div>
              )}

              {/* Vietnamese Voiceover & Subtitle Text */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[13px] font-bold text-[#334155]">
                    Lời thoại Tiếng Việt (`narrationVi` — dùng cho TTS &amp; phụ đề .ass)
                  </label>
                  <span className="font-mono text-[13px] text-[#64748B]">
                    {activeScene.narrationVi.trim()
                      ? `${activeScene.narrationVi.trim().split(/\s+/).length} từ`
                      : '0 từ'}
                  </span>
                </div>
                <textarea
                  rows={3}
                  value={activeScene.narrationVi}
                  onChange={(e) => updateActiveScene({ narrationVi: e.target.value })}
                  placeholder="Viết câu thuyết minh tiếng Việt khớp với thời lượng cảnh..."
                  className="input-control w-full px-3 py-2 text-[14px] leading-relaxed"
                />
              </div>
            </div>
          ) : (
            <div className="max-h-[470px] space-y-3 overflow-y-auto pr-1">
              <StructuredSceneDataEditor
                scene={activeScene}
                onChangeScene={updateActiveScene}
                onChangeData={updateActiveData}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Context-Aware Structured Data Editors for ALL 12 Scene Templates
// ============================================================================

interface StructuredSceneDataEditorProps {
  scene: ExplainerScene;
  onChangeScene: (patch: Partial<ExplainerScene>) => void;
  onChangeData: (patch: Partial<ExplainerSceneData>) => void;
}

function StructuredSceneDataEditor({
  scene,
  onChangeScene,
  onChangeData,
}: StructuredSceneDataEditorProps): React.ReactElement {
  const { templateId, data } = scene;

  if (templateId === 'bar_chart_race') {
    const bars: ExplainerBarItem[] = data.bars ?? [];
    const setBars = (next: ExplainerBarItem[]): void => onChangeData({ bars: next });
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-bold text-[#0F172A]">Thanh dữ liệu Biểu đồ Cột</span>
          <button
            type="button"
            onClick={() => setBars([...bars, { label: `Mục ${bars.length + 1}`, value: 75, unit: '%' }])}
            className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
          >
            <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm cột
          </button>
        </div>
        {bars.map((bar, i) => (
          <div key={i} className="grid grid-cols-12 items-center gap-2 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2">
            <input
              type="text"
              value={bar.label}
              onChange={(e) => setBars(bars.map((b, idx) => (idx === i ? { ...b, label: e.target.value } : b)))}
              placeholder="Nhãn"
              className="input-control col-span-5 min-h-[34px] text-[13.5px]"
            />
            <input
              type="number"
              value={bar.value}
              onChange={(e) => setBars(bars.map((b, idx) => (idx === i ? { ...b, value: Number(e.target.value) || 0 } : b)))}
              className="input-control col-span-3 min-h-[34px] font-mono text-[13.5px]"
            />
            <input
              type="text"
              value={bar.unit ?? ''}
              onChange={(e) => setBars(bars.map((b, idx) => (idx === i ? { ...b, unit: e.target.value } : b)))}
              placeholder="Đơn vị"
              className="input-control col-span-2 min-h-[34px] text-[13px]"
            />
            <div className="col-span-2 flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() =>
                  setBars(bars.map((b, idx) => (idx === i ? { ...b, highlight: !b.highlight } : b)))
                }
                title="Đánh dấu nổi bật Top 1"
                className={`min-h-[32px] cursor-pointer rounded-[6px] px-2 text-[13px] font-bold ${
                  bar.highlight ? 'bg-[#FF5A1F] text-white' : 'border border-[#CBD5E1] bg-white text-[#475569]'
                }`}
              >
                Top
              </button>
              <button
                type="button"
                onClick={() => setBars(bars.filter((_, idx) => idx !== i))}
                className="min-h-[32px] cursor-pointer rounded-[6px] px-1.5 text-[#DC2626] hover:bg-[#FEF2F2]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (templateId === 'system_arch_flow') {
    const nodes: ExplainerArchNode[] = data.nodes ?? [];
    const edges: ExplainerArchEdge[] = data.edges ?? [];
    const setNodes = (next: ExplainerArchNode[]): void => onChangeData({ nodes: next });
    const setEdges = (next: ExplainerArchEdge[]): void => onChangeData({ edges: next });
    return (
      <div className="space-y-3.5">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-bold text-[#0F172A]">Khối Hệ thống (Nodes)</span>
            <button
              type="button"
              onClick={() =>
                setNodes([
                  ...nodes,
                  {
                    id: `n${nodes.length + 1}`,
                    label: `Dịch vụ ${nodes.length + 1}`,
                    sublabel: 'Module',
                    x: Math.min(86, 20 + nodes.length * 16),
                    y: nodes.length % 2 === 0 ? 35 : 70,
                    tier: 'service',
                  },
                ])
              }
              className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
            >
              <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm khối
            </button>
          </div>
          {nodes.map((n, i) => (
            <div key={n.id + i} className="space-y-1.5 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              <div className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  value={n.label}
                  onChange={(e) => setNodes(nodes.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
                  placeholder="Tên khối"
                  className="input-control col-span-5 min-h-[34px] text-[13.5px] font-semibold"
                />
                <input
                  type="text"
                  value={n.sublabel ?? ''}
                  onChange={(e) => setNodes(nodes.map((x, idx) => (idx === i ? { ...x, sublabel: e.target.value } : x)))}
                  placeholder="Phụ đề"
                  className="input-control col-span-4 min-h-[34px] text-[13px]"
                />
                <select
                  value={n.tier ?? 'service'}
                  onChange={(e) =>
                    setNodes(
                      nodes.map((x, idx) =>
                        idx === i ? { ...x, tier: e.target.value as ExplainerArchNode['tier'] } : x,
                      ),
                    )
                  }
                  className="input-control col-span-3 min-h-[34px] text-[13px]"
                >
                  {NODE_TIERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#475569]">
                <div className="flex items-center gap-2">
                  <span>X:</span>
                  <input
                    type="number"
                    min={10}
                    max={90}
                    value={Math.round(n.x)}
                    onChange={(e) =>
                      setNodes(nodes.map((x, idx) => (idx === i ? { ...x, x: Number(e.target.value) || 50 } : x)))
                    }
                    className="input-control min-h-[30px] w-16 px-2 py-0.5 font-mono text-[13px]"
                  />
                  <span>Y:</span>
                  <input
                    type="number"
                    min={15}
                    max={85}
                    value={Math.round(n.y)}
                    onChange={(e) =>
                      setNodes(nodes.map((x, idx) => (idx === i ? { ...x, y: Number(e.target.value) || 50 } : x)))
                    }
                    className="input-control min-h-[30px] w-16 px-2 py-0.5 font-mono text-[13px]"
                  />
                  <span className="font-mono text-[#64748B]">ID: {n.id}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setNodes(nodes.filter((_, idx) => idx !== i))}
                  className="cursor-pointer rounded-[6px] px-2 py-1 text-[13px] font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                >
                  Xóa
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2 border-t border-[#E2E8F0] pt-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-bold text-[#0F172A]">Luồng dữ liệu (Edges)</span>
            <button
              type="button"
              disabled={nodes.length < 2}
              onClick={() =>
                setEdges([
                  ...edges,
                  { from: nodes[0]!.id, to: nodes[nodes.length - 1]!.id, label: 'Data', animated: true },
                ])
              }
              className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
            >
              <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm nối
            </button>
          </div>
          {edges.map((ed, i) => (
            <div key={i} className="grid grid-cols-12 items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2">
              <select
                value={ed.from}
                onChange={(e) => setEdges(edges.map((x, idx) => (idx === i ? { ...x, from: e.target.value } : x)))}
                className="input-control col-span-5 min-h-[34px] text-[13px]"
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
              <select
                value={ed.to}
                onChange={(e) => setEdges(edges.map((x, idx) => (idx === i ? { ...x, to: e.target.value } : x)))}
                className="input-control col-span-5 min-h-[34px] text-[13px]"
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setEdges(edges.filter((_, idx) => idx !== i))}
                className="col-span-2 flex justify-end text-[#DC2626]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (templateId === 'code_terminal_diff') {
    const lines: ExplainerCodeLine[] = data.codeLines ?? [];
    const setLines = (next: ExplainerCodeLine[]): void => onChangeData({ codeLines: next });
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-bold text-[#0F172A]">Dòng mã nguồn &amp; Diff</span>
          <button
            type="button"
            onClick={() => setLines([...lines, { text: '+ const next = optimize();', kind: 'add' }])}
            className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
          >
            <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm dòng
          </button>
        </div>
        {lines.map((ln, i) => (
          <div key={i} className="grid grid-cols-12 items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2">
            <select
              value={ln.kind}
              onChange={(e) =>
                setLines(
                  lines.map((x, idx) =>
                    idx === i ? { ...x, kind: e.target.value as ExplainerCodeLine['kind'] } : x,
                  ),
                )
              }
              className="input-control col-span-3 min-h-[34px] text-[13px]"
            >
              {CODE_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={ln.text}
              onChange={(e) => setLines(lines.map((x, idx) => (idx === i ? { ...x, text: e.target.value } : x)))}
              className="input-control col-span-8 min-h-[34px] font-mono text-[13px]"
            />
            <button
              type="button"
              onClick={() => setLines(lines.filter((_, idx) => idx !== i))}
              className="col-span-1 flex justify-end text-[#DC2626]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    );
  }

  if (templateId === 'vox_map_pins') {
    const pins: ExplainerMapPin[] = data.mapPins ?? [];
    const setPins = (next: ExplainerMapPin[]): void => onChangeData({ mapPins: next });
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-bold text-[#0F172A]">Ghim tọa độ Bản đồ</span>
          <button
            type="button"
            onClick={() =>
              setPins([...pins, { label: `Vị trí ${pins.length + 1}`, x: 55, y: 50, value: 'Điểm mới' }])
            }
            className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
          >
            <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm ghim
          </button>
        </div>
        {pins.map((p, i) => (
          <div key={i} className="space-y-1.5 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
            <div className="grid grid-cols-12 gap-2">
              <input
                type="text"
                value={p.label}
                onChange={(e) => setPins(pins.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
                placeholder="Tên địa điểm"
                className="input-control col-span-6 min-h-[34px] text-[13.5px] font-semibold"
              />
              <input
                type="text"
                value={p.value ?? ''}
                onChange={(e) => setPins(pins.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))}
                placeholder="Chỉ số / Nhãn"
                className="input-control col-span-6 min-h-[34px] font-mono text-[13px]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <div className="flex items-center gap-2">
                <span>X%:</span>
                <input
                  type="number"
                  min={10}
                  max={90}
                  value={Math.round(p.x)}
                  onChange={(e) => setPins(pins.map((x, idx) => (idx === i ? { ...x, x: Number(e.target.value) || 50 } : x)))}
                  className="input-control min-h-[30px] w-16 px-2 py-0.5 font-mono text-[13px]"
                />
                <span>Y%:</span>
                <input
                  type="number"
                  min={15}
                  max={85}
                  value={Math.round(p.y)}
                  onChange={(e) => setPins(pins.map((x, idx) => (idx === i ? { ...x, y: Number(e.target.value) || 50 } : x)))}
                  className="input-control min-h-[30px] w-16 px-2 py-0.5 font-mono text-[13px]"
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-[#C2410C]">
                  <input
                    type="checkbox"
                    checked={Boolean(p.primary)}
                    onChange={(e) =>
                      setPins(pins.map((x, idx) => ({ ...x, primary: idx === i ? e.target.checked : false })))
                    }
                    className="accent-[#FF5A1F]"
                  />
                  <span>Ghim tâm</span>
                </label>
              </div>
              <button
                type="button"
                onClick={() => setPins(pins.filter((_, idx) => idx !== i))}
                className="cursor-pointer text-[13px] font-semibold text-[#DC2626]"
              >
                Xóa
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (templateId === 'math_curve_graph') {
    return (
      <div className="space-y-3">
        <div className="space-y-1">
          <label className="block text-[13px] font-bold text-[#334155]">Loại đường cong hàm số</label>
          <select
            value={data.curveType ?? 'sigmoid'}
            onChange={(e) => onChangeData({ curveType: e.target.value as ExplainerCurveType })}
            className="input-control min-h-[38px] w-full text-[14px]"
          >
            {CURVE_OPTIONS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-[13px] font-bold text-[#334155]">Công thức / Biểu thức</label>
            <input
              type="text"
              value={data.formulaText ?? ''}
              onChange={(e) => onChangeData({ formulaText: e.target.value })}
              placeholder="f(t) = L / (1 + e⁻ᵏᵗ)"
              className="input-control min-h-[38px] w-full font-mono text-[13.5px]"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[13px] font-bold text-[#334155]">Nhãn đường cong</label>
            <input
              type="text"
              value={data.curveLabel ?? ''}
              onChange={(e) => onChangeData({ curveLabel: e.target.value })}
              placeholder="Đường tăng trưởng"
              className="input-control min-h-[38px] w-full text-[13.5px]"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[13px] font-bold text-[#334155]">Trục ngang (X)</label>
            <input
              type="text"
              value={data.xAxisLabel ?? ''}
              onChange={(e) => onChangeData({ xAxisLabel: e.target.value })}
              className="input-control min-h-[36px] w-full text-[13.5px]"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[13px] font-bold text-[#334155]">Trục dọc (Y)</label>
            <input
              type="text"
              value={data.yAxisLabel ?? ''}
              onChange={(e) => onChangeData({ yAxisLabel: e.target.value })}
              className="input-control min-h-[36px] w-full text-[13.5px]"
            />
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'algo_sort_bars') {
    const vals = data.algoValues ?? [76, 32, 91, 45, 64, 21, 84, 52];
    return (
      <div className="space-y-3">
        <div className="space-y-1">
          <label className="block text-[13px] font-bold text-[#334155]">Tên thuật toán</label>
          <input
            type="text"
            value={data.algoName ?? ''}
            onChange={(e) => onChangeData({ algoName: e.target.value })}
            placeholder="VD: Bubble / Quick Partition"
            className="input-control min-h-[38px] w-full text-[14px]"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-[13px] font-bold text-[#334155]">
            Mảng giá trị (cách nhau bằng dấu phẩy, 4–12 số)
          </label>
          <input
            type="text"
            value={vals.join(', ')}
            onChange={(e) => {
              const parsed = e.target.value
                .split(',')
                .map((s) => Number(s.trim()))
                .filter((n) => Number.isFinite(n) && n > 0)
                .slice(0, 12);
              if (parsed.length >= 2) onChangeData({ algoValues: parsed });
            }}
            className="input-control min-h-[38px] w-full font-mono text-[14px]"
          />
        </div>
      </div>
    );
  }

  if (templateId === 'kurzgesagt_orbit') {
    const items: ExplainerOrbitItem[] = data.orbitItems ?? [];
    const setItems = (next: ExplainerOrbitItem[]): void => onChangeData({ orbitItems: next });
    return (
      <div className="space-y-2.5">
        <div className="space-y-1">
          <label className="block text-[13px] font-bold text-[#334155]">Nhãn tâm quỹ đạo</label>
          <input
            type="text"
            value={data.orbitCenterLabel ?? ''}
            onChange={(e) => onChangeData({ orbitCenterLabel: e.target.value })}
            className="input-control min-h-[38px] w-full text-[14px] font-semibold"
          />
        </div>
        <div className="flex items-center justify-between pt-1">
          <span className="text-[14px] font-bold text-[#0F172A]">Các vệ tinh quỹ đạo</span>
          <button
            type="button"
            disabled={items.length >= 4}
            onClick={() =>
              setItems([...items, { label: `Tầng ${items.length + 1}`, sublabel: 'Mô tả ngắn', radiusPct: 82 }])
            }
            className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
          >
            <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm vòng
          </button>
        </div>
        {items.map((it, i) => (
          <div key={i} className="grid grid-cols-12 items-center gap-2 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2">
            <input
              type="text"
              value={it.label}
              onChange={(e) => setItems(items.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
              placeholder="Tên vòng"
              className="input-control col-span-5 min-h-[34px] text-[13.5px]"
            />
            <input
              type="text"
              value={it.sublabel ?? ''}
              onChange={(e) => setItems(items.map((x, idx) => (idx === i ? { ...x, sublabel: e.target.value } : x)))}
              placeholder="Ghi chú"
              className="input-control col-span-4 min-h-[34px] text-[13px]"
            />
            <input
              type="number"
              min={25}
              max={95}
              value={it.radiusPct ?? 60}
              onChange={(e) =>
                setItems(items.map((x, idx) => (idx === i ? { ...x, radiusPct: Number(e.target.value) || 60 } : x)))
              }
              className="input-control col-span-2 min-h-[34px] font-mono text-[13px]"
            />
            <button
              type="button"
              onClick={() => setItems(items.filter((_, idx) => idx !== i))}
              className="col-span-1 flex justify-end text-[#DC2626]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    );
  }

  if (templateId === 'split_compare_vs') {
    const left = data.compareLeft ?? { heading: 'Bên A', badge: 'Cũ', points: [] };
    const right = data.compareRight ?? { heading: 'Bên B', badge: 'Mới', points: [] };
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="text-[13.5px] font-bold text-[#475569]">Cột Trái (A)</div>
          <input
            type="text"
            value={left.heading}
            onChange={(e) => onChangeData({ compareLeft: { ...left, heading: e.target.value } })}
            placeholder="Tiêu đề trái"
            className="input-control min-h-[36px] w-full text-[13.5px] font-semibold"
          />
          <input
            type="text"
            value={left.badge ?? ''}
            onChange={(e) => onChangeData({ compareLeft: { ...left, badge: e.target.value } })}
            placeholder="Nhãn nhỏ"
            className="input-control min-h-[34px] w-full text-[13px]"
          />
          <textarea
            rows={3}
            value={(left.points ?? []).join('\n')}
            onChange={(e) =>
              onChangeData({
                compareLeft: {
                  ...left,
                  points: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                },
              })
            }
            placeholder="Mỗi dòng 1 ý..."
            className="input-control w-full px-2.5 py-1.5 text-[13.5px]"
          />
        </div>

        <div className="space-y-2 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/50 p-2.5">
          <div className="text-[13.5px] font-bold text-[#C2410C]">Cột Phải (B — Nổi bật)</div>
          <input
            type="text"
            value={right.heading}
            onChange={(e) => onChangeData({ compareRight: { ...right, heading: e.target.value } })}
            placeholder="Tiêu đề phải"
            className="input-control min-h-[36px] w-full text-[13.5px] font-semibold"
          />
          <input
            type="text"
            value={right.badge ?? ''}
            onChange={(e) => onChangeData({ compareRight: { ...right, badge: e.target.value } })}
            placeholder="Nhãn nổi bật"
            className="input-control min-h-[34px] w-full text-[13px]"
          />
          <textarea
            rows={3}
            value={(right.points ?? []).join('\n')}
            onChange={(e) =>
              onChangeData({
                compareRight: {
                  ...right,
                  points: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                },
              })
            }
            placeholder="Mỗi dòng 1 ý..."
            className="input-control w-full px-2.5 py-1.5 text-[13.5px]"
          />
        </div>
      </div>
    );
  }

  if (templateId === 'dossier_timeline') {
    const steps: ExplainerTimelineStep[] = data.timelineSteps ?? [];
    const setSteps = (next: ExplainerTimelineStep[]): void => onChangeData({ timelineSteps: next });
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-bold text-[#0F172A]">Các mốc Dòng thời gian</span>
          <button
            type="button"
            disabled={steps.length >= 4}
            onClick={() =>
              setSteps([
                ...steps,
                { yearOrTag: `MỐC 0${steps.length + 1}`, heading: 'Sự kiện mới', detail: 'Mô tả ngắn gọn' },
              ])
            }
            className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
          >
            <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm mốc
          </button>
        </div>
        {steps.map((st, i) => (
          <div key={i} className="space-y-1.5 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
            <div className="grid grid-cols-12 gap-2">
              <input
                type="text"
                value={st.yearOrTag}
                onChange={(e) => setSteps(steps.map((x, idx) => (idx === i ? { ...x, yearOrTag: e.target.value } : x)))}
                placeholder="Năm/Mốc"
                className="input-control col-span-4 min-h-[34px] font-mono text-[13px]"
              />
              <input
                type="text"
                value={st.heading}
                onChange={(e) => setSteps(steps.map((x, idx) => (idx === i ? { ...x, heading: e.target.value } : x)))}
                placeholder="Tiêu đề mốc"
                className="input-control col-span-6 min-h-[34px] text-[13.5px] font-semibold"
              />
              <div className="col-span-2 flex items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setSteps(steps.map((x, idx) => (idx === i ? { ...x, highlight: !x.highlight } : x)))
                  }
                  className={`min-h-[30px] cursor-pointer rounded-[6px] px-1.5 text-[13px] font-bold ${
                    st.highlight ? 'bg-[#FF5A1F] text-white' : 'border border-[#CBD5E1] bg-white text-[#475569]'
                  }`}
                >
                  ★
                </button>
                <button
                  type="button"
                  onClick={() => setSteps(steps.filter((_, idx) => idx !== i))}
                  className="text-[#DC2626]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <input
              type="text"
              value={st.detail}
              onChange={(e) => setSteps(steps.map((x, idx) => (idx === i ? { ...x, detail: e.target.value } : x)))}
              placeholder="Chi tiết sự kiện..."
              className="input-control min-h-[34px] w-full text-[13.5px]"
            />
          </div>
        ))}
      </div>
    );
  }

  if (templateId === 'bento_keynote_grid') {
    const cards: ExplainerKpiCard[] = data.kpiCards ?? [];
    const setCards = (next: ExplainerKpiCard[]): void => onChangeData({ kpiCards: next });
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-bold text-[#0F172A]">Các ô thẻ Bento KPI (tối đa 4)</span>
          <button
            type="button"
            disabled={cards.length >= 4}
            onClick={() =>
              setCards([...cards, { label: `Chỉ số ${cards.length + 1}`, value: '99%', detail: 'Đo thực tế' }])
            }
            className="btn-secondary min-h-[32px] px-2.5 text-[13px]"
          >
            <Plus className="h-3.5 w-3.5 text-[#EA580C]" /> Thêm thẻ
          </button>
        </div>
        {cards.map((c, i) => (
          <div key={i} className="space-y-1.5 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
            <div className="grid grid-cols-12 gap-2">
              <input
                type="text"
                value={c.label}
                onChange={(e) => setCards(cards.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
                placeholder="Tên chỉ số"
                className="input-control col-span-5 min-h-[34px] text-[13.5px]"
              />
              <input
                type="text"
                value={c.value}
                onChange={(e) => setCards(cards.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))}
                placeholder="Giá trị"
                className="input-control col-span-4 min-h-[34px] font-mono text-[13.5px] font-bold"
              />
              <div className="col-span-3 flex items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() => setCards(cards.map((x, idx) => (idx === i ? { ...x, accent: !x.accent } : x)))}
                  className={`min-h-[30px] cursor-pointer rounded-[6px] px-2 text-[13px] font-bold ${
                    c.accent ? 'bg-[#FF5A1F] text-white' : 'border border-[#CBD5E1] bg-white text-[#475569]'
                  }`}
                >
                  Nổi bật
                </button>
                <button
                  type="button"
                  onClick={() => setCards(cards.filter((_, idx) => idx !== i))}
                  className="text-[#DC2626]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <input
              type="text"
              value={c.delta ?? c.detail ?? ''}
              onChange={(e) =>
                setCards(cards.map((x, idx) => (idx === i ? { ...x, delta: e.target.value, detail: undefined } : x)))
              }
              placeholder="Ghi chú ngắn (delta / nguồn)..."
              className="input-control min-h-[34px] w-full text-[13px]"
            />
          </div>
        ))}
      </div>
    );
  }

  // hook_kinetic & cta_takeaway_card quick structured editor
  return (
    <div className="space-y-3">
      <div className="rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/70 px-3 py-2 text-[13.5px] text-[#C2410C]">
        Mẫu này hiển thị trực tiếp từ <strong>Chỉ số nổi bật</strong> và <strong>Các ý chính</strong>.
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-[13px] font-bold text-[#334155]">Nhãn chỉ số</label>
          <input
            type="text"
            value={scene.metricLabel ?? ''}
            onChange={(e) => onChangeScene({ metricLabel: e.target.value || undefined })}
            className="input-control min-h-[38px] w-full text-[13.5px]"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-[13px] font-bold text-[#334155]">Giá trị chỉ số / Nhãn CTA</label>
          <input
            type="text"
            value={scene.metricValue ?? ''}
            onChange={(e) => onChangeScene({ metricValue: e.target.value || undefined })}
            className="input-control min-h-[38px] w-full font-mono text-[13.5px] font-bold"
          />
        </div>
      </div>
      <div className="space-y-1">
        <label className="block text-[13px] font-bold text-[#334155]">Danh sách ý nổi bật (mỗi dòng 1 ý)</label>
        <textarea
          rows={4}
          value={scene.bullets.join('\n')}
          onChange={(e) =>
            onChangeScene({
              bullets: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4),
            })
          }
          className="input-control w-full px-3 py-2 text-[14px]"
        />
      </div>
    </div>
  );
}
