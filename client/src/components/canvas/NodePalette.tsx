import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  FolderGit2,
  Plus,
  Search,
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
  { id: 'generation', label: 'Sinh Video (API / Flow)' },
  { id: 'qa_gate', label: 'QA & Human Gates' },
  { id: 'postprod', label: 'Hậu kỳ & Repurpose' },
  { id: 'distribution', label: 'Phân phối & State' },
];

interface NodePaletteProps {
  workflows: WorkflowRecord[];
  activeWorkflowId: string | null;
  onSelectWorkflow: (workflowId: string) => void;
  onAddNode: (nodeType: NodeType) => void;
}

export function NodePalette({
  workflows,
  activeWorkflowId,
  onSelectWorkflow,
  onAddNode,
}: NodePaletteProps): React.ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');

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
      <div className="flex w-11 shrink-0 flex-col items-center border-r border-[#E7E5E4] bg-[#FFFBEB] py-2.5">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Mở bảng Node & Workflow"
          className="rounded-[8px] p-1.5 text-[#78716C] transition-colors hover:bg-[#FEF3C7] hover:text-[#92400E]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <aside className="flex w-[268px] shrink-0 flex-col border-r border-[#E7E5E4] bg-[#FFFBEB]">
      {/* Saved Workflows Switcher (Tagged C1–C6) */}
      <div className="border-b border-[#E7E5E4] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-display flex items-center gap-1.5 text-xs text-[#1C1917]">
            <FolderGit2 className="h-3.5 w-3.5 text-[#92400E]" />
            Workflow theo Case
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigateTo('/cases')}
              title="Tạo Flow mới từ thư viện 6 Case"
              className="btn-secondary inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold"
            >
              <Compass className="h-3 w-3" />
              Mới
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Thu gọn palette"
              className="rounded-[6px] p-1 text-[#78716C] transition-colors hover:bg-[#FEF3C7] hover:text-[#92400E]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
          {workflows.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[#D6D3D1] bg-white p-2.5 text-center text-[11px] text-[#78716C]">
              Chưa có workflow. Chọn 1 Case tại /cases.
            </div>
          ) : (
            workflows.map((wf) => {
              const active = wf.id === activeWorkflowId;
              return (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => onSelectWorkflow(wf.id)}
                  className={`flex w-full items-center gap-2 rounded-[8px] border px-2 py-1.5 text-left transition-colors ${
                    active
                      ? 'border-[#92400E]/35 bg-[#92400E]/[0.08] text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                      : 'border-[#E7E5E4] bg-white text-[#1C1917] hover:border-[#92400E]/45 hover:bg-[#FEF3C7]/45'
                  }`}
                >
                  <span
                    className={`shrink-0 rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      active ? 'bg-[#92400E] text-white' : 'bg-[#FEF3C7] text-[#92400E]'
                    }`}
                  >
                    {wf.caseId}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-semibold">{wf.name}</div>
                    <div className="font-mono text-[9px] text-[#78716C]">
                      {wf.graph.nodes.length} node
                      {wf.upstreamRefAttached ? ' · +#14' : ''}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 15-Node Palette Header & Search */}
      <div className="border-b border-[#E7E5E4] p-3">
        <div className="font-display text-xs text-[#1C1917]">
          Kho 15 Node (Kéo hoặc bấm +)
        </div>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#78716C]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm node (#14, FFmpeg, Gate...)"
            className="input-warm w-full py-1.5 pr-2.5 pl-8 text-[11px]"
          />
        </div>
      </div>

      {/* Node List Grouped */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-3">
        {GROUP_META.map((group) => {
          const items = filteredNodes.filter((n) => n.group === group.id);
          if (items.length === 0) return null;
          const accent = WARM_GROUP_ACCENT[group.id] ?? WARM_GROUP_ACCENT.trigger;
          return (
            <div key={group.id} className="space-y-1.5">
              <div className="text-[10px] font-bold tracking-wide text-[#78716C]">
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
                  className="group flex cursor-grab items-start gap-2 rounded-[8px] border border-[#E7E5E4] bg-white p-2 shadow-[0_1px_3px_rgba(146,64,14,0.05)] transition-all hover:border-[#92400E]/50 hover:shadow-[0_2px_8px_rgba(146,64,14,0.10)] active:cursor-grabbing"
                >
                  <span
                    className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: accent.stroke }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] font-semibold text-[#1C1917]">
                        #{node.number} {node.label}
                      </span>
                      <Plus className="h-3 w-3 shrink-0 text-[#92400E] opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[10px] text-[#78716C]">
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
