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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#28334A] bg-[#0F131C] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E2636] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-cyan-500/20 px-2 py-0.5 font-mono text-xs font-bold text-cyan-200">
                {workflow.caseId}
              </span>
              <h2 className="text-sm font-semibold text-slate-100">
                Khởi Chạy {blueprint.vietnameseTitle}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">{workflow.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#192131] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[78vh] space-y-4 overflow-y-auto p-5 text-xs">
          {/* Single vs Batch Fan-Out */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setLaunchKind('single')}
              className={`rounded-xl border px-3 py-2.5 text-left ${
                launchKind === 'single'
                  ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-100'
                  : 'border-[#222B3D] bg-[#0A0D14] text-slate-400'
              }`}
            >
              <div className="font-semibold">Chạy Đơn Tập (Single Run)</div>
              <div className="mt-0.5 text-[10px] opacity-80">
                Theo dõi trực tiếp SSE từng node trên canvas
              </div>
            </button>
            <button
              type="button"
              onClick={() => setLaunchKind('batch')}
              className={`rounded-xl border px-3 py-2.5 text-left ${
                launchKind === 'batch'
                  ? 'border-violet-500/60 bg-violet-500/12 text-violet-100'
                  : 'border-[#222B3D] bg-[#0A0D14] text-slate-400'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <Layers className="h-3.5 w-3.5" />
                <span>Batch Fan-Out N Tập</span>
              </div>
              <div className="mt-0.5 text-[10px] opacity-80">
                Pha A nối tiếp State Graph → Pha B song song Semaphore
              </div>
            </button>
          </div>

          {/* Execution Mode */}
          <div>
            <label className="mb-1.5 block font-medium text-slate-300">Chế độ thực thi</label>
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
                  className={`rounded-lg border px-2.5 py-2 text-left ${
                    executionMode === m.id
                      ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-100'
                      : 'border-[#222B3D] bg-[#0A0D14] text-slate-400'
                  }`}
                >
                  <div className="text-[11px] font-semibold">{m.label}</div>
                  <div className="mt-0.5 text-[10px] opacity-75">{m.hint}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Episode / Batch Selector */}
          {launchKind === 'single' ? (
            <div>
              <label className="mb-1 block font-medium text-slate-300">Tập mục tiêu (Episode)</label>
              <select
                value={episodeId}
                onChange={(e) => setEpisodeId(e.target.value)}
                className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 text-xs text-slate-100"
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
            <div className="space-y-2.5 rounded-xl border border-[#222C3F] bg-[#0B0F17] p-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Series cần Batch</label>
                  <select
                    value={batchSeriesId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBatchSeriesId(nextId);
                      const eps = allSeries.find((s) => s.id === nextId)?.episodes ?? [];
                      setSelectedBatchEpIds(eps.map((ep) => ep.id));
                    }}
                    className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    {allSeries.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.channelName} · {s.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    Semaphore song song ({maxConcurrency} luồng)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                    className="mt-2 w-full accent-violet-400"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400">
                  Chọn các tập trong đợt ({selectedBatchEpIds.length} tập):
                </div>
                {batchSeriesEpisodes.map((ep) => {
                  const checked = selectedBatchEpIds.includes(ep.id);
                  return (
                    <label
                      key={ep.id}
                      className="flex cursor-pointer items-center gap-2 rounded border border-[#1E2738] bg-[#0F141F] px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedBatchEpIds((prev) =>
                            e.target.checked ? [...prev, ep.id] : prev.filter((id) => id !== ep.id),
                          )
                        }
                        className="accent-violet-400"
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
          <div className="space-y-3 border-t border-[#1E2636] pt-3">
            <div className="text-xs font-semibold text-slate-200">
              Tham số khởi chạy riêng cho Case {workflow.caseId}
            </div>
            {blueprint.launchFields.map((field) => (
              <div key={field.key}>
                {field.type === 'boolean' ? (
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#222B3D] bg-[#0A0D14] px-3 py-2 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={Boolean(params[field.key])}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.checked }))}
                      className="accent-cyan-400"
                    />
                    <span>{field.label}</span>
                  </label>
                ) : field.type === 'select' ? (
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">{field.label}</label>
                    <select
                      value={String(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.value }))}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 text-xs text-slate-100"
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
                    <label className="mb-1 block text-[11px] text-slate-400">{field.label}</label>
                    <input
                      type="number"
                      value={Number(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: Number(e.target.value) }))}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 font-mono text-xs text-slate-100"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">{field.label}</label>
                    <input
                      type="text"
                      value={String(params[field.key] ?? field.defaultValue)}
                      onChange={(e) => setParams((p) => ({ ...p, [field.key]: e.target.value }))}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Live Cost Preview */}
          {bestPath && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-emerald-200">
                <Calculator className="h-4 w-4 text-emerald-400" />
                <div>
                  <div className="font-semibold">
                    Ước tính đường tối ưu ({executionMode === 'dry_run' ? 'Dry-Run = $0.00 thực chi' : bestPath.label})
                  </div>
                  <div className="text-[10px] text-emerald-200/80">
                    Tiết kiệm {bestPath.savingsVsNaiveVeo4kPct.toFixed(0)}% so với đốt Veo 4K ($
                    {econPreview.naiveVeoStd4kPerEpisodeUsd.toFixed(2)}/tập)
                  </div>
                </div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-sm font-bold text-emerald-300">
                  ${bestPath.seriesTotalUsd.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-400">
                  ${bestPath.perEpisodeUsd.toFixed(2)} / tập
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#1E2636] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#253045] bg-[#141A26] px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || (launchKind === 'batch' && selectedBatchEpIds.length === 0)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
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
