import React, { useEffect, useMemo, useState } from 'react';
import { Compass, History } from 'lucide-react';
import {
  NODE_CATALOG,
  type ExecutionMode,
  type NodeType,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowRecord,
  type WorkflowRun,
} from '@shared/index';
import { api } from '@/lib/api';
import { navigateTo, useRoute } from '@/lib/router';
import { subscribeToRunStream } from '@/lib/sse';
import { useStudioStore } from '@/lib/store';
import { FlowCanvas, validateDagKahn } from '@/components/canvas/FlowCanvas';
import { NodeInspector } from '@/components/canvas/NodeInspector';
import { NodePalette } from '@/components/canvas/NodePalette';
import { N8nExportModal } from '@/components/modals/N8nExportModal';
import { RunCaseModal } from '@/components/modals/RunCaseModal';

export function StudioPage(): React.ReactElement {
  const route = useRoute();
  const workflows = useStudioStore((s) => s.workflows);
  const channels = useStudioStore((s) => s.channels);
  const activeWorkflowId = useStudioStore((s) => s.activeWorkflowId);
  const activeRun = useStudioStore((s) => s.activeRun);
  const activeNodeExecutions = useStudioStore((s) => s.activeNodeExecutions);
  const sseConnected = useStudioStore((s) => s.sseConnected);

  const setActiveWorkflowId = useStudioStore((s) => s.setActiveWorkflowId);
  const setActiveRunState = useStudioStore((s) => s.setActiveRunState);
  const setSseConnected = useStudioStore((s) => s.setSseConnected);
  const applySseEvent = useStudioStore((s) => s.applySseEvent);
  const refreshWorkflows = useStudioStore((s) => s.refreshWorkflows);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [draftGraph, setDraftGraph] = useState<WorkflowGraph | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [showRunModal, setShowRunModal] = useState(false);
  const [showN8nModal, setShowN8nModal] = useState(false);

  // Sync ?workflowId= query parameter if provided
  useEffect(() => {
    const qWfId = route.params.get('workflowId');
    if (qWfId && qWfId !== activeWorkflowId) {
      setActiveWorkflowId(qWfId);
    }
  }, [route.params, activeWorkflowId, setActiveWorkflowId]);

  const activeWorkflow: WorkflowRecord | null = useMemo(
    () => workflows.find((w) => w.id === activeWorkflowId) ?? workflows[0] ?? null,
    [workflows, activeWorkflowId],
  );

  // Hydrate draftGraph whenever activeWorkflow switches
  useEffect(() => {
    if (!activeWorkflow) {
      setDraftGraph(null);
      return;
    }
    setDraftGraph(activeWorkflow.graph);
    setDirty(false);
    setSelectedNodeId(null);

    // Fetch runs history for this workflow
    api
      .getRuns(activeWorkflow.id)
      .then((runs) => {
        setWorkflowRuns(runs);
        const qRunId = route.params.get('runId');
        const preferred =
          (qRunId ? runs.find((r) => r.id === qRunId) : null) ??
          runs.find((r) => r.status === 'running' || r.status === 'paused_human') ??
          runs[0];
        if (preferred) {
          return api.getRunDetail(preferred.id).then((detail) => {
            setActiveRunState(detail.run, detail.nodeExecutions);
          });
        }
        setActiveRunState(null, []);
        return undefined;
      })
      .catch(() => {
        setWorkflowRuns([]);
      });
  }, [activeWorkflow, route.params, setActiveRunState]);

  // Live SSE Subscription whenever activeRun exists
  useEffect(() => {
    if (!activeRun?.id) {
      setSseConnected(false);
      return;
    }
    const handle = subscribeToRunStream(activeRun.id, {
      onOpen: () => setSseConnected(true),
      onEvent: (evt) => applySseEvent(evt),
      onError: () => setSseConnected(false),
    });
    return () => {
      handle.close();
      setSseConnected(false);
    };
  }, [activeRun?.id, applySseEvent, setSseConnected]);

  const currentGraph = draftGraph ?? activeWorkflow?.graph ?? null;
  const selectedNode = useMemo(
    () => currentGraph?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [currentGraph, selectedNodeId],
  );

  const handleGraphChange = (next: WorkflowGraph): void => {
    setDraftGraph(next);
    setDirty(true);
  };

  const handleAddNode = (nodeType: NodeType, position?: { x: number; y: number }): void => {
    if (!currentGraph) return;
    const cat = NODE_CATALOG[nodeType];
    const maxX = Math.max(...currentGraph.nodes.map((n) => n.position.x), 0);
    const newNode: WorkflowNode = {
      id: `${nodeType}_${Date.now().toString(36)}`,
      type: nodeType,
      label: cat.label,
      position: position ?? { x: maxX + 340, y: 140 },
      config: { ...cat.defaultConfig },
    };
    handleGraphChange({
      nodes: [...currentGraph.nodes, newNode],
      edges: currentGraph.edges,
    });
    setSelectedNodeId(newNode.id);
  };

  const handleUpdateNode = (updated: WorkflowNode): void => {
    if (!currentGraph) return;
    handleGraphChange({
      nodes: currentGraph.nodes.map((n) => (n.id === updated.id ? updated : n)),
      edges: currentGraph.edges,
    });
  };

  const handleDeleteNode = (nodeId: string): void => {
    if (!currentGraph) return;
    handleGraphChange({
      nodes: currentGraph.nodes.filter((n) => n.id !== nodeId),
      edges: currentGraph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    });
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  const handleSaveGraph = async (): Promise<void> => {
    if (!activeWorkflow || !currentGraph) return;
    const kahn = validateDagKahn(currentGraph.nodes, currentGraph.edges);
    if (!kahn.valid) {
      pushToast({
        tone: 'error',
        title: 'Kahn Cycle Validator chặn lưu đồ thị',
        description: `Phát hiện vòng lặp tại: ${kahn.cycleNodeIds.join(', ')}`,
      });
      return;
    }
    setSaving(true);
    try {
      await api.saveWorkflow(
        {
          name: activeWorkflow.name,
          description: activeWorkflow.description,
          caseId: activeWorkflow.caseId,
          channelId: activeWorkflow.channelId,
          seriesId: activeWorkflow.seriesId,
          episodeId: activeWorkflow.episodeId,
          upstreamRefAttached: currentGraph.nodes.some((n) => n.type === 'reference_video_analyzer'),
          launchParams: activeWorkflow.launchParams,
          graph: currentGraph,
        },
        activeWorkflow.id,
      );
      await refreshWorkflows();
      setDirty(false);
      pushToast({ tone: 'success', title: 'Đã lưu đồ thị Workflow vào SQLite' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu đồ thị thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API /api/workflows.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLaunchSingle = async (args: {
    episodeId: string | null;
    executionMode: ExecutionMode;
    launchParamsOverride: Record<string, unknown>;
  }): Promise<void> => {
    if (!activeWorkflow) return;
    if (dirty) await handleSaveGraph();
    try {
      const detail = await api.startRun({
        workflowId: activeWorkflow.id,
        episodeId: args.episodeId,
        executionMode: args.executionMode,
        launchParamsOverride: args.launchParamsOverride,
      });
      setActiveRunState(detail.run, detail.nodeExecutions);
      setWorkflowRuns((prev) => [detail.run, ...prev.filter((r) => r.id !== detail.run.id)]);
      await refreshBridgeQueue();
      pushToast({
        tone: detail.run.status === 'paused_human' ? 'warning' : 'success',
        title:
          detail.run.status === 'paused_human'
            ? 'Run tạm dừng tại Human Gate / Flow Bridge'
            : `Đã khởi chạy Run ${detail.run.id.slice(0, 8)}`,
        description:
          detail.run.status === 'paused_human'
            ? 'Mở màn hình /bridge hoặc duyệt ngay trong thanh phải.'
            : 'Đang phát luồng trạng thái SSE trực tiếp trên canvas.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Khởi chạy DAG thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API /api/runs.',
      });
    }
  };

  const handleLaunchBatch = async (args: {
    seriesId: string;
    episodeIds: string[];
    executionMode: ExecutionMode;
    maxConcurrency: number;
  }): Promise<void> => {
    if (!activeWorkflow) return;
    if (dirty) await handleSaveGraph();
    try {
      const res = await api.startBatchRun({
        workflowId: activeWorkflow.id,
        seriesId: args.seriesId,
        episodeIds: args.episodeIds,
        executionMode: args.executionMode,
        maxConcurrency: args.maxConcurrency,
      });
      if (res.runs[0]) {
        const detail = await api.getRunDetail(res.runs[0].id);
        setActiveRunState(detail.run, detail.nodeExecutions);
        setWorkflowRuns((prev) => [...res.runs, ...prev]);
      }
      await refreshBridgeQueue();
      pushToast({
        tone: 'success',
        title: `Đã khởi chạy Batch Fan-Out (${res.runs.length} tập)`,
        description: `Pha A nối tiếp State Graph → Pha B song song tối đa ${args.maxConcurrency} luồng.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Batch Fan-Out thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API /api/runs/batch.',
      });
    }
  };

  const handleRetryFromNode = async (nodeId: string): Promise<void> => {
    if (!activeRun) return;
    try {
      const detail = await api.retryRunFromNode(activeRun.id, nodeId);
      setActiveRunState(detail.run, detail.nodeExecutions);
      await refreshBridgeQueue();
      pushToast({
        tone: 'success',
        title: `Đã chạy lại từ node ${nodeId}`,
        description: 'Giữ nguyên toàn bộ output upstream, chỉ thực thi lại nhánh downstream.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Retry từ node thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API retry.',
      });
    }
  };

  const handleApproveGate = async (nodeId: string, notes: string): Promise<void> => {
    if (!activeRun) return;
    try {
      const detail = await api.resumeRun(activeRun.id, {
        nodeId,
        decision: 'approved',
        reviewer: 'Studio Director',
        notes: notes || 'Đã duyệt từ Flow Studio Inspector',
        checkedItems: ['human_verified'],
      });
      setActiveRunState(detail.run, detail.nodeExecutions);
      await refreshBridgeQueue();
      pushToast({
        tone: 'success',
        title: 'Đã duyệt Gate & tiếp tục DAG',
        description: `Trạng thái Run hiện tại: ${detail.run.status}`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Duyệt Gate thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API resume.',
      });
    }
  };

  const handleDeleteWorkflow = async (workflowId: string): Promise<void> => {
    try {
      await api.deleteWorkflow(workflowId);
      if (activeWorkflowId === workflowId) {
        setActiveWorkflowId(null);
      }
      await Promise.all([refreshWorkflows(), refreshBridgeQueue()]);
      pushToast({ tone: 'info', title: 'Đã xóa Workflow khỏi Flow Studio' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xóa Workflow thất bại',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  if (!activeWorkflow || !currentGraph) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-transparent p-8 text-center">
        <div className="border-beam max-w-lg p-10">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-[0_6px_18px_rgba(255,90,31,0.34)]">
            <Compass className="h-7 w-7" />
          </div>
          <h2 className="font-display mt-5 text-xl font-bold text-[#0F172A]">
            Chưa có Workflow nào được chọn
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[#475569]">
            Hãy vào thư viện 6 Pure Expert Cases để khởi tạo 1 Flow thuần khiết theo bài toán của
            bạn.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => navigateTo('/autopilot')}
              className="btn-primary"
            >
              <span>Mở AI Tạo Phim</span>
            </button>
            <button
              type="button"
              onClick={() => navigateTo('/cases')}
              className="btn-secondary"
            >
              <Compass className="h-4 w-4 text-[#EA580C]" />
              <span>Mở thư viện /cases</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-transparent">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <NodePalette
          workflows={workflows}
          activeWorkflowId={activeWorkflow.id}
          onSelectWorkflow={(id) => {
            setActiveWorkflowId(id);
            navigateTo('/studio', { workflowId: id });
          }}
          onDeleteWorkflow={(id) => void handleDeleteWorkflow(id)}
          onAddNode={(nodeType) => handleAddNode(nodeType)}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <FlowCanvas
            workflow={activeWorkflow}
            graph={currentGraph}
            nodeExecutions={activeNodeExecutions}
            activeRun={activeRun}
            sseConnected={sseConnected}
            dirty={dirty}
            saving={saving}
            selectedNodeId={selectedNodeId}
            onGraphChange={handleGraphChange}
            onSelectNode={setSelectedNodeId}
            onDropNewNode={(nodeType, pos) => handleAddNode(nodeType, pos)}
            onSave={() => void handleSaveGraph()}
            onOpenRunModal={() => setShowRunModal(true)}
            onOpenN8nModal={() => setShowN8nModal(true)}
          />

          {/* Compact Run History Strip */}
          {workflowRuns.length > 0 && (
            <div className="flex items-center gap-2.5 overflow-x-auto border-t border-[#E2E8F0] bg-white/82 px-4 py-2 text-[13.5px] backdrop-blur-lg">
              <span className="flex shrink-0 items-center gap-1.5 font-semibold text-[#475569]">
                <History className="h-4 w-4 text-[#EA580C]" />
                Lịch sử Run:
              </span>
              {workflowRuns.slice(0, 8).map((r) => {
                const isSelected = activeRun?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      void api.getRunDetail(r.id).then((detail) => {
                        setActiveRunState(detail.run, detail.nodeExecutions);
                      });
                    }}
                    className={`shrink-0 cursor-pointer rounded-[6px] border px-2.5 py-1 font-mono text-[13px] font-semibold tabular-nums transition-all ${
                      isSelected
                        ? 'border-[#EA580C] bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-[0_2px_6px_rgba(234,88,12,0.28)]'
                        : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                    }`}
                  >
                    {r.id.slice(0, 8)} · {r.status} · ${r.totalEstimatedCostUsd.toFixed(2)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <NodeInspector
          workflowCaseId={activeWorkflow.caseId}
          node={selectedNode}
          execution={selectedNode ? activeNodeExecutions[selectedNode.id] : undefined}
          activeRun={activeRun}
          onUpdateNode={handleUpdateNode}
          onDeleteNode={handleDeleteNode}
          onRetryFromNode={handleRetryFromNode}
          onApproveGate={handleApproveGate}
          onClose={() => setSelectedNodeId(null)}
        />
      </div>

      {showRunModal && (
        <RunCaseModal
          workflow={activeWorkflow}
          channels={channels}
          onClose={() => setShowRunModal(false)}
          onLaunchSingle={handleLaunchSingle}
          onLaunchBatch={handleLaunchBatch}
        />
      )}

      {showN8nModal && (
        <N8nExportModal workflow={activeWorkflow} onClose={() => setShowN8nModal(false)} />
      )}
    </div>
  );
}
