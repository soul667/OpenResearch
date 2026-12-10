import { useEffect, useRef, useState } from "react";

type State = { phase: "preparing" | "indexing" | "ready"; key: string; indexed?: number; total?: number };
type Failed = { phase: "failed"; key: string; error: string };
type IndexReply = { indexed: number; total: number };
type QueryReply = { hits: string[] };

class SemanticError extends Error {}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((done, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      done();
    }, ms);
    function abort() {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function localRequest<T>(body: object, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch("/__notes/media-semantic", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
    });
    if (!response.headers.get("content-type")?.includes("application/json")) throw new SemanticError("unavailable");
    const reply = await response.json();
    if (response.ok) return reply as T;
    if (attempt >= 12 || reply.error !== "stale") {
      throw new SemanticError(reply.error || "unavailable");
    }
    await delay(400, signal);
  }
}

function errorCode(error: unknown) {
  return error instanceof SemanticError ? error.message : "unavailable";
}

export function useMediaSemanticSearch(noteId: string, revision: number, query: string) {
  const supported = typeof window !== "undefined" && window.location.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const [enabled, setEnabled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState<State | Failed | null>(null);
  const [result, setResult] = useState<{ key: string; hits: string[]; error?: string } | null>(null);
  const [clearState, setClearState] = useState<"idle" | "clearing" | "cleared" | "failed">("idle");
  const clearController = useRef<AbortController | null>(null);
  const rebuiltFor = useRef<string | null>(null);
  const on = enabled && supported;
  const key = `${noteId}:${revision}:${attempt}`;
  const search = query.trim();
  const resultKey = `${key}:${search}`;
  const indexState = index?.key === key ? index : null;
  const ready = on && indexState?.phase === "ready";

  useEffect(() => {
    if (!on) return;
    const controller = new AbortController();
    const { signal } = controller;
    setIndex({ phase: "preparing", key });
    void (async () => {
      try {
        // Edits in the gallery use the existing debounced note-save path.
        await delay(425, signal);
        for (;;) {
          const { indexed, total } = await localRequest<IndexReply>({ action: "index", noteId, revision }, signal);
          if (signal.aborted) return;
          const phase = indexed < total ? "indexing" : "ready";
          setIndex({ phase, key, indexed, total });
          if (phase === "ready") return;
        }
      } catch (error) {
        if (!signal.aborted) setIndex({ phase: "failed", key, error: errorCode(error) });
      }
    })();
    return () => controller.abort();
  }, [on, key, noteId, revision]);

  useEffect(() => {
    if (!ready || !search) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        await delay(240, signal);
        const { hits } = await localRequest<QueryReply>({ action: "search", noteId, revision, query: search }, signal);
        if (!signal.aborted) {
          rebuiltFor.current = null;
          setResult({ key: resultKey, hits });
        }
      } catch (error) {
        if (signal.aborted) return;
        const code = errorCode(error);
        const revisionKey = `${noteId}:${revision}:${search}`;
        if (code === "unindexed" && rebuiltFor.current !== revisionKey) {
          rebuiltFor.current = revisionKey;
          setAttempt((value) => value + 1);
          return;
        }
        setResult({ key: resultKey, hits: [], error: code });
      }
    })();
    return () => controller.abort();
  }, [ready, resultKey, noteId, revision, search]);

  useEffect(() => () => clearController.current?.abort(), []);

  function toggle() {
    setClearState("idle");
    rebuiltFor.current = null;
    if (!enabled) setAttempt((value) => value + 1);
    setEnabled(!enabled);
  }

  function clear() {
    setEnabled(false);
    setClearState("clearing");
    clearController.current?.abort();
    const controller = new AbortController();
    clearController.current = controller;
    void localRequest({ action: "clear", noteId }, controller.signal).then(
      () => { if (!controller.signal.aborted) setClearState("cleared"); },
      () => { if (!controller.signal.aborted) setClearState("failed"); },
    );
  }

  const queryResult = ready && result?.key === resultKey ? result : null;
  return {
    supported, enabled: on, toggle, clear, clearState,
    retry: () => {
      rebuiltFor.current = null;
      setAttempt((value) => value + 1);
    },
    hits: queryResult?.hits,
    phase: on ? indexState?.phase ?? "preparing" : "off",
    error: on ? queryResult?.error ?? (indexState?.phase === "failed" ? indexState.error : undefined) : undefined,
    indexed: indexState?.phase === "indexing" ? indexState.indexed : undefined,
    total: indexState?.phase === "indexing" ? indexState.total : undefined,
  } as const;
}
