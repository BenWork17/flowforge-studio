import React, { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Clock,
  Cpu,
  FileText,
  Film,
  Grid2x2,
  Hand,
  Loader2,
  Music,
  PlayCircle,
  Radar,
  Scissors,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  NODE_CATALOG,
  type NodeExecution,
  type NodeExecutionStatus,
  type NodeType,
  type RetryPolicy,
} from '@shared/index';

export interface FlowNodeData extends Record<string, unknown> {
  nodeType: NodeType;
  label: string;
  config: Record<string, unknown>;
  retryPolicy?: RetryPolicy;
  execution?: NodeExecution;
}

export type FlowCanvasNode = Node<FlowNodeData, 'customVideoNode'>;

const NODE_ICONS: Record<NodeType, React.ComponentType<{ className?: string }>> = {
  channel_series_trigger: PlayCircle,
  bible_state_loader: BookOpen,
  story_script_agent: FileText,
  contact_sheet_keyframer: Grid2x2,
  shot_prompt_director: Sparkles,
  audio_tts_bgm_engine: Music,
  api_video_generator: Film,
  flow_bridge_handoff: Clapperboard,
  continuity_critic_gate: ShieldCheck,
  human_approval_gate: UserCheck,
  postprod_ffmpeg_assembler: Cpu,
  compliance_packaging_gate: AlertTriangle,
  multi_channel_publisher: Send,
  reference_video_analyzer: Radar,
  repurpose_localize_engine: Scissors,
};

function getStatusMeta(status?: NodeExecutionStatus): {
  label: string;
  borderClass: string;
  badgeClass: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'running':
      return {
        label: 'Đang chạy',
        borderClass: 'border-cyan-400/80 node-running-ring',
        badgeClass: 'bg-cyan-500/20 text-cyan-200',
        icon: <Loader2 className="h-3 w-3 animate-spin text-cyan-300" />,
      };
    case 'paused_human':
      return {
        label: 'Chờ duyệt',
        borderClass: 'border-amber-400/85 node-paused-ring',
        badgeClass: 'bg-amber-500/20 text-amber-200',
        icon: <Hand className="h-3 w-3 text-amber-300" />,
      };
    case 'completed':
      return {
        label: 'Hoàn tất',
        borderClass: 'border-emerald-500/70',
        badgeClass: 'bg-emerald-500/20 text-emerald-300',
        icon: <CheckCircle2 className="h-3 w-3 text-emerald-400" />,
      };
    case 'failed':
      return {
        label: 'Lỗi',
        borderClass: 'border-rose-500/85',
        badgeClass: 'bg-rose-500/20 text-rose-200',
        icon: <XCircle className="h-3 w-3 text-rose-400" />,
      };
    case 'skipped':
      return {
        label: 'Bỏ qua',
        borderClass: 'border-slate-700/70 opacity-65',
        badgeClass: 'bg-slate-800 text-slate-400',
        icon: <Clock className="h-3 w-3 text-slate-500" />,
      };
    default:
      return {
        label: 'Sẵn sàng',
        borderClass: 'border-[#253045]',
        badgeClass: 'bg-[#171E2C] text-slate-400',
        icon: null,
      };
  }
}

