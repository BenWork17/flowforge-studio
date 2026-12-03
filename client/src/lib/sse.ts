import type { RunSseEvent } from '@shared/index';

export interface RunStreamHandlers {
  onEvent: (event: RunSseEvent) => void;
  onOpen?: () => void;
  onError?: (err: Event) => void;
}

export interface RunStreamHandle {
  close: () => void;
}

const NAMED_SSE_TYPES = [
  'run_snapshot',
  'run_status',
  'node_started',
  'node_log',
  'node_paused_human',
  'node_completed',
  'node_failed',
  'run_completed',
  'run_failed',
  'heartbeat',
  // Legacy/alias names just in case
  'run:node_updated',
  'run:log',
  'run:paused',
  'run:completed',
] as const;

function parseIncomingEvent(raw: string, fallbackEventName?: string): RunSseEvent | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.type === 'string') {
      return parsed as unknown as RunSseEvent;
    }
    if (fallbackEventName) {
      return { ...parsed, type: fallbackEventName } as unknown as RunSseEvent;
    }
    return null;
  } catch {
    return null;
  }
}

export function subscribeToRunStream(
  runId: string,
  handlers: RunStreamHandlers,
): RunStreamHandle {
  const url = `/api/runs/${encodeURIComponent(runId)}/stream`;
  const source = new EventSource(url);

  const dispatch = (rawData: string, fallbackType?: string): void => {
    const parsed = parseIncomingEvent(rawData, fallbackType);
    if (parsed) {
      handlers.onEvent(parsed);
    }
  };

  source.onopen = () => {
    handlers.onOpen?.();
  };

  source.onmessage = (evt: MessageEvent<string>) => {
    dispatch(evt.data);
  };

  for (const eventName of NAMED_SSE_TYPES) {
    source.addEventListener(eventName, (evt: Event) => {
      const msg = evt as MessageEvent<string>;
      if (typeof msg.data === 'string') {
        dispatch(msg.data, eventName);
      }
    });
  }

  source.onerror = (err) => {
    handlers.onError?.(err);
  };

  return {
    close: () => {
      source.close();
    },
  };
}
