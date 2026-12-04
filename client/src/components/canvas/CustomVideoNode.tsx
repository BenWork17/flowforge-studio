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
import { FLOW_MODE_LABELS, FLOW_TIER_CREDITS_LABELS } from '@/lib/flow-modes';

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
 * DSS Signal Orange & WCAG AA legible categorical group accents for light frosted cards.
 */
export const WARM_GROUP_ACCENT: Record<NodeGroup, { stroke: string; tintBg: string }> = {
  trigger: { stroke: '#EA580C', tintBg: 'rgba(255, 90, 31, 0.12)' },
  upstream: { stroke: '#0369A1', tintBg: 'rgba(14, 165, 233, 0.12)' },
  creative: { stroke: '#7C3AED', tintBg: 'rgba(139, 92, 246, 0.12)' },
  visual: { stroke: '#DB2777', tintBg: 'rgba(219, 39, 119, 0.12)' },
  audio: { stroke: '#0F766E', tintBg: 'rgba(15, 118, 110, 0.12)' },
  generation: { stroke: '#C2410C', tintBg: 'rgba(234, 88, 12, 0.12)' },
  qa_gate: { stroke: '#DC2626', tintBg: 'rgba(239, 68, 68, 0.12)' },
  postprod: { stroke: '#047857', tintBg: 'rgba(16, 185, 129, 0.12)' },
  distribution: { stroke: '#0284C7', tintBg: 'rgba(2, 132, 199, 0.12)' },
};