export const CustomVideoNode = memo(function CustomVideoNode({
  data,
  selected,
}: NodeProps<FlowCanvasNode>): React.ReactElement {
  const catalog = NODE_CATALOG[data.nodeType];
  const Icon = NODE_ICONS[data.nodeType] ?? Film;
  const exec = data.execution;
  const statusMeta = getStatusMeta(exec?.status);
  const isTrigger = data.nodeType === 'channel_series_trigger';
  const isCriticDual = data.nodeType === 'continuity_critic_gate';

  const modeStr = typeof data.config.mode === 'string' ? data.config.mode : catalog.supportedModes[0];
  const modelStr =
    typeof data.config.modelId === 'string'
      ? data.config.modelId
      : typeof data.config.imageModel === 'string'
        ? data.config.imageModel
        : typeof data.config.bgmModel === 'string'
          ? data.config.bgmModel
          : null;

  const outCost =
    exec?.outputJson && typeof exec.outputJson.estimatedCostUsd === 'number'
      ? exec.outputJson.estimatedCostUsd
      : null;
  const outCredits =
    exec?.outputJson && typeof exec.outputJson.flowCreditsUsed === 'number'
      ? exec.outputJson.flowCreditsUsed
      : null;
  const outDurationMs =
    exec?.startedAt && exec?.finishedAt
      ? Math.max(0, new Date(exec.finishedAt).getTime() - new Date(exec.startedAt).getTime())
      : null;

  return (
    <div
      className={`relative w-[246px] rounded-xl border bg-[#111622] shadow-[0_10px_28px_rgba(0,0,0,0.45)] transition-all ${
        statusMeta.borderClass
      } ${selected ? 'ring-2 ring-cyan-400/70 ring-offset-1 ring-offset-[#080A0F]' : ''}`}
    >
      {/* Left group accent bar */}
      <div
        className="absolute top-2 bottom-2 left-0 w-[3.5px] rounded-r-full"
        style={{ backgroundColor: catalog.accentColor }}
      />

      {/* Input Handle (all except Trigger) */}
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          id="in"
          className="!h-3 !w-3 !border-2 !border-[#080A0F] !bg-slate-400 hover:!bg-cyan-400"
        />
      )}

      {/* Node Body */}
      <div className="py-2.5 pr-3 pl-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/10"
              style={{ backgroundColor: `${catalog.accentColor}22`, color: catalog.accentColor }}
            >
              <Icon className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] font-semibold text-slate-400">
                  #{catalog.number}
                </span>
                {catalog.isHumanPauseNode && (
                  <span className="rounded bg-amber-500/20 px-1 py-0.5 font-mono text-[9px] font-semibold text-amber-300">
                    HUMAN
                  </span>
                )}
              </div>
              <div className="truncate text-xs font-semibold text-slate-100" title={data.label}>
                {data.label}
              </div>
            </div>
          </div>

          {exec && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
            >
              {statusMeta.icon}
              <span>{statusMeta.label}</span>
            </span>
          )}
        </div>

        {/* Provider / Mode badges */}
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {modeStr && (
            <span className="max-w-full truncate rounded border border-[#232D42] bg-[#0B0E16] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {modeStr}
            </span>
          )}
          {modelStr && (
            <span className="max-w-full truncate rounded border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200">
              {modelStr}
            </span>
          )}
        </div>

        {/* Metrics Footer (cost, credits, duration, artifacts, retry policy) */}
        <div className="mt-2 flex items-center justify-between border-t border-[#1D2536] pt-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
          <div className="flex items-center gap-2">
            {outCost !== null && outCost > 0 && (
              <span className="text-emerald-300">${outCost.toFixed(2)}</span>
            )}
            {outCredits !== null && outCredits > 0 && (
              <span className="text-amber-300">{outCredits}cr</span>
            )}
            {outDurationMs !== null && (
              <span>{outDurationMs < 1000 ? `${outDurationMs}ms` : `${(outDurationMs / 1000).toFixed(1)}s`}</span>
            )}
            {!exec && data.retryPolicy && (
              <span>retry≤{data.retryPolicy.maxRetries}</span>
            )}
            {!exec && !data.retryPolicy && <span>{catalog.group}</span>}
          </div>
          {exec?.artifacts && exec.artifacts.length > 0 && (
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] text-emerald-300">
              {exec.artifacts.length} file
            </span>
          )}
          {exec?.branchTaken && (
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                exec.branchTaken === 'pass'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              → {exec.branchTaken}
            </span>
          )}
        </div>
      </div>

      {/* Output Handles: Dual `pass` + `escalate` for continuity_critic_gate */}
      {isCriticDual ? (
        <>
          <Handle
            type="source"
            position={Position.Right}
            id="pass"
            style={{ top: '34%' }}
            className="!h-3 !w-3 !border-2 !border-[#080A0F] !bg-emerald-400"
          />
          <span className="pointer-events-none absolute top-[26%] right-2.5 font-mono text-[9px] font-semibold text-emerald-300">
            pass
          </span>
          <Handle
            type="source"
            position={Position.Right}
            id="escalate"
            style={{ top: '72%' }}
            className="!h-3 !w-3 !border-2 !border-[#080A0F] !bg-amber-400"
          />
          <span className="pointer-events-none absolute top-[64%] right-2.5 font-mono text-[9px] font-semibold text-amber-300">
            escalate
          </span>
        </>
      ) : (
        <Handle
          type="source"
          position={Position.Right}
          id="out"
          className="!h-3 !w-3 !border-2 !border-[#080A0F] !bg-cyan-400"
        />
      )}
    </div>
  );
});
