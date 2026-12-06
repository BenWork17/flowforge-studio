import { create } from 'zustand';
import type {
  BridgeQueueItem,
  ChannelTreeNode,
  ExtensionStatusResponse,
  HealthResponse,
  MaskedSettingsResponse,
  NodeExecution,
  RunSseEvent,
  WorkflowRecord,
  WorkflowRun,
} from '@shared/index';
import { api } from './api';

export interface ToastItem {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  description?: string;
}

interface StudioState {
  health: HealthResponse | null;
  settings: MaskedSettingsResponse | null;
  extensionStatus: ExtensionStatusResponse | null;
  channels: ChannelTreeNode[];
  workflows: WorkflowRecord[];
  bridgeQueue: BridgeQueueItem[];

  activeChannelId: string | null;
  activeSeriesId: string | null;
  activeWorkflowId: string | null;
  activeRun: WorkflowRun | null;
  activeNodeExecutions: Record<string, NodeExecution>;
  sseConnected: boolean;

  toasts: ToastItem[];
  bootstrapped: boolean;

  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;

  refreshSystemStatus: () => Promise<void>;
  refreshExtensionStatus: () => Promise<void>;
  refreshChannels: () => Promise<void>;
  refreshWorkflows: () => Promise<void>;
  refreshBridgeQueue: () => Promise<void>;
  bootstrap: () => Promise<void>;

  setActiveChannelId: (id: string | null) => void;
  setActiveSeriesId: (id: string | null) => void;
  setActiveWorkflowId: (id: string | null) => void;
  setActiveRunState: (run: WorkflowRun | null, nodeExecutions: NodeExecution[]) => void;
  setSseConnected: (connected: boolean) => void;
  applySseEvent: (evt: RunSseEvent) => void;
}

function toNodeExecutionMap(list: NodeExecution[]): Record<string, NodeExecution> {
  const map: Record<string, NodeExecution> = {};
  for (const exec of list) {
    map[exec.nodeId] = exec;
  }
  return map;
}

