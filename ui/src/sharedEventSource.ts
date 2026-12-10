export interface SharedEventSourceOptions {
  url: string;
  eventNames: readonly string[];
  /** Event types whose latest payload is cached by the leader and replayed to late-joining follower tabs. */
  replayEvents?: readonly string[];
  /** Reopen interval (ms) when EventSource enters CLOSED state (e.g. dev proxy 500 during backend restart). */
  reopenAfterMs?: number;
  onOpen?: () => void;
  onError?: () => void;
  onEvent: (type: string, data: string) => void;
}

export interface SharedEventSourceHandle {
  close: () => void;
}

type ChannelMessage =
  | { kind: "event"; type: string; data: string }
  | { kind: "open" }
  | { kind: "error" }
  | { kind: "status-req" }
  | { kind: "status"; connected: boolean; replay: Array<{ type: string; data: string }> };

/**
 * Shares a single HTTP `EventSource` connection across all browser tabs on the same origin + URL
 * using the Web Locks API (`navigator.locks`) for instant leader election and `BroadcastChannel`
 * for fan-out.
 *
 * Why: Plain `http://` (HTTP/1.1) limits browsers to 6 concurrent connections per origin. Without
 * cross-tab sharing, opening 3 tabs that each hold 2 SSE streams (`/api/events` + `/__notes/events`)
 * completely exhausts the 6-connection pool, freezing page loads and causing `fetch` calls to fail.
 */
export function createSharedEventSource(
  options: SharedEventSourceOptions,
): SharedEventSourceHandle {
  const {
    url,
    eventNames,
    replayEvents = [],
    reopenAfterMs = 3_000,
    onOpen,
    onError,
    onEvent,
  } = options;

  let stopped = false;
  let source: EventSource | null = null;
  let reopenTimer: number | undefined;
  let isLeader = false;
  let leaderConnected = false;
  let releaseLock: (() => void) | null = null;
  const replaySet = new Set(replayEvents);
  const replayCache = new Map<string, string>();

  const canShare =
    typeof window !== "undefined" &&
    typeof BroadcastChannel === "function" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.locks?.request);

  const channel = canShare ? new BroadcastChannel(`orx:sse:v1:${url}`) : null;
  const lockAbort = canShare ? new AbortController() : null;

  const post = (msg: ChannelMessage) => {
    if (!channel || stopped) return;
    try {
      channel.postMessage(msg);
    } catch {
      // Channel already closed
    }
  };

  const openNative = () => {
    if (stopped || typeof EventSource === "undefined") return;
    source?.close();
    const es = new EventSource(url);
    source = es;

    es.onopen = () => {
      if (stopped || source !== es) return;
      leaderConnected = true;
      onOpen?.();
      post({ kind: "open" });
    };

    es.onerror = () => {
      if (stopped || source !== es) return;
      leaderConnected = false;
      onError?.();
      post({ kind: "error" });
      if (es.readyState === EventSource.CLOSED && reopenTimer === undefined) {
        reopenTimer = window.setTimeout(() => {
          reopenTimer = undefined;
          openNative();
        }, reopenAfterMs);
      }
    };

    for (const eventName of eventNames) {
      es.addEventListener(eventName, (ev) => {
        if (stopped || source !== es) return;
        const data = typeof (ev as MessageEvent).data === "string" ? (ev as MessageEvent).data : "";
        if (replaySet.has(eventName)) {
          replayCache.set(eventName, data);
        }
        onEvent(eventName, data);
        post({ kind: "event", type: eventName, data });
      });
    }
  };

  const close = () => {
    if (stopped) return;
    stopped = true;
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", close);
      if (reopenTimer !== undefined) {
        window.clearTimeout(reopenTimer);
        reopenTimer = undefined;
      }
    }
    if (source) {
      source.close();
      source = null;
    }
    leaderConnected = false;
    isLeader = false;
    try {
      lockAbort?.abort();
    } catch {
      // Ignore abort errors
    }
    if (releaseLock) {
      const fn = releaseLock;
      releaseLock = null;
      fn();
    }
    try {
      channel?.close();
    } catch {
      // Ignore close errors
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", close);
  }

  if (channel && lockAbort && navigator.locks) {
    channel.onmessage = (ev: MessageEvent<ChannelMessage>) => {
      if (stopped) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.kind === "status-req") {
        if (isLeader) {
          post({
            kind: "status",
            connected: leaderConnected,
            replay: Array.from(replayCache.entries()).map(([type, data]) => ({ type, data })),
          });
        }
        return;
      }
      if (isLeader) return;
      if (msg.kind === "event") {
        onEvent(msg.type, msg.data);
      } else if (msg.kind === "open") {
        onOpen?.();
      } else if (msg.kind === "error") {
        onError?.();
      } else if (msg.kind === "status") {
        if (msg.connected) onOpen?.();
        for (const item of msg.replay) {
          onEvent(item.type, item.data);
        }
      }
    };

    // Ask any existing leader for current connection state & cached replay events.
    post({ kind: "status-req" });

    void navigator.locks
      .request(
        `orx:sse:lock:v1:${url}`,
        { mode: "exclusive", signal: lockAbort.signal },
        () =>
          new Promise<void>((resolve) => {
            if (stopped) {
              resolve();
              return;
            }
            isLeader = true;
            releaseLock = resolve;
            openNative();
          }),
      )
      .catch(() => {
        // Expected AbortError when a follower tab closes before becoming leader.
      });
  } else {
    isLeader = true;
    openNative();
  }

  return { close };
}
