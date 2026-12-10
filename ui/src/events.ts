import type { WorkspaceClient } from "./queries/client";
import { useEffect, useRef } from "react";
import { createSharedEventSource } from "./sharedEventSource";

import type {
  ChatMessage,
  ChatSession,
  ContextUsage,
  Experiment,
  HarnessId,
  OverleafLiveStatus,
  Project,
  EngineHost,
  QueuedMessage,
  Run,
  UpdateStatus,
} from "./api";
import type { RunMonitorEvent } from "./runMonitor/types";

export interface RunLogEvent {
  generation?: string;
  runId: string;
  dataBase64: string;
  offset: number;
}

type LogListener = (ev: RunLogEvent) => void;

type HostListener = (host: EngineHost) => void;
// Chat events fan out the same way so ChatPanel shares the one EventSource.
export type ChatEvent =
  | { type: "runsChanged" }
  | { type: "session"; session: ChatSession }
  | { type: "sessionDeleted"; sessionId: string }
  | { type: "message"; sessionId: string; message: ChatMessage }
  | { type: "busy"; sessionId: string; busy: boolean }
  | { type: "background"; sessionId: string }
  | { type: "usage"; sessionId: string; usage: ContextUsage }
  | { type: "queued"; sessionId: string; items: QueuedMessage[] }
  /** A different fork of a turn is now the branch on screen. */
  | { type: "branch"; sessionId: string; activeLeafId: string | null }
  /** The EventSource re-connected after a drop. Chat events are edge-only (no
   * snapshot on connect), so frames emitted during the gap are lost for good —
   * subscribers must refetch whatever they render from chat events. */
  | { type: "reconnected" };

type ChatListener = (ev: ChatEvent) => void;

export interface HarnessAuthEvent {
  /** `*` after a reconnect: any harness may have changed while events were lost. */
  harness: HarnessId | "*";
  authState: string;
}

type HarnessAuthListener = (ev: HarnessAuthEvent) => void;

// `harness.catalog` fires when the background fill has replaced a snapshot
// answer's placeholder models with the real catalog — re-read, don't re-probe.
type HarnessCatalogListener = () => void;

// Data-dir move progress fans out the same way so the Storage settings card can
// subscribe without touching the shared useOrxEvents handler set.
export type DataDirMoveEvent =
  | { type: "progress"; phase: string; copiedBytes: number; totalBytes: number }
  | { type: "done"; path: string; oldPathLeft?: string }
  | { type: "error"; error: string };

type DataDirMoveListener = (ev: DataDirMoveEvent) => void;

// Overleaf live-sync events fan out the same way: the .tex tab that opened the
// channel is the one that reloads on a pull or shows the connection state.
export type OverleafEvent =
  | { type: "live"; key: string; status: OverleafLiveStatus }
  /** Overleaf edits reached these checkout-relative files. */
  | { type: "pulled"; key: string; paths: string[] };

type OverleafListener = (ev: OverleafEvent) => void;

// Update status fans out the same way: the restart banner and the Updates
// settings card both render it, and neither owns the other.
type UpdateStatusListener = (status: UpdateStatus) => void;
type ConnectionListener = () => void;

export interface OrxEventHandlers {
  onRun: (run: Run) => void;
  onRunLog?: (event: RunLogEvent) => void;
  onRunMonitor?: (event: RunMonitorEvent) => void;
  onExperiment?: (experiment: Experiment) => void;
  onProject?: (project: Project) => void;
  onReconnect?: () => void;
  /** The project's artifacts changed on disk — refetch the listing. */
  onArtifacts?: (projectId: string) => void;
  /** A re-read of the machine's plans finished. */
  onUsageChanged?: () => void;
}

type EntityObservers = Pick<OrxEventHandlers, "onRun" | "onRunLog" | "onReconnect">;

