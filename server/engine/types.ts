import type { DatabaseSync } from 'node:sqlite';
import type {
  CaseId,
  ExecutionArtifact,
  ExecutionMode,
  NodeType,
  WorkflowNode,
  WorkflowRecord,
  WorkflowRun,
} from '@shared/index';

export interface NodeExecutionContext {
  db: DatabaseSync;
  dataDir: string;
  run: WorkflowRun;
  workflow: WorkflowRecord;
  node: WorkflowNode;
  attempt: number;
  executionMode: ExecutionMode;
  caseId: CaseId;
  launchParams: Record<string, unknown>;
  upstreamOutputs: Record<string, Record<string, unknown>>;
  humanResumePayload?: {
    decision: 'approved' | 'rejected';
    reviewer: string;
    notes: string;
    checkedItems: string[];
    payload?: Record<string, unknown>;
  };
  log: (message: string) => void;
}

export interface NodeExecutionResult {
  status: 'completed' | 'paused_human' | 'failed';
  branchTaken?: string | null;
  output?: Record<string, unknown>;
  artifacts?: ExecutionArtifact[];
  estimatedCostUsd?: number;
  flowCreditsUsed?: number;
  pauseReason?: string;
  errorMessage?: string;
  retryable?: boolean;
}

export type NodeExecutorFn = (ctx: NodeExecutionContext) => Promise<NodeExecutionResult>;

export type NodeExecutorRegistry = Partial<Record<NodeType, NodeExecutorFn>>;
