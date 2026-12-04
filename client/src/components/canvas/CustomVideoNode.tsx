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
  type NodeGroup,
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

/**
 * Warm-editorial, WCAG AA legible group accents for light canvas cards.
 */
export const WARM_GROUP_ACCENT: Record<NodeGroup, { stroke: string; tintBg: string }> = {
  trigger: { stroke: '#92400E', tintBg: 'rgba(146, 64, 14, 0.10)' },
  upstream: { stroke: '#0369A1', tintBg: 'rgba(2, 132, 199, 0.10)' },
  creative: { stroke: '#7E22CE', tintBg: 'rgba(126, 34, 206, 0.10)' },
  visual: { stroke: '#BE185D', tintBg: 'rgba(190, 24, 93, 0.10)' },
  audio: { stroke: '#0F766E', tintBg: 'rgba(15, 118, 110, 0.10)' },
  generation: { stroke: '#B45309', tintBg: 'rgba(180, 83, 9, 0.12)' },
  qa_gate: { stroke: '#B91C1C', tintBg: 'rgba(185, 28, 28, 0.10)' },
  postprod: { stroke: '#15803D', tintBg: 'rgba(22, 163, 74, 0.11)' },
  distribution: { stroke: '#3F6212', tintBg: 'rgba(132, 204, 22, 0.18)' },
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
        borderClass: 'border-[#0284C7] node-running-ring',
        badgeClass: 'bg-[#0284C7]/12 text-[#0369A1]',
        icon: <Loader2 className="h-3 w-3 animate-spin text-[#0284C7]" />,
      };
    case 'paused_human':
      return {
        label: 'Chờ duyệt',
        borderClass: 'border-[#D97706] node-paused-ring',
        badgeClass: 'bg-[#D97706]/14 text-[#B45309]',
        icon: <Hand className="h-3 w-3 text-[#D97706]" />,
      };
    case 'completed':
      return {
        label: 'Hoàn tất',
        borderClass: 'border-[#16A34A]/70',
        badgeClass: 'bg-[#16A34A]/12 text-[#15803D]',
        icon: <CheckCircle2 className="h-3 w-3 text-[#16A34A]" />,
      };
    case 'failed':
      return {
        label: 'Lỗi',
        borderClass: 'border-[#DC2626]',
        badgeClass: 'bg-[#DC2626]/12 text-[#DC2626]',
        icon: <XCircle className="h-3 w-3 text-[#DC2626]" />,
      };
    case 'skipped':
      return {
        label: 'Bỏ qua',
        borderClass: 'border-[#D6D3D1] opacity-65',
        badgeClass: 'bg-[#F5F5F4] text-[#57534E]',
        icon: <Clock className="h-3 w-3 text-[#57534E]" />,
      };
    default:
      return {
        label: 'Sẵn sàng',
        borderClass: 'border-[#E7E5E4] hover:border-[#92400E]/45',
        badgeClass: 'bg-[#FFFBEB] text-[#78716C]',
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
  const accent = WARM_GROUP_ACCENT[catalog.group] ?? WARM_GROUP_ACCENT.trigger;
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
      className={`relative w-[246px] rounded-[8px] border bg-white shadow-[0_2px_8px_rgba(146,64,14,0.08)] transition-all ${
        statusMeta.borderClass
      } ${
        selected
          ? 'ring-2 ring-[#92400E] ring-offset-2 ring-offset-[#FFFBEB] shadow-[0_4px_16px_rgba(146,64,14,0.14)]'
          : ''
      }`}
    >
      {/* Left group accent bar */}
      <div
        className="absolute top-2 bottom-2 left-0 w-[3.5px] rounded-r-full"
        style={{ backgroundColor: accent.stroke }}
      />

      {/* Input Handle (all except Trigger) */}
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-3 !w-3 !border-2 !border-white !bg-[#A8A29E] hover:!bg-[#92400E]"
        />
      )}

      {/* Node Body */}
      <div className="py-2.5 pr-3 pl-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-[#E7E5E4]"
              style={{ backgroundColor: accent.tintBg, color: accent.stroke }}
            >
              <Icon className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] font-semibold text-[#78716C]">
                  #{catalog.number}
                </span>
                {catalog.isHumanPauseNode && (
                  <span className="rounded-[4px] bg-[#D97706]/14 px-1 py-0.5 font-mono text-[9px] font-bold text-[#B45309]">
                    HUMAN
                  </span>
                )}
              </div>
              <div className="truncate text-xs font-bold text-[#1C1917]" title={data.label}>
                {data.label}
              </div>
            </div>
          </div>

          {exec && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.icon}
              <span>{statusMeta.label}</span>
            </span>
          )}
        </div>

        {/* Provider / Mode badges */}
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {modeStr && (
            <span className="max-w-full truncate rounded-[4px] border border-[#E7E5E4] bg-[#FFFBEB] px-1.5 py-0.5 font-mono text-[10px] text-[#1C1917]">
              {modeStr}
            </span>
          )}
          {modelStr && (
            <span className="max-w-full truncate rounded-[4px] border border-[#92400E]/20 bg-[#92400E]/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#92400E]">
              {modelStr}
            </span>
          )}
        </div>

        {/* Metrics Footer (cost, credits, duration, artifacts, retry policy) */}
        <div className="mt-2 flex items-center justify-between border-t border-[#F5F5F4] pt-1.5 font-mono text-[10px] text-[#78716C] tabular-nums">
          <div className="flex items-center gap-2">
            {outCost !== null && outCost > 0 && (
              <span className="font-semibold text-[#15803D]">${outCost.toFixed(2)}</span>
            )}
            {outCredits !== null && outCredits > 0 && (
              <span className="font-semibold text-[#B45309]">{outCredits}cr</span>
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
            <span className="rounded-[4px] bg-[#84CC16]/18 px-1.5 py-0.5 text-[9px] font-semibold text-[#3F6212]">
              {exec.artifacts.length} file
            </span>
          )}
          {exec?.branchTaken && (
            <span
              className={`rounded-[4px] px-1.5 py-0.5 text-[9px] font-semibold ${
                exec.branchTaken === 'pass'
                  ? 'bg-[#16A34A]/14 text-[#15803D]'
                  : 'bg-[#D97706]/14 text-[#B45309]'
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
            className="!h-3 !w-3 !border-2 !border-white !bg-[#16A34A]"
          />
          <span className="pointer-events-none absolute top-[26%] right-2.5 font-mono text-[9px] font-bold text-[#15803D]">
            pass
          </span>
          <Handle
            type="source"
            position={Position.Right}
            id="escalate"
            style={{ top: '72%' }}
            className="!h-3 !w-3 !border-2 !border-white !bg-[#D97706]"
          />
          <span className="pointer-events-none absolute top-[64%] right-2.5 font-mono text-[9px] font-bold text-[#B45309]">
            escalate
          </span>
        </>
      ) : (
        <Handle
          type="source"
          position={Position.Right}
          className="!h-3 !w-3 !border-2 !border-white !bg-[#92400E] hover:!bg-[#78350F]"
        />
      )}
    </div>
  );
});
