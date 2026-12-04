import type { RunSseEvent } from '@shared/index';

export type SseListener = (event: RunSseEvent) => void;

export interface BridgeSseEvent {
  type:
    | 'queue_snapshot'
    | 'queue_updated'
    | 'take_ingested'
    | 'take_undone'
    | 'take_reassigned'
    | 'take_approved'
    | 'run_resumed'
    | 'heartbeat';
  runId?: string;
  shotId?: string;
  takeId?: string;
  payload?: Record<string, unknown>;
  timestamp: string;
}

export type BridgeSseListener = (event: BridgeSseEvent) => void;

/**
 * In-memory pub/sub hub streaming live workflow run events AND
 * Chrome MV3 Side-Panel bridge queue events over Hono SSE.
 */
export class RunSseHub {
  private readonly listeners = new Map<string, Set<SseListener>>();
  private readonly bridgeListeners = new Set<BridgeSseListener>();

  subscribe(runId: string, listener: SseListener): () => void {
    let set = this.listeners.get(runId);
    if (!set) {
      set = new Set();
      this.listeners.set(runId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(runId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(runId);
      }
    };
  }

  publish(runId: string, event: RunSseEvent): void {
    const set = this.listeners.get(runId);
    if (set && set.size > 0) {
      for (const listener of set) {
        try {
          listener(event);
        } catch {
          // Never allow a single disconnected client listener to break engine execution
        }
      }
    }

    // Automatically broadcast run pause / status / completion to Extension Side-Panel stream!
    if (
      event.type === 'node_paused_human' ||
      event.type === 'run_completed' ||
      event.type === 'run_failed' ||
      event.type === 'run_status'
    ) {
      this.publishBridge({
        type: 'queue_updated',
        runId,
        payload: { sourceEvent: event.type },
        timestamp: event.timestamp,
      });
    }
  }

  subscribeBridge(listener: BridgeSseListener): () => void {
    this.bridgeListeners.add(listener);
    return () => {
      this.bridgeListeners.delete(listener);
    };
  }

  publishBridge(event: BridgeSseEvent): void {
    for (const listener of this.bridgeListeners) {
      try {
        listener(event);
      } catch {
        // Ignore disconnected listeners
      }
    }
  }

  subscriberCount(runId: string): number {
    return this.listeners.get(runId)?.size ?? 0;
  }

  bridgeSubscriberCount(): number {
    return this.bridgeListeners.size;
  }
}

export const globalSseHub = new RunSseHub();