function getStatusMeta(status?: NodeExecutionStatus, isFlowNode = false): {
  label: string;
  borderClass: string;
  badgeClass: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'running':
      return {
        label: 'Đang chạy',
        borderClass: 'border-[#0EA5E9] node-running-ring',
        badgeClass: 'border border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]',
        icon: <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0EA5E9]" />,
      };
    case 'paused_human':
      return {
        label: isFlowNode ? 'Chờ Flow' : 'Chờ duyệt',
        borderClass: 'border-[#FF5A1F] node-paused-ring',
        badgeClass: 'border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]',
        icon: isFlowNode ? (
          <span className="pulse-dot-orange h-2.5 w-2.5 shrink-0 rounded-full bg-[#FF5A1F]" />
        ) : (
          <Hand className="h-3.5 w-3.5 text-[#EA580C]" />
        ),
      };
    case 'completed':
      return {
        label: 'Hoàn tất',
        borderClass: 'border-[#10B981]/80',
        badgeClass: 'border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]',
        icon: <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" />,
      };
    case 'failed':
      return {
        label: 'Lỗi',
        borderClass: 'border-[#EF4444]',
        badgeClass: 'border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]',
        icon: <XCircle className="h-3.5 w-3.5 text-[#EF4444]" />,
      };
    case 'skipped':
      return {
        label: 'Bỏ qua',
        borderClass: 'border-[#CBD5E1] opacity-70',
        badgeClass: 'border border-[#E2E8F0] bg-[#F1F5F9] text-[#475569]',
        icon: <Clock className="h-3.5 w-3.5 text-[#64748B]" />,
      };
    default:
      return {
        label: 'Sẵn sàng',
        borderClass: 'border-[#E2E8F0] hover:border-[#FDBA74]',
        badgeClass: 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]',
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
  const isFlowNode = data.nodeType === 'flow_bridge_handoff';
  const statusMeta = getStatusMeta(exec?.status, isFlowNode);
  const isTrigger = data.nodeType === 'channel_series_trigger';
  const isCriticDual = data.nodeType === 'continuity_critic_gate';

  const flowModeKey =
    typeof data.config.flowMode === 'string'
      ? data.config.flowMode
      : typeof data.config.mode === 'string'
        ? data.config.mode
        : catalog.supportedModes[0];
  const flowModeLabel = isFlowNode && flowModeKey ? FLOW_MODE_LABELS[flowModeKey] ?? flowModeKey : null;
  const flowTierKey =
    typeof data.config.flowQualityTier === 'string' ? data.config.flowQualityTier : null;
  const flowTierCredits = flowTierKey ? FLOW_TIER_CREDITS_LABELS[flowTierKey] ?? flowTierKey : null;
  const isApiFallback =
    isFlowNode && data.config.enginePreference === 'official_api_fallback';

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
      className={`relative w-[296px] min-w-[290px] max-w-[310px] rounded-[12px] border bg-white/95 shadow-[0_6px_20px_-4px_rgba(15,23,42,0.09),0_1px_2px_rgba(15,23,42,0.05)] backdrop-blur-md transition-all ${
        statusMeta.borderClass
      } ${
        selected
          ? 'ring-2 ring-[#FF5A1F] ring-offset-2 ring-offset-[#F8FAFC] shadow-[0_10px_28px_-6px_rgba(255,90,31,0.28)]'
          : ''
      }`}
    >
      {/* Left group accent bar */}
      <div
        className="absolute top-2.5 bottom-2.5 left-0 w-1 rounded-r-full"
        style={{ backgroundColor: accent.stroke }}
      />

      {/* Input Handle (all except Trigger) */}
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-3.5 !w-3.5 !border-2 !border-white !bg-[#64748B] hover:!bg-[#FF5A1F]"
        />
      )}

      {/* Node Body */}
      <div className={`py-3 pl-4 ${isCriticDual ? 'pr-20' : 'pr-3.5'}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#E2E8F0]"
              style={{ backgroundColor: accent.tintBg, color: accent.stroke }}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[13px] font-bold text-[#64748B]">
                  #{catalog.number}
                </span>
                {isFlowNode ? (
                  <span
                    className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[12.5px] font-bold leading-none ${
                      isApiFallback
                        ? 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    {isApiFallback ? 'API FALLBACK' : 'FLOW'}
                  </span>
                ) : (
                  catalog.isHumanPauseNode && (
                    <span className="rounded-[4px] border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[12.5px] font-bold leading-none text-[#C2410C]">
                      HUMAN
                    </span>
                  )
                )}
              </div>
              <div
                className="font-display mt-0.5 truncate text-[15px] font-bold leading-tight text-[#0F172A]"
                title={data.label}
              >
                {data.label}
              </div>
            </div>
          </div>

          {exec && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-[6px] px-2 py-0.5 text-[12.5px] font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.icon}
              <span>{statusMeta.label}</span>
            </span>
          )}
        </div>

        {/* Provider / Mode / Google Flow Credits badges */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {isFlowNode ? (
            <>
              {flowModeLabel && (
                <span className="max-w-full truncate rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 text-[13px] font-bold text-[#C2410C]">
                  {flowModeLabel}
                </span>
              )}
              {isApiFallback ? (
                <span className="max-w-full truncate rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#0369A1]">
                  {modelStr ?? 'Official API'}
                </span>
              ) : (
                flowTierCredits && (
                  <span className="max-w-full truncate rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 font-mono text-[13px] font-bold text-[#B45309] tabular-nums">
                    {flowTierCredits}
                  </span>
                )
              )}
            </>
          ) : (
            <>
              {modeStr && (
                <span className="max-w-full truncate rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[13px] font-medium text-[#334155]">
                  {modeStr}
                </span>
              )}
              {modelStr && (
                <span className="max-w-full truncate rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">
                  {modelStr}
                </span>
              )}
            </>
          )}
        </div>

        {/* Live Animated Orange Pulse Banner when Google Flow node is waiting */}
        {isFlowNode && exec?.status === 'paused_human' && (
          <div className="mt-2 flex items-center gap-2 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1.5 text-[13px] font-bold text-[#C2410C]">
            <span className="pulse-dot-orange h-2.5 w-2.5 shrink-0 rounded-full bg-[#FF5A1F]" />
            <span className="truncate">Đang chờ Google Flow...</span>
          </div>
        )}

        {/* Metrics Footer (cost, credits, duration, artifacts, retry policy) */}
        <div className="mt-2.5 flex items-center justify-between border-t border-[#E2E8F0]/80 pt-2 font-mono text-[13px] text-[#475569] tabular-nums">
          <div className="flex items-center gap-2.5">
            {outCost !== null && outCost > 0 && (
              <span className="font-bold text-[#047857]">${outCost.toFixed(2)}</span>
            )}
            {outCredits !== null && outCredits > 0 && (
              <span className="font-bold text-[#B45309]">{outCredits}cr</span>
            )}
            {outDurationMs !== null && (
              <span>
                {outDurationMs < 1000 ? `${outDurationMs}ms` : `${(outDurationMs / 1000).toFixed(1)}s`}
              </span>
            )}
            {!exec && data.retryPolicy && (
              <span className="font-medium text-[#64748B]">retry≤{data.retryPolicy.maxRetries}</span>
            )}
            {!exec && !data.retryPolicy && (
              <span className="font-medium text-[#64748B]">{catalog.group}</span>
            )}
          </div>
          {exec?.artifacts && exec.artifacts.length > 0 && (
            <span className="rounded-[5px] border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[12.5px] font-semibold text-[#047857]">
              {exec.artifacts.length} file
            </span>
          )}
          {exec?.branchTaken && (
            <span
              className={`rounded-[5px] px-2 py-0.5 text-[12.5px] font-semibold ${
                exec.branchTaken === 'pass'
                  ? 'border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : 'border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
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
            className="!h-3.5 !w-3.5 !border-2 !border-white !bg-[#10B981]"
          />
          <span className="pointer-events-none absolute top-[24%] right-3 font-mono text-[12.5px] font-bold text-[#047857]">
            pass
          </span>
          <Handle
            type="source"
            position={Position.Right}
            id="escalate"
            style={{ top: '72%' }}
            className="!h-3.5 !w-3.5 !border-2 !border-white !bg-[#FF5A1F]"
          />
          <span className="pointer-events-none absolute top-[62%] right-3 font-mono text-[12.5px] font-bold text-[#C2410C]">
            escalate
          </span>
        </>
      ) : (
        <Handle
          type="source"
          position={Position.Right}
          className="!h-3.5 !w-3.5 !border-2 !border-white !bg-[#FF5A1F] hover:!bg-[#EA580C]"
        />
      )}
    </div>
  );
});
