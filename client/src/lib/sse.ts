import type { RunSseEvent } from '@shared/index';

export interface RunStreamHandlers {
  onEvent: (event: RunSseEvent) => void;
  onOpen?: () => void;
  onError?: (err: Event) => void;
}

export interface RunStreamHandle {
  close: () => void;
}

export interface BridgeSseEvent {
  type:
    | 'connected'
    | 'heartbeat'
    | 'take_ingested'
    | 'take_updated'
    | 'take_audited'
    | 'shot_retake_armed'
    | 'queue_updated'
    | 'run_resumed'
    | string;
  runId?: string;
  nodeId?: string;
  episodeId?: string;
  shotId?: string;
  takeId?: string;
  timestamp?: string;
  [key: string]: unknown;
}

export interface BridgeStreamOptions {
  onOpen?: () => void;
  onError?: (err: Event) => void;
  onStatusChange?: (connected: boolean) => void;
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

const NAMED_BRIDGE_SSE_TYPES = [
  'connected',
  'heartbeat',
  'take_ingested',
  'take_updated',
  'take_audited',
  'shot_retake_armed',
  'queue_updated',
  'run_resumed',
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

function parseBridgeEvent(raw: string, fallbackEventName?: string): BridgeSseEvent | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.type === 'string') {
      return parsed as BridgeSseEvent;
    }
    if (fallbackEventName) {
      return { ...parsed, type: fallbackEventName } as BridgeSseEvent;
    }
    return null;
  } catch {
    if (fallbackEventName) {
      return { type: fallbackEventName, raw };
    }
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

/**
 * Real-time web-UI SSE subscription for /api/bridge/stream with graceful backoff reconnect.
 */
export function subscribeBridgeStream(
  onEvent: (event: BridgeSseEvent) => void,
  options?: BridgeStreamOptions,
): RunStreamHandle {
  let closed = false;
  let source: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let retryDelayMs = 1500;

  const dispatch = (rawData: string, fallbackType?: string): void => {
    const parsed = parseBridgeEvent(rawData, fallbackType);
    if (parsed) {
      onEvent(parsed);
    }
  };

  const clearReconnectTimer = (): void => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = (): void => {
    if (closed) return;
    clearReconnectTimer();

    const nextSource = new EventSource('/api/bridge/stream');
    source = nextSource;

    nextSource.onopen = () => {
      if (closed) return;
      retryDelayMs = 1500;
      options?.onStatusChange?.(true);
      options?.onOpen?.();
    };

    nextSource.onmessage = (evt: MessageEvent<string>) => {
      if (closed) return;
      dispatch(evt.data);
    };

    for (const eventName of NAMED_BRIDGE_SSE_TYPES) {
      nextSource.addEventListener(eventName, (evt: Event) => {
        if (closed) return;
        const msg = evt as MessageEvent<string>;
        if (typeof msg.data === 'string') {
          dispatch(msg.data, eventName);
        }
      });
    }

    nextSource.onerror = (err) => {
      if (closed) return;
      options?.onStatusChange?.(false);
      options?.onError?.(err);

      // If browser closed the EventSource permanently, schedule graceful backoff reconnect
      if (nextSource.readyState === EventSource.CLOSED) {
        nextSource.close();
        if (source === nextSource) {
          source = null;
        }
        clearReconnectTimer();
        const delay = retryDelayMs;
        retryDelayMs = Math.min(15000, Math.round(retryDelayMs * 1.6));
        reconnectTimer = window.setTimeout(() => {
          connect();
        }, delay);
      }
    };
  };

  connect();

  return {
    close: () => {
      closed = true;
      clearReconnectTimer();
      if (source) {
        source.close();
        source = null;
      }
      options?.onStatusChange?.(false);
    },
  };
}
