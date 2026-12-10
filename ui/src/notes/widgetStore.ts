import { useSyncExternalStore } from "react";
import { createSharedEventSource, type SharedEventSourceHandle } from "../sharedEventSource";
import {
  fetchRemoteKnowledgeNotes,
  NOTES_EXTERNAL_UPDATE_EVENT,
  saveKnowledgeNotes,
  saveNoteFolders,
  type NotesExternalUpdateDetail,
} from "./notesStore";
import { STARTER_COMPONENTS, type NoteComponentEntry } from "./widgetTypes";

interface RegistrySnapshot {
  components: NoteComponentEntry[];
  stateFile: string;
  componentsDir: string;
  mcpServerPath: string;
  sseConnected: boolean;
  loaded: boolean;
}

let snapshot: RegistrySnapshot = {
  components: [...STARTER_COMPONENTS],
  stateFile: "~/.local/share/openresearch/notion-notes-dev.json",
  componentsDir: "~/.local/share/openresearch/notes-components",
  mcpServerPath: "ui/src/notes/mcp-server.mjs",
  sseConnected: false,
  loaded: false,
};

const listeners = new Set<() => void>();
let activeEs: SharedEventSourceHandle | null = null;
let idleCloseTimer: ReturnType<typeof setTimeout> | null = null;
let initialFetchDone = false;

function emit() {
  for (const l of listeners) l();
}

export function getComponentsSnapshot(): RegistrySnapshot {
  return snapshot;
}

export async function refreshNoteComponents(): Promise<NoteComponentEntry[]> {
  try {
    const res = await fetch("/__notes/components", { cache: "no-store" });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = (await res.json()) as {
        stateFile?: string;
        componentsDir?: string;
        mcpServerPath?: string;
        components?: NoteComponentEntry[];
      };
      const diskList = Array.isArray(data.components) ? data.components : [...STARTER_COMPONENTS];
      const existingIds = new Set(diskList.map((c) => c.manifest.id));
      const missingStarters = STARTER_COMPONENTS.filter((s) => !existingIds.has(s.manifest.id));
      const merged = [...diskList, ...missingStarters];
      snapshot = {
        ...snapshot,
        components: merged,
        stateFile: data.stateFile || snapshot.stateFile,
        componentsDir: data.componentsDir || snapshot.componentsDir,
        mcpServerPath: data.mcpServerPath || snapshot.mcpServerPath,
        loaded: true,
      };
      emit();
      // Seed any newly introduced built-in starter components onto disk once in background
      for (const item of missingStarters) {
        void fetch(`/__notes/components/${encodeURIComponent(item.manifest.id)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(item),
        }).catch(() => {});
      }
      return snapshot.components;
    }
  } catch {
    // Offline fallback keeps starters
  }
  snapshot = { ...snapshot, loaded: true };
  emit();
  return snapshot.components;
}

export async function saveNoteComponent(entry: NoteComponentEntry): Promise<NoteComponentEntry> {
  const res = await fetch(`/__notes/components/${encodeURIComponent(entry.manifest.id)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(entry),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || `Failed to save component (${res.status})`);
  }
  const data = (await res.json()) as { component?: NoteComponentEntry };
  const saved = data.component ?? entry;
  await refreshNoteComponents();
  return saved;
}

export async function deleteNoteComponent(id: string): Promise<void> {
  const res = await fetch(`/__notes/components/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || `Failed to delete component (${res.status})`);
  }
  await refreshNoteComponents();
}

function ensureRegistryConnected() {
  if (typeof window === "undefined") return;
  if (idleCloseTimer !== null) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
  if (!initialFetchDone) {
    initialFetchDone = true;
    void refreshNoteComponents();
  }
  if (activeEs || typeof EventSource === "undefined") return;

  try {
    let lastNotesRefresh = 0;
    activeEs = createSharedEventSource({
      url: "/__notes/events",
      eventNames: ["ready", "components", "notes"],
      replayEvents: ["ready"],
      onOpen: () => {
        if (!snapshot.sseConnected) {
          snapshot = { ...snapshot, sseConnected: true };
          emit();
        }
      },
      onError: () => {
        if (snapshot.sseConnected) {
          snapshot = { ...snapshot, sseConnected: false };
          emit();
        }
      },
      onEvent: (type) => {
        if (type === "ready") {
          if (!snapshot.sseConnected) {
            snapshot = { ...snapshot, sseConnected: true };
            emit();
          }
        } else if (type === "components") {
          void refreshNoteComponents();
        } else if (type === "notes") {
          void (async () => {
            const remote = await fetchRemoteKnowledgeNotes();
            if (!remote || (remote.requestOrder ?? 0) < lastNotesRefresh) return;
            lastNotesRefresh = remote.requestOrder ?? lastNotesRefresh;
            const unclaimed = window.dispatchEvent(
              new CustomEvent<NotesExternalUpdateDetail>(NOTES_EXTERNAL_UPDATE_EVENT, {
                cancelable: true,
                detail: { ...remote, targetNoteId: "*" },
              }),
            );
            if (unclaimed) {
              saveKnowledgeNotes(remote.notes);
              saveNoteFolders(remote.folders);
            }
          })();
        }
      },
    });
  } catch {
    // Ignore EventSource errors in restricted contexts
  }
}

function scheduleIdleDisconnect() {
  if (listeners.size > 0 || idleCloseTimer !== null) return;
  idleCloseTimer = setTimeout(() => {
    idleCloseTimer = null;
    if (listeners.size === 0 && activeEs) {
      activeEs.close();
      activeEs = null;
      snapshot = { ...snapshot, sseConnected: false };
    }
  }, 3000);
}

export function useNoteComponents(): RegistrySnapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      ensureRegistryConnected();
      return () => {
        listeners.delete(cb);
        scheduleIdleDisconnect();
      };
    },
    getComponentsSnapshot,
    getComponentsSnapshot,
  );
}