export const useStudioStore = create<StudioState>((set, get) => ({
  health: null,
  settings: null,
  extensionStatus: null,
  channels: [],
  workflows: [],
  bridgeQueue: [],

  activeChannelId: null,
  activeSeriesId: null,
  activeWorkflowId: null,
  activeRun: null,
  activeNodeExecutions: {},
  sseConnected: false,

  toasts: [],
  bootstrapped: false,

  pushToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...toast, id }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 5200);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  refreshSystemStatus: async () => {
    try {
      const [health, settings] = await Promise.all([
        api.getHealth().catch(() => null),
        api.getSettings().catch(() => null),
      ]);
      set({
        ...(health ? { health } : {}),
        ...(settings ? { settings } : {}),
      });
    } catch {
      // Keep previous status silently on transient poll failure
    }
  },

  refreshExtensionStatus: async () => {
    try {
      const extensionStatus = await api.getExtensionStatus();
      set({ extensionStatus });
    } catch {
      // Keep previous extension status silently on transient poll failure
    }
  },

  refreshChannels: async () => {
    try {
      const channels = await api.getChannelsTree();
      set((s) => {
        const chExists = s.activeChannelId && channels.some((c) => c.id === s.activeChannelId);
        const nextChannelId = chExists ? s.activeChannelId : (channels[0]?.id ?? null);
        const activeCh = channels.find((c) => c.id === nextChannelId);
        const serExists =
          s.activeSeriesId &&
          channels.some((c) => c.series.some((ser) => ser.id === s.activeSeriesId));
        const nextSeriesId = serExists ? s.activeSeriesId : (activeCh?.series[0]?.id ?? null);
        return {
          channels,
          activeChannelId: nextChannelId,
          activeSeriesId: nextSeriesId,
        };
      });
    } catch {
      // ignore during offline startup
    }
  },

  refreshWorkflows: async () => {
    try {
      const workflows = await api.getWorkflows();
      set((s) => {
        const wfExists = s.activeWorkflowId && workflows.some((w) => w.id === s.activeWorkflowId);
        return {
          workflows,
          activeWorkflowId: wfExists ? s.activeWorkflowId : (workflows[0]?.id ?? null),
        };
      });
    } catch {
      // ignore during offline startup
    }
  },

  refreshBridgeQueue: async () => {
    try {
      const bridgeQueue = await api.getBridgeQueue();
      set({ bridgeQueue });
    } catch {
      // ignore
    }
  },

  bootstrap: async () => {
    await Promise.all([
      get().refreshSystemStatus(),
      get().refreshExtensionStatus(),
      get().refreshChannels(),
      get().refreshWorkflows(),
      get().refreshBridgeQueue(),
    ]);
    set({ bootstrapped: true });
  },

  setActiveChannelId: (id) => set({ activeChannelId: id }),
  setActiveSeriesId: (id) => set({ activeSeriesId: id }),
  setActiveWorkflowId: (id) => set({ activeWorkflowId: id }),

  setActiveRunState: (run, nodeExecutions) =>
    set({
      activeRun: run,
      activeNodeExecutions: toNodeExecutionMap(nodeExecutions),
    }),

  setSseConnected: (connected) => set({ sseConnected: connected }),

  applySseEvent: (evt) => {
    if (evt.type === 'heartbeat') return;

    const currentRun = get().activeRun;

    if (evt.type === 'run_snapshot') {
      if (currentRun && evt.run.id !== currentRun.id) return;
      set((s) => {
        if (s.activeRun && evt.run.id !== s.activeRun.id) return s;
        return {
          activeRun: evt.run,
          activeNodeExecutions: toNodeExecutionMap(evt.nodeExecutions),
        };
      });
      return;
    }

    if ('runId' in evt && evt.runId && currentRun && evt.runId !== currentRun.id) {
      return;
    }

    if (evt.type === 'run_status') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        return {
          activeRun: s.activeRun ? { ...s.activeRun, status: evt.status, updatedAt: evt.timestamp } : null,
        };
      });
      return;
    }

    if (evt.type === 'node_started') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        const prev = s.activeNodeExecutions[evt.nodeId];
        const next: NodeExecution = prev
          ? {
              ...prev,
              status: 'running',
              attempt: evt.attempt,
              startedAt: evt.timestamp,
              errorMessage: null,
            }
          : {
              id: `${evt.runId}:${evt.nodeId}`,
              runId: evt.runId,
              nodeId: evt.nodeId,
              nodeType: evt.nodeType,
              status: 'running',
              attempt: evt.attempt,
              maxRetries: 2,
              branchTaken: null,
              inputJson: null,
              outputJson: null,
              artifacts: [],
              logs: [],
              startedAt: evt.timestamp,
              finishedAt: null,
              errorMessage: null,
            };
        return {
          activeNodeExecutions: { ...s.activeNodeExecutions, [evt.nodeId]: next },
        };
      });
      return;
    }

    if (evt.type === 'node_log') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        const prev = s.activeNodeExecutions[evt.nodeId];
        if (!prev) return s;
        return {
          activeNodeExecutions: {
            ...s.activeNodeExecutions,
            [evt.nodeId]: {
              ...prev,
              logs: [...prev.logs, evt.message],
            },
          },
        };
      });
      return;
    }

    if (evt.type === 'node_paused_human') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        const prev = s.activeNodeExecutions[evt.nodeId];
        const next: NodeExecution = prev
          ? {
              ...prev,
              status: 'paused_human',
              logs: [...prev.logs, `[PAUSED] ${evt.reason}`],
            }
          : {
              id: `${evt.runId}:${evt.nodeId}`,
              runId: evt.runId,
              nodeId: evt.nodeId,
              nodeType: evt.nodeType,
              status: 'paused_human',
              attempt: 1,
              maxRetries: 2,
              branchTaken: null,
              inputJson: null,
              outputJson: null,
              artifacts: [],
              logs: [`[PAUSED] ${evt.reason}`],
              startedAt: evt.timestamp,
              finishedAt: null,
              errorMessage: null,
            };
        return {
          activeRun: s.activeRun
            ? { ...s.activeRun, status: 'paused_human', updatedAt: evt.timestamp }
            : null,
          activeNodeExecutions: { ...s.activeNodeExecutions, [evt.nodeId]: next },
        };
      });
      void get().refreshBridgeQueue();
      return;
    }

    if (evt.type === 'node_completed') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        const prev = s.activeNodeExecutions[evt.nodeId];
        const next: NodeExecution = prev
          ? {
              ...prev,
              status: 'completed',
              branchTaken: evt.branchTaken,
              outputJson: evt.outputJson,
              artifacts: evt.artifacts,
              finishedAt: evt.timestamp,
              errorMessage: null,
            }
          : {
              id: `${evt.runId}:${evt.nodeId}`,
              runId: evt.runId,
              nodeId: evt.nodeId,
              nodeType: evt.nodeType,
              status: 'completed',
              attempt: 1,
              maxRetries: 2,
              branchTaken: evt.branchTaken,
              inputJson: null,
              outputJson: evt.outputJson,
              artifacts: evt.artifacts,
              logs: [],
              startedAt: evt.timestamp,
              finishedAt: evt.timestamp,
              errorMessage: null,
            };
        return {
          activeNodeExecutions: { ...s.activeNodeExecutions, [evt.nodeId]: next },
        };
      });
      return;
    }

    if (evt.type === 'node_failed') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        const prev = s.activeNodeExecutions[evt.nodeId];
        if (!prev) return s;
        return {
          activeNodeExecutions: {
            ...s.activeNodeExecutions,
            [evt.nodeId]: {
              ...prev,
              status: 'failed',
              errorMessage: evt.errorMessage,
              finishedAt: evt.timestamp,
            },
          },
        };
      });
      return;
    }

    if (evt.type === 'run_completed') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        return {
          activeRun: s.activeRun
            ? {
                ...s.activeRun,
                status: 'completed',
                totalEstimatedCostUsd: evt.totalEstimatedCostUsd,
                finishedAt: evt.timestamp,
                updatedAt: evt.timestamp,
              }
            : null,
        };
      });
      void get().refreshBridgeQueue();
      return;
    }

    if (evt.type === 'run_failed') {
      set((s) => {
        if (evt.runId && s.activeRun && evt.runId !== s.activeRun.id) return s;
        return {
          activeRun: s.activeRun
            ? {
                ...s.activeRun,
                status: 'failed',
                errorMessage: evt.errorMessage,
                finishedAt: evt.timestamp,
                updatedAt: evt.timestamp,
              }
            : null,
        };
      });
    }
  },
}));
