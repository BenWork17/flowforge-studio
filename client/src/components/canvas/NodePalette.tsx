import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  FolderGit2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  NODE_TYPE_LIST,
  type NodeGroup,
  type NodeType,
  type WorkflowRecord,
} from '@shared/index';
import { navigateTo } from '@/lib/router';
import { WARM_GROUP_ACCENT } from './CustomVideoNode';

const GROUP_META: Array<{ id: NodeGroup; label: string }> = [
  { id: 'trigger', label: 'Khởi phát' },
  { id: 'upstream', label: 'Upstream (#14)' },
  { id: 'creative', label: 'Kịch bản & Bible' },
  { id: 'visual', label: 'Keyframes & Prompt' },
  { id: 'audio', label: 'Âm thanh & Nhịp' },
  { id: 'generation', label: 'Sinh Video (Google Flow / API Fallback)' },
  { id: 'qa_gate', label: 'QA & Human Gates' },
  { id: 'postprod', label: 'Hậu kỳ & Repurpose' },
  { id: 'distribution', label: 'Phân phối & State' },
];

interface NodePaletteProps {
  workflows: WorkflowRecord[];
  activeWorkflowId: string | null;
  onSelectWorkflow: (workflowId: string) => void;
  onDeleteWorkflow?: (workflowId: string) => void;
  onAddNode: (nodeType: NodeType) => void;
}

