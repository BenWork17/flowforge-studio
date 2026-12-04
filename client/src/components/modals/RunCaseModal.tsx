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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#78350F]/25 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl overflow-hidden rounded-[12px] border border-[#E7E5E4] bg-white shadow-[0_8px_32px_rgba(146,64,14,0.14)]">
        <div className="flex items-center justify-between border-b border-[#E7E5E4] bg-[#FFFBEB] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-[4px] bg-[#92400E] px-2 py-0.5 font-mono text-xs font-bold text-white">
                {workflow.caseId}
              </span>
              <h2 className="font-display text-base text-[#1C1917]">
                Khởi Chạy {blueprint.vietnameseTitle}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-[#78716C]">{workflow.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[8px] p-1.5 text-[#78716C] transition-colors hover:bg-[#FEF3C7] hover:text-[#92400E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[78vh] space-y-4 overflow-y-auto p-5 text-xs">
          {/* Single vs Batch Fan-Out */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setLaunchKind('single')}
              className={`rounded-[8px] border px-3 py-2.5 text-left transition-colors ${
                launchKind === 'single'
                  ? 'border-[#92400E] bg-[#92400E]/[0.07] text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.08)]'
                  : 'border-[#E7E5E4] bg-[#FFFBEB] text-[#1C1917] hover:border-[#92400E]/45'
              }`}
            >
              <div className="font-bold">Chạy Đơn Tập (Single Run)</div>
              <div className="mt-0.5 text-[10px] text-[#78716C]">
                Theo dõi trực tiếp SSE từng node trên canvas
              </div>
            </button>
            <button
              type="button"
              onClick={() => setLaunchKind('batch')}
              className={`rounded-[8px] border px-3 py-2.5 text-left transition-colors ${
                launchKind === 'batch'
                  ? 'border-[#92400E] bg-[#92400E]/[0.07] text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.08)]'
                  : 'border-[#E7E5E4] bg-[#FFFBEB] text-[#1C1917] hover:border-[#92400E]/45'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold">
                <Layers className="h-3.5 w-3.5" />
                <span>Batch Fan-Out N Tập</span>
              </div>
              <div className="mt-0.5 text-[10px] text-[#78716C]">
                Pha A nối tiếp State Graph → Pha B song song Semaphore
              </div>
            </button>
          </div>

          {/* Execution Mode */}
          <div>
            <label className="mb-1.5 block text-[11px] font-bold text-[#1C1917]">
              Chế độ thực thi
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'dry_run', label: 'Dry-Run + FFmpeg', hint: 'Miễn phí · chạy thật local' },
                  { id: 'hybrid_flow_bridge', label: 'Flow Bridge', hint: 'Tạm dừng duyệt /bridge' },
                  { id: 'live_api', label: 'Live Official API', hint: 'AI Studio / Vertex' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setExecutionMode(m.id)}
                  className={`rounded-[8px] border px-2.5 py-2 text-left transition-colors ${
                    executionMode === m.id
                      ? 'border-[#92400E] bg-[#92400E]/[0.07] text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.08)]'
                      : 'border-[#E7E5E4] bg-[#FFFBEB] text-[#1C1917] hover:border-[#92400E]/45'
                  }`}
                >
                  <div className="text-[11px] font-bold">{m.label}</div>
                  <div className="mt-0.5 text-[10px] text-[#78716C]">{m.hint}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Episode / Batch Selector */}
          {launchKind === 'single' ? (
            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#1C1917]">
                Tập mục tiêu (Episode)
              </label>
              <select
                value={episodeId}
                onChange={(e) => setEpisodeId(e.target.value)}
                className="input-warm w-full px-3 py-2 text-xs"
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
            <div className="space-y-2.5 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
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
                    className="input-warm w-full px-2.5 py-1.5 text-xs"
                  >
                    {allSeries.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.channelName} · {s.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                    Semaphore song song ({maxConcurrency} luồng)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                    className="mt-2 w-full accent-[#92400E]"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[#78716C]">
                  Chọn các tập trong đợt ({selectedBatchEpIds.length} tập):
                </div>
                {batchSeriesEpisodes.map((ep) => {
                  const checked = selectedBatchEpIds.includes(ep.id);
                  return (
                    <label
                      key={ep.id}
                      className="flex cursor-pointer items-center gap-2 rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-1.5 text-xs text-[#1C1917] transition-colors hover:border-[#92400E]/45"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedBatchEpIds((prev) =>
                            e.target.checked ? [...prev, ep.id] : prev.filter((id) => id !== ep.id),
                          )
                        }
                        className="h-4 w-4 rounded-[4px] accent-[#92400E]"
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
          <div className="space-y-3 border-t border-[#E7E5E4] pt-3">
            <div className="font-display text-sm text-[#1C1917]">
              Tham số khởi chạy riêng cho Case {workflow.caseId}
            </div>
            {blueprint.launchFields.map((field) => (
              <div key={field.key}>
                {field.type === 'boolean' ? (
                  <label className="flex cursor-pointer items-center gap-2 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#1C1917] hover:border-[#92400E]/45">
                    <input
                      type="checkbox"
                      checked={Boolean(params[field.key])}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.checked }))}
                      className="h-4 w-4 rounded-[4px] accent-[#92400E]"
                    />
                    <span>{field.label}</span>
                  </label>
                ) : field.type === 'select' ? (
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      {field.label}
                    </label>
                    <select
                      value={String(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.value }))}
                      className="input-warm w-full px-3 py-2 text-xs"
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
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      {field.label}
                    </label>
                    <input
                      type="number"
                      value={Number(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: Number(e.target.value) }))}
                      className="input-warm w-full px-3 py-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#1C1917]">
                      {field.label}
                    </label>
                    <input
                      type="text"
                      value={String(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.value }))}
                      className="input-warm w-full px-3 py-2 text-xs"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Live Cost Preview (Source Code Pro Mono for unit economics) */}
          {bestPath && (
            <div className="flex items-center justify-between rounded-[8px] border border-[#16A34A]/30 bg-[#16A34A]/[0.08] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 text-[#15803D]">
                <Calculator className="h-4 w-4 shrink-0 text-[#16A34A]" />
                <div>
                  <div className="font-bold">
                    Ước tính đường tối ưu ({executionMode === 'dry_run' ? 'Dry-Run = $0.00 thực chi' : bestPath.label})
                  </div>
                  <div className="text-[10px] text-[#3F6212]">
                    Tiết kiệm{' '}
                    <span className="font-mono font-semibold tabular-nums">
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
              <div className="text-right font-mono tabular-nums">
                <div className="text-sm font-bold text-[#15803D]">
                  ${bestPath.seriesTotalUsd.toFixed(2)}
                </div>
                <div className="text-[10px] text-[#78716C]">
                  ${bestPath.perEpisodeUsd.toFixed(2)} / tập
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#E7E5E4] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost border border-[#E7E5E4] px-4 py-2 text-xs font-semibold"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || (launchKind === 'batch' && selectedBatchEpIds.length === 0)}
              className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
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
