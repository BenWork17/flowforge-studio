import type { RunSseEvent } from '@shared/index';

export type SseListener = (event: RunSseEvent) => void;

/**
 * In-memory pub/sub hub streaming live workflow run events over Hono SSE.
 */
export class RunSseHub {
  private readonly listeners = new Map<string, Set<SseListener>>();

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
    if (!set || set.size === 0) return;
    for (const listener of set) {
      try {
        listener(event);
      } catch {
        // Never allow a single disconnected client listener to break engine execution
      }
    }
  }

  subscriberCount(runId: string): number {
    return this.listeners.get(runId)?.size ?? 0;
  }
}

export const globalSseHub = new RunSseHub();