export function NodePalette({
  workflows,
  activeWorkflowId,
  onSelectWorkflow,
  onDeleteWorkflow,
  onAddNode,
}: NodePaletteProps): React.ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [confirmDeleteWfId, setConfirmDeleteWfId] = useState<string | null>(null);

  const filteredNodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NODE_TYPE_LIST;
    return NODE_TYPE_LIST.filter(
      (n) =>
        n.label.toLowerCase().includes(q) ||
        n.subtitle.toLowerCase().includes(q) ||
        n.type.toLowerCase().includes(q) ||
        String(n.number) === q,
    );
  }, [query]);

  if (collapsed) {
    return (
      <div className="flex w-12 shrink-0 flex-col items-center border-r border-[#E2E8F0] bg-white/80 py-3 backdrop-blur-lg">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Mở bảng Node & Workflow"
          aria-label="Mở bảng Node & Workflow"
          className="cursor-pointer rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] p-2 text-[#C2410C] transition-colors hover:border-[#FF5A1F] hover:bg-[#FFEDD5]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-[#E2E8F0] bg-white/80 backdrop-blur-lg">
      {/* Saved Workflows Switcher (Tagged C1–C6) */}
      <div className="border-b border-[#E2E8F0] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-display flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
            <FolderGit2 className="h-4 w-4 text-[#EA580C]" />
            Workflow theo Case
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigateTo('/cases')}
              title="Tạo Flow mới từ thư viện 6 Case"
              className="btn-secondary min-h-[32px] px-2.5 py-1 text-[13px] font-semibold"
            >
              <Compass className="h-3.5 w-3.5 text-[#EA580C]" />
              <span>Mới</span>
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Thu gọn palette"
              aria-label="Thu gọn palette"
              className="cursor-pointer rounded-[8px] border border-[#E2E8F0] bg-white p-1.5 text-[#475569] transition-colors hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-3 max-h-48 space-y-2 overflow-y-auto pr-0.5">
          {workflows.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-[#CBD5E1] bg-white/85 p-3.5 text-center text-sm text-[#475569]">
              Chưa có workflow. Chọn 1 Case tại /cases.
            </div>
          ) : (
            workflows.map((wf) => {
              const active = wf.id === activeWorkflowId;
              const confirming = confirmDeleteWfId === wf.id;
              return (
                <div
                  key={wf.id}
                  className={`flex w-full items-center gap-2 rounded-[10px] border px-3 py-2 transition-all ${
                    active
                      ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] shadow-[inset_3px_0_0_#FF5A1F]'
                      : 'border-[#E2E8F0] bg-white/90 text-[#0F172A] hover:border-[#FDBA74] hover:bg-[#FFF7ED]/65'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectWorkflow(wf.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                  >
                    <span
                      className={`shrink-0 rounded-[6px] px-2 py-0.5 font-mono text-[13px] font-bold ${
                        active
                          ? 'bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white'
                          : 'border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                      }`}
                    >
                      {wf.caseId}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{wf.name}</div>
                      <div className="font-mono text-[13px] text-[#64748B]">
                        {wf.graph.nodes.length} node
                        {wf.upstreamRefAttached ? ' · +#14' : ''}
                      </div>
                    </div>
                  </button>

                  {onDeleteWorkflow && (
                    confirming ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteWfId(null);
                            onDeleteWorkflow(wf.id);
                          }}
                          className="cursor-pointer rounded-[5px] bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white"
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteWfId(null)}
                          className="cursor-pointer rounded-[5px] border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-[13px] text-[#475569]"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteWfId(wf.id)}
                        title="Xóa workflow này"
                        className="shrink-0 cursor-pointer rounded-[6px] p-1 text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 15-Node Palette Header & Search */}
      <div className="border-b border-[#E2E8F0] p-4">
        <div className="font-display text-[15px] font-bold text-[#0F172A]">
          Kho 15 Node (Kéo hoặc bấm +)
        </div>
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[#64748B]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm node (#14, FFmpeg, Gate...)"
            className="input-control min-h-[40px] w-full py-2 pr-3 pl-9 text-sm"
          />
        </div>
      </div>

      {/* Node List Grouped */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {GROUP_META.map((group) => {
          const items = filteredNodes
            .filter((n) => n.group === group.id)
            .sort((a, b) => {
              if (group.id === 'generation') {
                if (a.type === 'flow_bridge_handoff') return -1;
                if (b.type === 'flow_bridge_handoff') return 1;
              }
              return a.number - b.number;
            });
          if (items.length === 0) return null;
          const accent = WARM_GROUP_ACCENT[group.id] ?? WARM_GROUP_ACCENT.trigger;
          return (
            <div key={group.id} className="space-y-2">
              <div className="font-mono-tech text-[13px] font-bold uppercase tracking-[0.05em] text-[#64748B]">
                {group.label}
              </div>
              {items.map((node) => (
                <div
                  key={node.type}
                  draggable
                  onDragStart={(evt) => {
                    evt.dataTransfer.setData('application/flowforge-node-type', node.type);
                    evt.dataTransfer.effectAllowed = 'move';
                  }}
                  onClick={() => onAddNode(node.type)}
                  className={`group flex cursor-grab items-start gap-2.5 rounded-[10px] border p-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition-all hover:border-[#FDBA74] hover:bg-[#FFF7ED]/70 hover:shadow-[0_4px_12px_-2px_rgba(255,90,31,0.14)] active:cursor-grabbing ${
                    node.type === 'flow_bridge_handoff'
                      ? 'border-[#FED7AA] bg-[#FFF7ED]/75'
                      : 'border-[#E2E8F0] bg-white/92'
                  }`}
                >
                  <span
                    className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: accent.stroke }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-sm font-semibold text-[#0F172A]">
                        #{node.number} {node.label}
                      </span>
                      {node.type === 'flow_bridge_handoff' ? (
                        <span className="shrink-0 rounded-[5px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[12.5px] font-bold text-[#C2410C]">
                          FLOW
                        </span>
                      ) : node.type === 'api_video_generator' ? (
                        <span className="shrink-0 rounded-[5px] border border-[#BAE6FD] bg-[#F0F9FF] px-1.5 py-0.5 font-mono text-[12.5px] font-bold text-[#0369A1]">
                          FALLBACK
                        </span>
                      ) : (
                        <Plus className="h-4 w-4 shrink-0 text-[#EA580C] opacity-0 transition-opacity group-hover:opacity-100" />
                      )}
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[13px] text-[#475569]">
                      {node.subtitle}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
