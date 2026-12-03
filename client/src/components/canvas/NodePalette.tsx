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
      <div className="flex w-11 shrink-0 flex-col items-center border-r border-[#1E2636] bg-[#0B0E15] py-2.5">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Mở bảng Node & Workflow"
          className="rounded-md p-1.5 text-slate-400 hover:bg-[#171E2C] hover:text-slate-100"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <aside className="flex w-[268px] shrink-0 flex-col border-r border-[#1E2636] bg-[#0B0E15]">
      {/* Saved Workflows Switcher (Tagged C1–C6) */}
      <div className="border-b border-[#1E2636] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <FolderGit2 className="h-3.5 w-3.5 text-cyan-400" />
            Workflow theo Case
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigateTo('/cases')}
              title="Tạo Flow mới từ thư viện 6 Case"
              className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200 hover:bg-cyan-500/20"
            >
              <Compass className="h-3 w-3" />
              Mới
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Thu gọn palette"
              className="rounded p-1 text-slate-400 hover:bg-[#171E2C] hover:text-slate-100"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-0.5">
          {workflows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#243046] p-2.5 text-center text-[11px] text-slate-500">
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
                  className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                    active
                      ? 'border-cyan-500/50 bg-cyan-500/12 text-cyan-100'
                      : 'border-transparent bg-[#101520] text-slate-300 hover:border-[#253045] hover:bg-[#151C2A]'
                  }`}
                >
                  <span className="shrink-0 rounded bg-[#1A2233] px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                    {wf.caseId}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-medium">{wf.name}</div>
                    <div className="font-mono text-[9px] text-slate-500">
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
      <div className="border-b border-[#1E2636] p-3">
        <div className="text-xs font-semibold text-slate-200">
          Kho 15 Node (Kéo hoặc bấm +)
        </div>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm node (#14, FFmpeg, Gate...)"
            className="w-full rounded-lg border border-[#222B3D] bg-[#080B11] py-1.5 pr-2.5 pl-8 text-[11px] text-slate-200 placeholder:text-slate-600"
          />
        </div>
      </div>

      {/* Node List Grouped */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-3">
        {GROUP_META.map((group) => {
          const items = filteredNodes.filter((n) => n.group === group.id);
          if (items.length === 0) return null;
          return (
            <div key={group.id} className="space-y-1.5">
              <div className="text-[10px] font-semibold text-slate-500">{group.label}</div>
              {items.map((node) => (
                <div
                  key={node.type}
                  draggable
                  onDragStart={(evt) => {
                    evt.dataTransfer.setData('application/flowforge-node-type', node.type);
                    evt.dataTransfer.effectAllowed = 'move';
                  }}
                  onClick={() => onAddNode(node.type)}
                  className="group flex cursor-grab items-start gap-2 rounded-lg border border-[#1E2738] bg-[#101520] p-2 transition-colors hover:border-[#32425E] hover:bg-[#151D2B] active:cursor-grabbing"
                >
                  <span
                    className="mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: node.accentColor }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] font-medium text-slate-200">
                        #{node.number} {node.label}
                      </span>
                      <Plus className="h-3 w-3 shrink-0 text-slate-500 opacity-0 group-hover:opacity-100 group-hover:text-cyan-300" />
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[10px] text-slate-500">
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
