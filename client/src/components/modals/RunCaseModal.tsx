import React, { useMemo, useState } from 'react';
import { Calculator, Layers, Play, X } from 'lucide-react';
import {
  CASE_BLUEPRINTS,
  calculateSeriesEconomics,
  type ChannelTreeNode,
  type ExecutionMode,
  type WorkflowRecord,
} from '@shared/index';

interface RunCaseModalProps {
  workflow: WorkflowRecord;
  channels: ChannelTreeNode[];
  onClose: () => void;
  onLaunchSingle: (args: {
    episodeId: string | null;
    executionMode: ExecutionMode;
    launchParamsOverride: Record<string, unknown>;
  }) => Promise<void>;
  onLaunchBatch: (args: {
    seriesId: string;
    episodeIds: string[];
    executionMode: ExecutionMode;
    maxConcurrency: number;
  }) => Promise<void>;
}

export function RunCaseModal({
  workflow,
  channels,
  onClose,
  onLaunchSingle,
  onLaunchBatch,
}: RunCaseModalProps): React.ReactElement {
  const blueprint = CASE_BLUEPRINTS[workflow.caseId];
  const allSeries = useMemo(
    () => channels.flatMap((c) => c.series.map((s) => ({ ...s, channelName: c.name }))),
    [channels],
  );
  const allEpisodes = useMemo(
    () =>
      allSeries.flatMap((s) =>
        s.episodes.map((e) => ({ ...e, seriesTitle: s.title, channelName: s.channelName })),
      ),
    [allSeries],
  );

  const [launchKind, setLaunchKind] = useState<'single' | 'batch'>('single');
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('dry_run');
  const [episodeId, setEpisodeId] = useState<string>(
    workflow.episodeId ?? allEpisodes[0]?.id ?? '',
  );
  const [batchSeriesId, setBatchSeriesId] = useState<string>(
    workflow.seriesId ?? allSeries[0]?.id ?? '',
  );
  const batchSeriesEpisodes = useMemo(
    () => allSeries.find((s) => s.id === batchSeriesId)?.episodes ?? [],
    [allSeries, batchSeriesId],
  );
  const [selectedBatchEpIds, setSelectedBatchEpIds] = useState<string[]>(() =>
    (allSeries.find((s) => s.id === (workflow.seriesId ?? allSeries[0]?.id))?.episodes ?? []).map(
      (e) => e.id,
    ),
  );
  const [maxConcurrency, setMaxConcurrency] = useState(4);
  const [params, setParams] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = {};
    for (const field of blueprint.launchFields) {
      initial[field.key] = workflow.launchParams[field.key] ?? field.defaultValue;
    }
    return initial;
  });
  const [submitting, setSubmitting] = useState(false);

  const econPreview = useMemo(
    () =>
      calculateSeriesEconomics({
        caseId: workflow.caseId,
        durationSec:
          typeof params.durationSec === 'number'
            ? params.durationSec
            : blueprint.typicalDurationSec,
        episodeCount: launchKind === 'batch' ? Math.max(1, selectedBatchEpIds.length) : 1,
        rerollFactor: 2.0,
        ugcHookCount: typeof params.hookCount === 'number' ? params.hookCount : 5,
        ugcCtaCount: typeof params.ctaCount === 'number' ? params.ctaCount : 2,
        pass2MasterRatio: 0.35,
        targetMarketVietnam: true,
      }),
    [workflow.caseId, blueprint.typicalDurationSec, params, launchKind, selectedBatchEpIds.length],
  );

  const bestPath =
    econPreview.paths.find((p) => p.id === econPreview.recommendedPathId) ?? econPreview.paths[0];

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (launchKind === 'single') {
        await onLaunchSingle({
          episodeId: episodeId || null,
          executionMode,
          launchParamsOverride: params,
        });
      } else {
        await onLaunchBatch({
          seriesId: batchSeriesId,
          episodeIds: selectedBatchEpIds,
          executionMode,
          maxConcurrency,
        });
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/35 p-6 backdrop-blur-sm">
      <div className="w-full max-w-2xl overflow-hidden rounded-[14px] border border-white/90 bg-white/95 shadow-[0_24px_56px_-12px_rgba(15,23,42,0.24)] ring-1 ring-[#E2E8F0] backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#FFF7ED]/75 px-6 py-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="rounded-[6px] bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] px-2.5 py-0.5 font-mono text-sm font-bold text-white shadow-[0_2px_6px_rgba(234,88,12,0.28)]">
                {workflow.caseId}
              </span>
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                Khởi Chạy {blueprint.vietnameseTitle}
              </h2>
            </div>
            <p className="mt-0.5 text-sm text-[#475569]">{workflow.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại khởi chạy"
            className="cursor-pointer rounded-[8px] border border-[#E2E8F0] bg-white p-2 text-[#475569] transition-colors hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="max-h-[80vh] space-y-5 overflow-y-auto p-6 text-[14.5px]"
        >
          {/* Single vs Batch Fan-Out */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setLaunchKind('single')}
              className={`cursor-pointer rounded-[10px] border px-4 py-3 text-left transition-all ${
                launchKind === 'single'
                  ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C] shadow-[inset_3px_0_0_#FF5A1F]'
                  : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#FDBA74] hover:bg-[#FFF7ED]/50'
              }`}
            >
              <div className="text-[15px] font-bold">Chạy Đơn Tập (Single Run)</div>
              <div className="mt-1 text-[13px] text-[#475569]">
                Theo dõi trực tiếp SSE từng node trên canvas
              </div>
            </button>
            <button
              type="button"
              onClick={() => setLaunchKind('batch')}
              className={`cursor-pointer rounded-[10px] border px-4 py-3 text-left transition-all ${
                launchKind === 'batch'
                  ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C] shadow-[inset_3px_0_0_#FF5A1F]'
                  : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#FDBA74] hover:bg-[#FFF7ED]/50'
              }`}
            >
              <div className="flex items-center gap-2 text-[15px] font-bold">
                <Layers className="h-4 w-4" />
                <span>Batch Fan-Out N Tập</span>
              </div>
              <div className="mt-1 text-[13px] text-[#475569]">
                Pha A nối tiếp State Graph → Pha B song song Semaphore
              </div>
            </button>
          </div>

          {/* Execution Mode */}
          <div>
            <label className="mb-2 block text-sm font-bold text-[#0F172A]">Chế độ thực thi</label>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'dry_run', label: 'Dry-Run + FFmpeg', hint: 'Miễn phí · chạy thật local' },
                  {
                    id: 'hybrid_flow_bridge',
                    label: 'Flow Bridge',
                    hint: 'Tạm dừng duyệt /bridge',
                  },
                  { id: 'live_api', label: 'Live Official API', hint: 'AI Studio / Vertex' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setExecutionMode(m.id)}
                  className={`cursor-pointer rounded-[10px] border px-3 py-2.5 text-left transition-all ${
                    executionMode === m.id
                      ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C] shadow-xs'
                      : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#FDBA74]'
                  }`}
                >
                  <div className="text-sm font-bold">{m.label}</div>
                  <div className="mt-0.5 text-[13px] text-[#475569]">{m.hint}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Episode / Batch Selector */}
          {launchKind === 'single' ? (
            <div>
              <label className="mb-1.5 block text-sm font-bold text-[#0F172A]">
                Tập mục tiêu (Episode)
              </label>
              <select
                value={episodeId}
                onChange={(e) => setEpisodeId(e.target.value)}
                className="input-control w-full"
              >
                <option value="">(Không gắn tập cụ thể — chạy độc lập)</option>
                {allEpisodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    [{ep.channelName}] {ep.seriesTitle} — Tập {ep.episodeNumber}: {ep.title}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                    Series cần Batch
                  </label>
                  <select
                    value={batchSeriesId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBatchSeriesId(nextId);
                      const eps = allSeries.find((s) => s.id === nextId)?.episodes ?? [];
                      setSelectedBatchEpIds(eps.map((ep) => ep.id));
                    }}
                    className="input-control w-full"
                  >
                    {allSeries.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.channelName} · {s.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                    Semaphore song song ({maxConcurrency} luồng)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                    className="range-orange mt-3 w-full"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <div className="text-[13.5px] font-semibold text-[#475569]">
                  Chọn các tập trong đợt ({selectedBatchEpIds.length} tập):
                </div>
                {batchSeriesEpisodes.map((ep) => {
                  const checked = selectedBatchEpIds.includes(ep.id);
                  return (
                    <label
                      key={ep.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] transition-colors hover:border-[#FDBA74]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedBatchEpIds((prev) =>
                            e.target.checked ? [...prev, ep.id] : prev.filter((id) => id !== ep.id),
                          )
                        }
                        className="h-4 w-4 rounded-[4px] accent-[#FF5A1F]"
                      />
                      <span>
                        Tập {ep.episodeNumber}: {ep.title}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Case-Specific Dynamic Launch Fields */}
          <div className="space-y-3.5 border-t border-[#E2E8F0] pt-4">
            <div className="font-display text-base font-bold text-[#0F172A]">
              Tham số khởi chạy riêng cho Case {workflow.caseId}
            </div>
            {blueprint.launchFields.map((field) => (
              <div key={field.key}>
                {field.type === 'boolean' ? (
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm font-medium text-[#0F172A] hover:border-[#FDBA74]">
                    <input
                      type="checkbox"
                      checked={Boolean(params[field.key])}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.checked }))}
                      className="h-4 w-4 rounded-[4px] accent-[#FF5A1F]"
                    />
                    <span>{field.label}</span>
                  </label>
                ) : field.type === 'select' ? (
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      {field.label}
                    </label>
                    <select
                      value={String(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.value }))}
                      className="input-control w-full"
                    >
                      {(field.options ?? []).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : field.type === 'number' ? (
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      {field.label}
                    </label>
                    <input
                      type="number"
                      value={Number(params[field.key] ?? field.defaultValue)}
                      onChange={(e) =>
                        setParams((p) => ({ ...p, [field.key]: Number(e.target.value) }))
                      }
                      className="input-control w-full font-mono tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      {field.label}
                    </label>
                    <input
                      type="text"
                      value={String(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.value }))}
                      className="input-control w-full"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Live Cost Preview (JetBrains Mono for unit economics) */}
          {bestPath && (
            <div className="flex items-center justify-between gap-4 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3.5">
              <div className="flex items-center gap-3 text-[#047857]">
                <Calculator className="h-5 w-5 shrink-0 text-[#10B981]" />
                <div>
                  <div className="text-sm font-bold">
                    Ước tính đường tối ưu (
                    {executionMode === 'dry_run' ? 'Dry-Run = $0.00 thực chi' : bestPath.label})
                  </div>
                  <div className="mt-0.5 text-[13px] text-[#065F46]">
                    Tiết kiệm{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {bestPath.savingsVsNaiveVeo4kPct.toFixed(0)}%
                    </span>{' '}
                    so với đốt Veo 4K (
                    <span className="font-mono tabular-nums">
                      ${econPreview.naiveVeoStd4kPerEpisodeUsd.toFixed(2)}/tập
                    </span>
                    )
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-right font-mono tabular-nums">
                <div className="text-base font-bold text-[#047857]">
                  ${bestPath.seriesTotalUsd.toFixed(2)}
                </div>
                <div className="text-[13px] text-[#475569]">
                  ${bestPath.perEpisodeUsd.toFixed(2)} / tập
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2.5 border-t border-[#E2E8F0] pt-4">
            <button type="button" onClick={onClose} className="btn-secondary">
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || (launchKind === 'batch' && selectedBatchEpIds.length === 0)}
              className="btn-primary"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>
                {submitting
                  ? 'Đang khởi chạy...'
                  : launchKind === 'batch'
                    ? `Chạy Batch (${selectedBatchEpIds.length} tập)`
                    : 'Bắt đầu thực thi DAG'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