export function createEvents(client: WorkspaceClient) {
  const { url } = client;

  let pending: string | null = null;
  const listeners = new Set<() => void>();

  function requestHostConnect(host: string) {
    pending = host;
    listeners.forEach((fn) => fn());
  }

  const pendingHostConnect = () => pending;

  function takeHostConnect(): string | null {
    const host = pending;
    pending = null;
    return host;
  }

  function onHostConnectRequest(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  // Pending until taken, since a hidden machine's app subscribes only once it is shown again.
  let computeViewPending = false;
  const computeViewListeners = new Set<() => void>();

  function requestComputeView() {
    computeViewPending = true;
    computeViewListeners.forEach((fn) => fn());
  }

  function takeComputeView(): boolean {
    const pending = computeViewPending;
    computeViewPending = false;
    return pending;
  }

  function onComputeViewRequest(fn: () => void): () => void {
    computeViewListeners.add(fn);
    return () => {
      computeViewListeners.delete(fn);
    };
  }

  const hostListeners = new Set<HostListener>();

  function onEngineHost(fn: HostListener): () => void {
    hostListeners.add(fn);
    return () => { hostListeners.delete(fn); };
  }

  const logListeners = new Map<string, Set<LogListener>>();

  function onRunLog(runId: string, fn: LogListener): () => void {
    let set = logListeners.get(runId);
    if (!set) {
      set = new Set();
      logListeners.set(runId, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) logListeners.delete(runId);
    };
  }

  function emitRunLog(ev: RunLogEvent) {
    logListeners.get(ev.runId)?.forEach((fn) => fn(ev));
  }
  const chatListeners = new Set<ChatListener>();

  function onChatEvent(fn: ChatListener): () => void {
    chatListeners.add(fn);
    return () => {
      chatListeners.delete(fn);
    };
  }

  function emitChat(ev: ChatEvent) {
    chatListeners.forEach((fn) => fn(ev));
  }

  const projectActivityListeners = new Set<() => void>();

  function onProjectActivityEvent(fn: () => void): () => void {
    projectActivityListeners.add(fn);
    return () => {
      projectActivityListeners.delete(fn);
    };
  }

  function emitProjectActivityEvent() {
    projectActivityListeners.forEach((fn) => fn());
  }
  const harnessAuthListeners = new Set<HarnessAuthListener>();

  function onHarnessAuth(fn: HarnessAuthListener): () => void {
    harnessAuthListeners.add(fn);
    return () => {
      harnessAuthListeners.delete(fn);
    };
  }
  const harnessCatalogListeners = new Set<HarnessCatalogListener>();

  function onHarnessCatalog(fn: HarnessCatalogListener): () => void {
    harnessCatalogListeners.add(fn);
    return () => {
      harnessCatalogListeners.delete(fn);
    };
  }

  function emitHarnessCatalog() {
    harnessCatalogListeners.forEach((fn) => fn());
  }

  function emitHarnessAuth(ev: HarnessAuthEvent) {
    harnessAuthListeners.forEach((fn) => fn(ev));
  }
  const dataDirMoveListeners = new Set<DataDirMoveListener>();

  function onDataDirMove(fn: DataDirMoveListener): () => void {
    dataDirMoveListeners.add(fn);
    return () => {
      dataDirMoveListeners.delete(fn);
    };
  }

  function emitDataDirMove(ev: DataDirMoveEvent) {
    dataDirMoveListeners.forEach((fn) => fn(ev));
  }
  const overleafListeners = new Set<OverleafListener>();

  function onOverleafEvent(fn: OverleafListener): () => void {
    overleafListeners.add(fn);
    return () => {
      overleafListeners.delete(fn);
    };
  }

  function emitOverleaf(ev: OverleafEvent) {
    overleafListeners.forEach((fn) => fn(ev));
  }
  const updateStatusListeners = new Set<UpdateStatusListener>();

  function onUpdateStatus(fn: UpdateStatusListener): () => void {
    updateStatusListeners.add(fn);
    return () => {
      updateStatusListeners.delete(fn);
    };
  }

  function emitUpdateStatus(status: UpdateStatus) {
    updateStatusListeners.forEach((fn) => fn(status));
  }

  // Connection state for the whole dashboard: the one EventSource is also the only
  // evidence the local server is there. Starts true — it served this page moments ago.
  let connected = true;
  const connectionListeners = new Set<ConnectionListener>();

  function onConnectionChange(fn: ConnectionListener): () => void {
    connectionListeners.add(fn);
    return () => {
      connectionListeners.delete(fn);
    };
  }

  function isConnected(): boolean {
    return connected;
  }

  function setConnected(next: boolean) {
    if (next === connected) return;
    connected = next;
    connectionListeners.forEach((fn) => fn());
  }

  // Chrome and Safari re-try a dropped stream after ~3s, so an outage is only
  // distinguishable from a blip once a couple of those attempts have failed; the
  // manual reopen below keeps to that same cadence.
  const OFFLINE_AFTER_MS = 8_000;
  const REOPEN_AFTER_MS = 3_000;

  const ORX_SSE_EVENT_NAMES = [
    "resync.required",
    "run.updated",
    "run.monitor",
    "experiment.updated",
    "project.updated",
    "files.updated",
    "run.log",
    "host.updated",
    "chat.runs",
    "chat.session",
    "chat.session.deleted",
    "chat.message",
    "chat.busy",
    "chat.background",
    "chat.usage",
    "chat.queued",
    "chat.branch",
    "harness.auth",
    "harness.catalog",
    "usage.changed",
    "datadir.move.progress",
    "datadir.move.done",
    "datadir.move.error",
    "update.status",
    "overleaf.live",
    "overleaf.pulled",
  ] as const;

  function useOrxEventStream(handlers: OrxEventHandlers) {
    // Keep the latest handlers without re-opening the stream every render.
    const ref = useRef(handlers);
    ref.current = handlers;
    const hasOpened = useRef(false);
    useEffect(() => {
      let stopped = false;
      let offlineTimer: number | undefined;
      // The browser auto-reconnects a dropped EventSource and fires `open` again
      // on each re-open. Emit on any open that follows a drop — including a
      // FAILED first connect (page loaded while the backend was briefly down):
      // the initial session-list/transcript fetches likely failed too, so the
      // first successful open needs the same repair. A clean first open emits
      // nothing.
      let needsRepair = false;

      const parse = <T>(raw: string): T | null => {
        try {
          return JSON.parse(raw) as T;
        } catch {
          return null;
        }
      };

      const shared = createSharedEventSource({
        url: url("/api/events"),
        eventNames: ORX_SSE_EVENT_NAMES,
        replayEvents: ["update.status"],
        reopenAfterMs: REOPEN_AFTER_MS,
        onError: () => {
          if (stopped) return;
          needsRepair = true;
          offlineTimer ??= window.setTimeout(() => setConnected(false), OFFLINE_AFTER_MS);
        },
        onOpen: () => {
          if (stopped) return;
          window.clearTimeout(offlineTimer);
          offlineTimer = undefined;
          setConnected(true);
          if (needsRepair || hasOpened.current) {
            ref.current.onReconnect?.();
            emitChat({ type: "reconnected" });
            emitProjectActivityEvent();
            if (needsRepair) emitHarnessAuth({ harness: "*", authState: "unknown" });
          }
          hasOpened.current = true;
          // Every open after this one follows a drop by definition.
          needsRepair = true;
        },
        onEvent: (type, rawData) => {
          if (stopped) return;
          switch (type) {
            case "resync.required":
              ref.current.onReconnect?.();
              emitChat({ type: "reconnected" });
              emitProjectActivityEvent();
              break;
            case "run.updated": {
              const d = parse<{ run: Run }>(rawData);
              if (d?.run) {
                emitProjectActivityEvent();
                ref.current.onRun(d.run);
              }
              break;
            }
            case "run.monitor": {
              const d = parse<RunMonitorEvent>(rawData);
              if (d?.runId) ref.current.onRunMonitor?.(d);
              break;
            }
            case "experiment.updated": {
              const d = parse<{ experiment: Experiment }>(rawData);
              if (d?.experiment) {
                emitProjectActivityEvent();
                ref.current.onExperiment?.(d.experiment);
              }
              break;
            }
            case "project.updated": {
              const d = parse<{ project: Project }>(rawData);
              if (d?.project) {
                emitProjectActivityEvent();
                ref.current.onProject?.(d.project);
              }
              break;
            }
            case "files.updated": {
              const d = parse<{ projectId: string }>(rawData);
              if (d?.projectId) ref.current.onArtifacts?.(d.projectId);
              break;
            }
            case "run.log": {
              const d = parse<RunLogEvent>(rawData);
              if (d?.runId) {
                emitRunLog(d);
                emitEntity.onRunLog(d);
              }
              break;
            }
            case "host.updated": {
              const host = parse<EngineHost>(rawData);
              if (host?.alias) hostListeners.forEach((fn) => fn(host));
              break;
            }
            case "chat.runs":
              emitChat({ type: "runsChanged" });
              break;
            case "chat.session": {
              const d = parse<{ session: ChatSession }>(rawData);
              if (d?.session) {
                emitProjectActivityEvent();
                emitChat({ type: "session", session: d.session });
              }
              break;
            }
            case "chat.session.deleted": {
              const d = parse<{ sessionId: string }>(rawData);
              if (d?.sessionId) {
                emitProjectActivityEvent();
                emitChat({ type: "sessionDeleted", sessionId: d.sessionId });
              }
              break;
            }
            case "chat.message": {
              const d = parse<{ sessionId: string; message: ChatMessage }>(rawData);
              if (d?.message) {
                emitProjectActivityEvent();
                emitChat({ type: "message", sessionId: d.sessionId, message: d.message });
              }
              break;
            }
            case "chat.busy": {
              const d = parse<{ sessionId: string; busy: boolean }>(rawData);
              if (d?.sessionId) {
                emitProjectActivityEvent();
                emitChat({ type: "busy", sessionId: d.sessionId, busy: d.busy });
              }
              break;
            }
            case "chat.background": {
              const d = parse<{ sessionId: string }>(rawData);
              if (d?.sessionId) emitChat({ type: "background", sessionId: d.sessionId });
              break;
            }
            case "chat.usage": {
              const d = parse<{ sessionId: string; usage: ContextUsage }>(rawData);
              if (d?.sessionId && d.usage) emitChat({ type: "usage", sessionId: d.sessionId, usage: d.usage });
              break;
            }
            case "chat.queued": {
              const d = parse<{ sessionId: string; items: QueuedMessage[] }>(rawData);
              if (d?.sessionId) emitChat({ type: "queued", sessionId: d.sessionId, items: d.items ?? [] });
              break;
            }
            case "chat.branch": {
              const d = parse<{ sessionId: string; activeLeafId: string | null }>(rawData);
              if (d?.sessionId)
                emitChat({ type: "branch", sessionId: d.sessionId, activeLeafId: d.activeLeafId ?? null });
              break;
            }
            case "harness.auth": {
              const d = parse<HarnessAuthEvent>(rawData);
              if (d?.harness && d.authState) emitHarnessAuth(d);
              break;
            }
            case "harness.catalog":
              emitHarnessCatalog();
              break;
            case "usage.changed":
              ref.current.onUsageChanged?.();
              break;
            case "datadir.move.progress": {
              const d = parse<{ phase: string; copiedBytes: number; totalBytes: number }>(rawData);
              if (d) emitDataDirMove({ type: "progress", ...d });
              break;
            }
            case "datadir.move.done": {
              const d = parse<{ path: string; oldPathLeft?: string }>(rawData);
              if (d) emitDataDirMove({ type: "done", path: d.path, oldPathLeft: d.oldPathLeft });
              break;
            }
            case "datadir.move.error": {
              const d = parse<{ error: string }>(rawData);
              if (d) emitDataDirMove({ type: "error", error: d.error });
              break;
            }
            case "update.status": {
              const d = parse<UpdateStatus>(rawData);
              if (d) emitUpdateStatus(d);
              break;
            }
            case "overleaf.live": {
              const d = parse<{ key: string; status: OverleafLiveStatus }>(rawData);
              if (d?.key && d.status) emitOverleaf({ type: "live", key: d.key, status: d.status });
              break;
            }
            case "overleaf.pulled": {
              const d = parse<{ key: string; paths: string[] }>(rawData);
              if (d?.key && Array.isArray(d.paths)) emitOverleaf({ type: "pulled", key: d.key, paths: d.paths });
              break;
            }
          }
        },
      });
      return () => {
        stopped = true;
        window.clearTimeout(offlineTimer);
        shared.close();
      };
    }, []);
  }
  const entityListeners = new Set<EntityObservers>();
  function useOrxEvents(handlers: EntityObservers) {
    const ref = useRef(handlers);
    ref.current = handlers;
    useEffect(() => {
      const listener: EntityObservers = {
        onRun: (run) => ref.current.onRun(run),
        onRunLog: (event) => ref.current.onRunLog?.(event),
        onReconnect: () => ref.current.onReconnect?.(),
      };
      entityListeners.add(listener);
      return () => { entityListeners.delete(listener); };
    }, []);
  }
  const emitEntity = {
    onRun: (run: Run) => entityListeners.forEach((h) => h.onRun(run)),
    onRunLog: (event: RunLogEvent) => entityListeners.forEach((h) => h.onRunLog?.(event)),
    onReconnect: () => entityListeners.forEach((h) => h.onReconnect?.()),
  };

  return {
    requestHostConnect,
    pendingHostConnect,
    takeHostConnect,
    onHostConnectRequest,
    requestComputeView,
    takeComputeView,
    onComputeViewRequest,
    onEngineHost,
    onRunLog,
    onChatEvent,
    onProjectActivityEvent,
    onHarnessAuth,
    onHarnessCatalog,
    onDataDirMove,
    onOverleafEvent,
    onUpdateStatus,
    onConnectionChange,
    isConnected,
    useOrxEventStream,
    useOrxEvents,
    emitEntity,
  };
}
