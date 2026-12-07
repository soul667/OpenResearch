import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { createReactBlockSpec } from "@blocknote/react";
import { Popover } from "@base-ui/react/popover";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeftRight,
  Brain,
  CheckCircle2,
  ChevronRight,
  CornerDownLeft,
  ExternalLink,
  GitBranch,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageSquare,
  MessageSquareQuote,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import {
  fmtTokens,
  reasoningFor,
  reconcileServiceTier,
  type ChatMessage,
  type ChatPart,
  type ChatSession,
  type ContextUsage,
  type HarnessId,
} from "../api";
import type { OpenFile } from "../components/FileReference";
import { ChatImageScope, Md } from "../components/Md";
import { defaultSelection, ModelPicker, type ModelSelection } from "../components/ModelPicker";
import {
  fmtMoney,
  fmtPercent,
  leftTone,
  lowestWindow,
  PLAN_GRID,
  PlanRows,
  Ring,
  UsageGauge,
  usePlanAgent,
  useUpdateAgent,
  windowLabel,
} from "../components/Usage";
import { IconButton, showAlert, Tooltip } from "../components/ui";
import { m } from "../paraglide/messages.js";
import { mutCompactChatSession, mutPatchChatSession } from "../queries/chat";
import { activePath } from "../transcriptTree";
import { useWorkspace } from "../workspace";
import { WorkspaceDomContext } from "../WorkspaceDom";
import {
  buildSideChatTree,
  extractLatestAssistantMarkdown,
  extractMessageAnnotations,
  extractMessageText,
  extractOpenResearchChatRef,
  formatCompactChatTime,
} from "./chatEmbedHelpers";
const LazyNotesChatMindMap = lazy(() =>
  import("./NotesChatMindMap").then((mod) => ({ default: mod.NotesChatMindMap })),
);
import { NotesHostContext, type NotesHostContextValue } from "./NotesContext";
import { FolioCapsule, useCapsulePinActions } from "./FolioCapsule";
import { CapsuleIconButton, InlineRenameInput } from "./NotesUiPrimitives";
import { startSymmetricalResize } from "./resizeHelpers";
import {
  readEmbedTranscriptSelection,
  useEmbedAnnotationHighlights,
  type PendingEmbedAnnotation,
  type SelectionPopoverState,
} from "./chatSelection";

export { NotesHostContext, type NotesHostContextValue };

interface CommentDialogState {
  mode: "comment" | "branch";
  text: string;
  range: Range;
  x: number;
  top: number;
}

const LEGACY_HEIGHT_PX: Record<"compact" | "normal" | "tall", number> = {
  compact: 260,
  normal: 420,
  tall: 620,
};

const MIN_EMBED_HEIGHT = 200;
const MAX_EMBED_HEIGHT = 1100;
const MIN_EMBED_WIDTH = 300;

function shortHarnessLabel(harness?: string | null): string {
  if (!harness) return "";
  if (harness.startsWith("acp:")) return "ACP";
  if (harness === "claude-code") return "Claude";
  if (harness === "codex") return "Codex";
  if (harness === "antigravity") return "agy";
  if (harness === "cursor") return "Cursor";
  if (harness === "opencode") return "OpenCode";
  return harness;
}

interface AgyQuotaBucket {
  id: string;
  name: string;
  window: string;
  remainingPercent: number;
  resetTime: string | null;
  description?: string;
}

interface AgyQuotaGroup {
  name: string;
  description: string;
  buckets: AgyQuotaBucket[];
}

interface AgyQuotaPayload {
  ok: boolean;
  fetchedAt: number;
  groups: AgyQuotaGroup[];
  error?: string;
}

function formatAgyResetCountdown(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const totalMin = Math.floor(ms / 60_000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}天${hours > 0 ? `${hours}时` : ""}后重置`;
  if (hours > 0) return `${hours}时${mins > 0 ? `${mins}分` : ""}后重置`;
  return `${Math.max(1, mins)}分后重置`;
}

function formatAgyGroupLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("gemini")) return "Gemini 模型";
  if (lower.includes("claude") || lower.includes("gpt")) return "Claude / GPT 模型";
  return name;
}

function formatAgyBucketLabel(window: string, name: string): string {
  if (window === "5h") return "5 小时额度";
  if (window === "weekly") return "周额度";
  return name || window;
}

function matchAgyGroupForModel(groups: AgyQuotaGroup[], model?: string | null): AgyQuotaGroup | undefined {
  if (groups.length === 0) return undefined;
  const mLow = (model ?? "").toLowerCase();
  if (mLow) {
    const byDesc = groups.find((g) => g.description.toLowerCase().includes(mLow));
    if (byDesc) return byDesc;
    const wantsThirdParty = /claude|opus|sonnet|haiku|gpt|\bo1\b|\bo3\b|\bo4\b/.test(mLow);
    if (wantsThirdParty) {
      const third = groups.find((g) => /claude|gpt/i.test(g.name));
      if (third) return third;
    } else {
      const gem = groups.find((g) => /gemini/i.test(g.name));
      if (gem) return gem;
    }
  }
  return groups[0];
}

const EmbeddedQuotaBadge = memo(function EmbeddedQuotaBadge({
  harness,
  model,
  profile,
  sessionId,
  usage,
  busy,
  remote,
  onCompact,
}: {
  harness?: HarnessId;
  model?: string | null;
  profile?: string | null;
  sessionId: string;
  usage?: ContextUsage;
  busy: boolean;
  remote: boolean;
  onCompact?: () => void;
}) {
  const workspace = useWorkspace();
  const { portalContainer } = useContext(WorkspaceDomContext);
  const [open, setOpen] = useState(false);
  const [refreshingAgy, setRefreshingAgy] = useState(false);

  const isAntigravity = String(harness ?? "") === "antigravity";

  const usageQuery = useQuery({
    ...workspace.queries.getUsageQuery(sessionId || null),
    staleTime: 30_000,
  });
  const agyUsageQuery = useQuery<AgyQuotaPayload>({
    queryKey: ["notes-antigravity-usage"],
    enabled: isAntigravity,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const res = await fetch("/__notes/antigravity-usage", { cache: "no-store" });
      if (!res.ok) return { ok: false, fetchedAt: Date.now(), groups: [] };
      return (await res.json()) as AgyQuotaPayload;
    },
  });

  const { refetch } = usageQuery;
  const { refetch: refetchAgy } = agyUsageQuery;
  const queryClient = useQueryClient();
  const wasBusyRef = useRef(busy);
  useEffect(() => {
    if (wasBusyRef.current && !busy) {
      void refetch();
      if (isAntigravity) void refetchAgy();
    }
    wasBusyRef.current = busy;
  }, [busy, isAntigravity, refetch, refetchAgy]);

  const handleForceRefreshAgy = useCallback(async () => {
    setRefreshingAgy(true);
    try {
      const res = await fetch("/__notes/antigravity-usage?refresh=1", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as AgyQuotaPayload;
        queryClient.setQueryData(["notes-antigravity-usage"], data);
      }
    } catch {
      // ignore
    } finally {
      setRefreshingAgy(false);
    }
  }, [queryClient]);

  const planAgent = usePlanAgent();
  const updateAgent = useUpdateAgent(remote);

  const report = usageQuery.data;
  const matchedPlan = useMemo(() => {
    if (!harness || !report?.plans) return undefined;
    return (
      report.plans.find(
        (p) => String(p.harness) === String(harness) && (p.profile ?? null) === (profile ?? null),
      ) ?? report.plans.find((p) => String(p.harness) === String(harness))
    );
  }, [harness, profile, report?.plans]);

  const matchedAgent = useMemo(() => {
    if (!harness || !report?.agents) return undefined;
    return report.agents.find((a) => String(a.harness) === String(harness));
  }, [harness, report?.agents]);

  const agyGroups = agyUsageQuery.data?.ok ? agyUsageQuery.data.groups : [];
  const activeAgyGroup = useMemo(
    () => (isAntigravity ? matchAgyGroupForModel(agyGroups, model) : undefined),
    [agyGroups, isAntigravity, model],
  );
  const agyFiveHour = activeAgyGroup?.buckets.find((b) => b.window === "5h");
  const agyWeekly = activeAgyGroup?.buckets.find((b) => b.window === "weekly");
  const agyLow = useMemo(() => {
    if (!activeAgyGroup || activeAgyGroup.buckets.length === 0) return undefined;
    return activeAgyGroup.buckets.reduce((min, b) =>
      b.remainingPercent < min.remainingPercent ? b : min,
    );
  }, [activeAgyGroup]);

  const low = matchedPlan ? lowestWindow(matchedPlan) : undefined;
  const usedTokens = usage?.usedTokens ?? 0;
  const contextWindow = usedTokens > 0 && usage?.contextWindow ? usage.contextWindow : null;
  const contextPct = contextWindow ? Math.min(100, (usedTokens / contextWindow) * 100) : null;
  const agentTotalMicros = matchedAgent
    ? matchedAgent.dayMicros.reduce((sum, v) => sum + v, 0)
    : 0;

  if (!harness && usedTokens <= 0) return null;

  const badgeLabel = shortHarnessLabel(harness);
  const effectiveQuotaPct = low ? low.remainingPercent : agyLow?.remainingPercent ?? null;

  const quotaText = low
    ? `${badgeLabel} ${fmtPercent(low.remainingPercent)}`
    : isAntigravity && activeAgyGroup
      ? agyFiveHour && agyWeekly
        ? `${badgeLabel} ${fmtPercent(agyFiveHour.remainingPercent)}·周${fmtPercent(agyWeekly.remainingPercent)}`
        : agyLow
          ? `${badgeLabel} ${fmtPercent(agyLow.remainingPercent)}`
          : `${badgeLabel} 额度`
      : isAntigravity && agyUsageQuery.isLoading
        ? `${badgeLabel} …`
        : agentTotalMicros > 0 && matchedAgent
          ? `${badgeLabel} ${fmtMoney(agentTotalMicros, matchedAgent.currency)}`
          : matchedAgent && matchedAgent.unpriced > 0
            ? `${badgeLabel} ${matchedAgent.unpriced}次`
            : "";

  const contextText =
    usedTokens > 0
      ? contextWindow
        ? `${fmtTokens(usedTokens)}/${fmtTokens(contextWindow)}`
        : fmtTokens(usedTokens)
      : "";

  const inlineText = [quotaText || (!contextText ? `${badgeLabel} 额度` : ""), contextText]
    .filter(Boolean)
    .join(" · ");

  const toneClass =
    effectiveQuotaPct != null ? leftTone(effectiveQuotaPct).text : "text-subtext";
  const ringPct = effectiveQuotaPct != null ? effectiveQuotaPct : contextPct;
  const ringStroke =
    effectiveQuotaPct != null
      ? leftTone(effectiveQuotaPct).stroke
      : contextPct != null && contextPct >= 80
        ? "var(--accent-amber)"
        : "var(--subtext)";

  const triggerTooltip = low
    ? `${badgeLabel} · ${windowLabel(low)}剩余 ${fmtPercent(low.remainingPercent)}（点击查看详情）`
    : isAntigravity && activeAgyGroup && agyLow
      ? `${badgeLabel} · ${formatAgyGroupLabel(activeAgyGroup.name)} · 5h ${agyFiveHour ? fmtPercent(agyFiveHour.remainingPercent) : "-"} / 周 ${agyWeekly ? fmtPercent(agyWeekly.remainingPercent) : "-"}（点击查看详情）`
      : `${badgeLabel} 用量与额度详情`;

  return (
    <DirectionProvider
      direction={
        typeof document !== "undefined" && document.documentElement.dir === "rtl" ? "rtl" : "ltr"
      }
    >
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            void usageQuery.refetch();
            if (isAntigravity) void refetchAgy();
          }
        }}
      >
        <Popover.Trigger
          type="button"
          data-embed-quota-trigger
          title={triggerTooltip}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border-variant/75 bg-background/80 px-1.5 text-[11px] tabular-nums transition-colors hover:border-border hover:bg-surface"
        >
          {ringPct != null ? (
            <Ring size={13} r={5} width={1.8} percent={ringPct} stroke={ringStroke} />
          ) : (
            <UsageGauge />
          )}
          <span className={toneClass}>{inlineText}</span>
        </Popover.Trigger>
        <Popover.Portal container={portalContainer}>
          <Popover.Positioner
            side="top"
            align="end"
            sideOffset={8}
            collisionPadding={8}
            className="z-50"
          >
            <Popover.Popup
              aria-label="当前模型额度与用量"
              className="w-76 max-w-[calc(100vw-1rem)] max-h-(--available-height) overflow-y-auto rounded-lg border border-border bg-background px-3 py-2.5 text-xs text-text shadow-menu outline-none"
            >
              {usedTokens > 0 && (
                <div className="mb-2.5 border-b border-border-variant pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-text">会话上下文</span>
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums text-[11px] text-subtext">
                        {contextWindow
                          ? `${fmtTokens(usedTokens)} / ${fmtTokens(contextWindow)}`
                          : fmtTokens(usedTokens)}
                      </span>
                      {onCompact && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            onCompact();
                          }}
                          className="inline-flex h-5 cursor-pointer items-center rounded border border-border bg-surface px-1.5 text-[10.5px] font-medium text-text transition-colors hover:bg-panel"
                        >
                          {m.usage_compact()}
                        </button>
                      )}
                    </div>
                  </div>
                  {contextPct != null && (
                    <div className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-border">
                      <span
                        className="absolute inset-y-0 start-0 rounded-full bg-subtext"
                        style={{ width: `${Math.max(contextPct, 2)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {matchedPlan ? (
                <section className={PLAN_GRID}>
                  <PlanRows
                    plan={matchedPlan}
                    agent={planAgent(matchedPlan)}
                    first
                    onUpdate={updateAgent(matchedPlan)}
                  />
                </section>
              ) : isAntigravity ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-text">Antigravity 额度</span>
                    <button
                      type="button"
                      disabled={refreshingAgy || agyUsageQuery.isFetching}
                      onClick={() => void handleForceRefreshAgy()}
                      title="刷新 Antigravity 实时额度"
                      className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 text-[10.5px] text-subtext transition-colors hover:bg-surface hover:text-text disabled:opacity-45"
                    >
                      <RefreshCw
                        size={10.5}
                        className={refreshingAgy || agyUsageQuery.isFetching ? "animate-spin" : ""}
                      />
                      <span>刷新</span>
                    </button>
                  </div>

                  {agyGroups.length > 0 ? (
                    <div className="flex flex-col gap-2.5">
                      {agyGroups.map((group) => {
                        const isCurrentGroup = activeAgyGroup?.name === group.name;
                        return (
                          <div key={group.name} className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-subtext">
                                {formatAgyGroupLabel(group.name)}
                              </span>
                              {isCurrentGroup && (
                                <span className="rounded bg-surface px-1.5 py-0.5 text-[9.5px] font-medium text-text">
                                  当前模型
                                </span>
                              )}
                            </div>
                            <div className="flex flex-col gap-1.5">
                              {group.buckets.map((bucket) => {
                                const tone = leftTone(bucket.remainingPercent);
                                const countdown = formatAgyResetCountdown(bucket.resetTime);
                                return (
                                  <div key={bucket.id || bucket.window} className="flex flex-col gap-1">
                                    <div className="flex items-baseline justify-between gap-2 text-[11px]">
                                      <span className="text-text">
                                        {formatAgyBucketLabel(bucket.window, bucket.name)}
                                      </span>
                                      <span className="flex items-baseline gap-1.5 tabular-nums">
                                        {countdown && (
                                          <span className="text-[10px] text-muted">{countdown}</span>
                                        )}
                                        <span className={`font-medium ${tone.text}`}>
                                          {fmtPercent(bucket.remainingPercent)}
                                        </span>
                                      </span>
                                    </div>
                                    <div className="relative h-1.5 overflow-hidden rounded-full bg-border">
                                      <span
                                        className={`absolute inset-y-0 start-0 rounded-full ${tone.fill}`}
                                        style={{
                                          width: `${Math.max(2, Math.min(100, bucket.remainingPercent))}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : agyUsageQuery.isLoading ? (
                    <div className="flex items-center gap-1.5 py-1 text-[11px] text-subtext">
                      <Loader2 size={11} className="animate-spin" />
                      <span>正在读取 Antigravity 实时额度…</span>
                    </div>
                  ) : (
                    <div className="text-[11px] text-muted">
                      {agyUsageQuery.data?.error || "暂未读取到 Antigravity 额度，点击右上角刷新重试。"}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-text">{badgeLabel} 用量</span>
                  <span className="tabular-nums text-[11px] text-subtext">
                    {matchedAgent
                      ? agentTotalMicros > 0
                        ? fmtMoney(agentTotalMicros, matchedAgent.currency)
                        : `近 7 日 ${matchedAgent.unpriced} 次调用`
                      : "暂无订阅额度数据"}
                  </span>
                </div>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </DirectionProvider>
  );
});

const ReasoningPill = memo(function ReasoningPill({ parts }: { parts: readonly ChatPart[] }) {
  const [open, setOpen] = useState(false);
  const combined = parts
    .map((p) => p.text?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  if (!combined) return null;
  const preview =
    combined.length > 6000
      ? `${combined.slice(0, 6000)}\n\n…（共 ${combined.length} 字，可在主栏查看全文）`
      : combined;
  return (
    <div className="mb-1.5 min-w-0 max-w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded py-0.5 text-[11.5px] text-muted transition-colors hover:text-subtext"
      >
        <ChevronRight size={11} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <Brain size={11} className="shrink-0 opacity-75" />
        <span className="truncate">思考 · {combined.length} 字</span>
      </button>
      {open && (
        <div className="mt-1 max-h-44 overflow-y-auto border-s border-border-variant ps-2.5 py-1 font-mono text-[11px] leading-relaxed whitespace-pre-wrap wrap-anywhere text-subtext">
          {preview}
        </div>
      )}
    </div>
  );
});

const ToolsPill = memo(function ToolsPill({ parts }: { parts: readonly ChatPart[] }) {
  const [open, setOpen] = useState(false);
  const [showAllTools, setShowAllTools] = useState(false);
  if (parts.length === 0) return null;
  const names = Array.from(new Set(parts.map((p) => p.tool || "tool")));
  const running = parts.some((p) => p.state?.status === "running");
  const hasErr = parts.some((p) => p.state?.status === "error" || Boolean(p.state?.error));
  const displayed = showAllTools || parts.length <= 25 ? parts : parts.slice(0, 25);

  return (
    <div className="mb-1.5 min-w-0 max-w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded py-0.5 text-[11.5px] text-muted transition-colors hover:text-subtext"
      >
        <ChevronRight size={11} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        {running ? (
          <Loader2 size={11} className="shrink-0 animate-spin text-accent-green" />
        ) : hasErr ? (
          <XCircle size={11} className="shrink-0 text-accent-amber" />
        ) : (
          <Wrench size={11} className="shrink-0 opacity-75" />
        )}
        <span className="truncate">
          {parts.length} 次工具 · {names.slice(0, 3).join(" · ")}
          {names.length > 3 ? ` 等` : ""}
        </span>
      </button>
      {open && (
        <div className="mt-1 flex max-h-52 flex-col gap-1 overflow-y-auto border-s border-border-variant ps-2.5 py-1 text-[11px] [scrollbar-width:thin]">
          {displayed.map((p) => {
            const st = p.state?.status;
            return (
              <div key={p.id} className="flex min-w-0 items-start gap-1.5 text-subtext">
                {st === "running" ? (
                  <Loader2 size={11} className="mt-0.5 shrink-0 animate-spin text-emerald-500" />
                ) : st === "error" || p.state?.error ? (
                  <XCircle size={11} className="mt-0.5 shrink-0 text-red-500" />
                ) : (
                  <CheckCircle2 size={11} className="mt-0.5 shrink-0 text-muted" />
                )}
                <span className="shrink-0 font-mono font-medium text-text">{p.tool || "tool"}</span>
                {(p.state?.title || p.state?.error) && (
                  <span className="min-w-0 flex-1 truncate text-muted">
                    {p.state?.error || p.state?.title}
                  </span>
                )}
              </div>
            );
          })}
          {!showAllTools && parts.length > 25 && (
            <button
              type="button"
              onClick={() => setShowAllTools(true)}
              className="mt-1 cursor-pointer self-start rounded px-1.5 py-0.5 text-[10px] text-subtext hover:bg-surface hover:text-text"
            >
              展开其余 {parts.length - 25} 项工具调用
            </button>
          )}
        </div>
      )}
    </div>
  );
});

const SentAnnotationsPill = memo(function SentAnnotationsPill({
  annotations,
}: {
  annotations: readonly { id: string; text: string }[];
}) {
  const [open, setOpen] = useState(false);
  if (annotations.length === 0) return null;
  return (
    <div className="mb-1 flex max-w-full flex-col items-end">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/80 px-2 py-0.5 text-[11px] text-subtext transition-colors hover:border-border hover:text-text"
      >
        <MessageSquareQuote size={11} className="shrink-0 text-amber-500" />
        <span className="truncate">
          {annotations.length === 1
            ? `划线引用：${annotations[0].text.replace(/\s+/g, " ").slice(0, 32)}${annotations[0].text.length > 32 ? "…" : ""}`
            : `引用了 ${annotations.length} 处划线文本`}
        </span>
        <ChevronRight size={10} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 flex max-w-full flex-col gap-1.5 rounded-md border border-border bg-background p-2 text-start text-xs shadow-xs">
          {annotations.map((ann, idx) => (
            <div
              key={ann.id}
              className="min-w-0 border-s-2 border-amber-500/60 ps-2 text-[12px] text-subtext"
            >
              <div className="mb-0.5 text-[10px] text-muted">划线 #{idx + 1}</div>
              <div className="orx-chat-embed-md min-w-0 max-w-full overflow-x-hidden">
                <Md text={ann.text} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

/** Codex-style inline floating comment dialog anchored directly next to highlighted text. */
const CodexCommentDialog = memo(function CodexCommentDialog({
  dialog,
  canBranch,
  onClose,
  onSendComment,
  onStageBatch,
  onBranchFromComment,
}: {
  dialog: CommentDialogState;
  canBranch: boolean;
  onClose: () => void;
  onSendComment: (commentText: string) => Promise<void>;
  onStageBatch: (commentText: string) => void;
  onBranchFromComment: (commentText: string) => Promise<void>;
}) {
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState<"comment" | "branch" | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [dialog]);

  const dialogWidth = 312;
  const clampedLeft =
    typeof window !== "undefined"
      ? Math.min(window.innerWidth - dialogWidth - 12, Math.max(12, dialog.x - dialogWidth / 2))
      : 12;
  const clampedTop =
    typeof window !== "undefined"
      ? Math.min(window.innerHeight - 235, Math.max(12, dialog.top))
      : dialog.top;

  const submitComment = async () => {
    if (submitting) return;
    setSubmitting("comment");
    try {
      await onSendComment(comment.trim());
    } finally {
      setSubmitting(null);
    }
  };

  const submitBranch = async () => {
    if (submitting) return;
    setSubmitting("branch");
    try {
      await onBranchFromComment(comment.trim());
    } finally {
      setSubmitting(null);
    }
  };

  const isBranchDefault = dialog.mode === "branch" && canBranch;

  return (
    <div
      role="dialog"
      aria-label={isBranchDefault ? "创建侧边分支对话" : "划线评论"}
      className="orx-codex-comment-dialog fixed z-50 w-[312px] overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
      style={{ left: `${clampedLeft}px`, top: `${clampedTop}px` }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border-variant/70 bg-surface/55 px-3 py-1.5">
        <span className="flex items-center gap-1.5 text-xs font-medium text-text">
          {isBranchDefault ? (
            <>
              <GitBranch size={12} className="text-sky-500" />
              <span>从划选内容开侧边分支</span>
            </>
          ) : (
            <>
              <MessageSquareQuote size={12} className="text-amber-500" />
              <span>划线评论</span>
            </>
          )}
        </span>
        <button
          type="button"
          aria-label="关闭评论框"
          onClick={onClose}
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-text"
        >
          <X size={12} />
        </button>
      </div>

      {/* Quoted highlighted excerpt */}
      <div className="border-b border-border-variant/50 bg-surface/25 px-3 py-2">
        <div className="line-clamp-2 border-s-2 border-amber-500/75 ps-2 text-[11px] leading-relaxed text-subtext">
          {dialog.text.replace(/\s+/g, " ")}
        </div>
      </div>

      {/* Comment input */}
      <div className="p-2.5">
        <textarea
          ref={textareaRef}
          rows={2}
          spellCheck={false}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (isBranchDefault) void submitBranch();
              else void submitComment();
            }
          }}
          placeholder={
            isBranchDefault
              ? "输入要在右侧分支中追问的问题… (Enter 创建并发送)"
              : "输入针对这段话的评论或追问… (Enter 直接发送)"
          }
          className="w-full resize-none rounded-lg border border-border-variant bg-surface/40 px-2.5 py-1.5 text-xs leading-relaxed text-text placeholder:text-muted outline-none focus:border-border"
        />

        <div className="mt-2 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            {!isBranchDefault && (
              <button
                type="button"
                onClick={() => onStageBatch(comment.trim())}
                title="暂存此划线到下方，可继续划选多处一起发"
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/70 px-2 text-[11px] text-subtext transition-colors hover:border-border hover:text-text"
              >
                <Plus size={11} />
                <span>暂存多条</span>
              </button>
            )}
            {canBranch && !isBranchDefault && (
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void submitBranch()}
                title="不污染当前对话，在右侧像思维导图一样分叉一个侧边对话"
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/70 px-2 text-[11px] text-subtext transition-colors hover:border-border hover:text-text disabled:opacity-50"
              >
                {submitting === "branch" ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <GitBranch size={11} className="text-sky-500" />
                )}
                <span>分支追问</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => (isBranchDefault ? void submitBranch() : void submitComment())}
            className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md bg-text px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 size={11} className="animate-spin" />
            ) : isBranchDefault ? (
              <GitBranch size={11} />
            ) : (
              <CornerDownLeft size={11} />
            )}
            <span>{isBranchDefault ? "创建分支" : "发送评论"}</span>
          </button>
        </div>
      </div>
    </div>
  );
});

export interface EnsuredChatSession {
  sessionId: string;
  projectId?: string;
  contextPreamble?: string;
}

const EmbeddedFollowUpComposer = memo(function EmbeddedFollowUpComposer({
  sessionId,
  session,
  onEnsureSession,
  isBusy,
  inputRef,
  annotations,
  quotedExcerpt,
  onClearQuotedExcerpt,
  composerPlaceholder,
  onRemoveAnnotation,
  onClearAnnotations,
  onSent,
  onInterrupt,
}: {
  sessionId: string;
  session?: ChatSession | null;
  onEnsureSession?: () => Promise<EnsuredChatSession>;
  isBusy: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  annotations: readonly PendingEmbedAnnotation[];
  quotedExcerpt?: string | null;
  onClearQuotedExcerpt?: () => void;
  composerPlaceholder?: string;
  onRemoveAnnotation: (id: string) => void;
  onClearAnnotations: () => void;
  onSent: () => void;
  onInterrupt: () => void;
}) {
  const workspace = useWorkspace();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [switchingAgent, setSwitchingAgent] = useState(false);
  const [annotationsExpanded, setAnnotationsExpanded] = useState(true);
  const [modelOverride, setModelOverride] = useState<Partial<ModelSelection>>({});

  useEffect(() => {
    setModelOverride({});
  }, [sessionId]);

  const { data: harnesses = [] } = useQuery(workspace.queries.getHarnessesQuery());

  const baseSelection = useMemo<ModelSelection | null>(() => {
    if (session) {
      const h = harnesses.find(
        (cand) =>
          cand.id === session.harness &&
          (cand.profile?.id ?? null) === (session.profile ?? null),
      );
      const model = session.model ?? h?.defaultModel ?? "";
      if (model) {
        return {
          harness: session.harness,
          profile: session.profile ?? null,
          model,
          serviceTier: session.serviceTier ?? (h ? reconcileServiceTier(h, model, null) : null),
          permissionMode: session.permissionMode ?? h?.options?.defaultPermissionMode ?? null,
          reasoningLevel: session.reasoningLevel ?? (h ? reasoningFor(h, model).defaultId : null),
        };
      }
    }
    return defaultSelection(harnesses);
  }, [harnesses, session]);

  const effectiveSelection = useMemo<ModelSelection | null>(
    () => (baseSelection ? { ...baseSelection, ...modelOverride } : null),
    [baseSelection, modelOverride],
  );

  const activeHarness = useMemo(
    () =>
      effectiveSelection
        ? harnesses.find(
            (cand) =>
              cand.id === effectiveSelection.harness &&
              (cand.profile?.id ?? null) === (effectiveSelection.profile ?? null),
          )
        : undefined,
    [effectiveSelection, harnesses],
  );

  const reasoning = useMemo(
    () => reasoningFor(activeHarness, effectiveSelection?.model),
    [activeHarness, effectiveSelection?.model],
  );

  const handleSelectModel = useCallback(
    (next: ModelSelection) => {
      const otherAgent = Boolean(
        session &&
          (next.harness !== session.harness ||
            (next.profile ?? null) !== (session.profile ?? null)),
      );
      setModelOverride(next);
      if (otherAgent && session) {
        setSwitchingAgent(true);
        void mutPatchChatSession
          .runAsHeadlessPromise(workspace, session, { agent: next }, {})
          .then(() => {
            setModelOverride({});
          })
          .catch((err) => {
            setModelOverride({});
            showAlert(
              err instanceof Error ? err.message : m.chat_switch_agent_failed(),
              "error",
            );
          })
          .finally(() => {
            setSwitchingAgent(false);
          });
      }
    },
    [session, workspace],
  );

  const handleSelectReasoning = useCallback((id: string) => {
    setModelOverride((prev) => ({ ...prev, reasoningLevel: id }));
  }, []);

  const handleCompactSession = useCallback(async () => {
    if (!activeHarness?.supportsCompaction || !sessionId) return;
    if (isBusy) {
      showAlert(m.chat_compact_busy(), "info");
      return;
    }
    try {
      await mutCompactChatSession.runAsHeadlessPromise(workspace, sessionId, {});
      void workspace.queries.refreshChatMessages(sessionId).catch(() => {});
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    }
  }, [activeHarness?.supportsCompaction, isBusy, sessionId, workspace]);

  const hasAttachment = annotations.length > 0 || Boolean(quotedExcerpt?.trim());
  const canSend = Boolean(
    (draft.trim() || hasAttachment) && (sessionId || onEnsureSession) && !sending && !switchingAgent,
  );

  const syncTextareaHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 26), 112)}px`;
  }, [inputRef]);

  useEffect(() => {
    if (!draft) {
      const el = inputRef.current;
      if (el) el.style.height = "26px";
    }
  }, [draft, inputRef]);

  const handleSend = useCallback(async () => {
    const rawText = draft.trim();
    if ((!rawText && !hasAttachment) || (!sessionId && !onEnsureSession) || sending || switchingAgent) {
      return;
    }
    setSending(true);
    try {
      let targetSid = sessionId;
      let contextPreamble: string | undefined;
      if (!targetSid && onEnsureSession) {
        const ensured = await onEnsureSession();
        targetSid = ensured.sessionId;
        contextPreamble = ensured.contextPreamble;
      }
      if (!targetSid) return;

      const wireList: Array<{ text: string }> = [];
      if (contextPreamble?.trim()) wireList.push({ text: contextPreamble.trim() });
      if (quotedExcerpt?.trim()) wireList.push({ text: quotedExcerpt.trim() });
      for (const a of annotations) wireList.push({ text: a.text });
      const wireAnnotations = wireList.length > 0 ? wireList : undefined;
      const messageText = rawText || m.chat_asked_about_selection();
      const turnOpts = effectiveSelection
        ? {
            model: effectiveSelection.model,
            serviceTier: effectiveSelection.serviceTier,
            permissionMode: effectiveSelection.permissionMode,
            reasoningLevel: effectiveSelection.reasoningLevel,
          }
        : {};

      await workspace.api.sendChatMessage(
        targetSid,
        messageText,
        turnOpts,
        undefined,
        wireAnnotations,
      );
      setDraft("");
      onClearAnnotations();
      onClearQuotedExcerpt?.();
      onSent();
      void workspace.queries.refreshChatMessages(targetSid).catch(() => {});
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  }, [
    annotations,
    draft,
    effectiveSelection,
    hasAttachment,
    onClearAnnotations,
    onClearQuotedExcerpt,
    onEnsureSession,
    onSent,
    quotedExcerpt,
    sending,
    sessionId,
    switchingAgent,
    workspace.api,
    workspace.queries,
  ]);

  return (
    <div
      className="orx-academic-composer group/composer mt-1.5 flex min-w-0 shrink-0 flex-col rounded-xl border border-border-variant/90 bg-surface/30 px-3 pt-2.5 pb-2 shadow-2xs transition-colors focus-within:border-border focus-within:bg-background"
      onKeyDown={(e) => e.stopPropagation()}
    >
      {quotedExcerpt && (
        <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border-s-2 border-amber-500/75 bg-surface/70 px-2.5 py-1.5 text-[11.5px] text-subtext">
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 text-[10px] font-medium text-muted">引用原文片段</div>
            <div className="line-clamp-2 leading-relaxed text-text/90">
              {quotedExcerpt.replace(/\s+/g, " ")}
            </div>
          </div>
          {onClearQuotedExcerpt && (
            <button
              type="button"
              aria-label="移除引用片段"
              onClick={onClearQuotedExcerpt}
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-text"
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}

      {/* Pending Highlighted Selection Annotations Tray (batch mode) */}
      {annotations.length > 0 && (
        <div className="orx-chat-embed-annotations mb-2 rounded-lg bg-surface/65 px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => setAnnotationsExpanded((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 font-medium text-text hover:opacity-85"
            >
              <MessageSquareQuote size={12} className="text-subtext" />
              <span>已暂存划线 {annotations.length} 处</span>
              <ChevronRight
                size={11}
                className={`text-muted transition-transform ${annotationsExpanded ? "rotate-90" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClearAnnotations}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-muted hover:bg-panel hover:text-text"
            >
              清空
            </button>
          </div>
          {annotationsExpanded && (
            <div className="mt-1 flex max-h-24 flex-col gap-1 overflow-y-auto [scrollbar-width:thin]">
              {annotations.map((ann, idx) => (
                <div
                  key={ann.id}
                  className="flex min-w-0 items-start gap-1.5 border-s-2 border-border-strong ps-2 py-0.5 text-[11px]"
                >
                  <span className="shrink-0 font-mono text-[10px] text-muted">
                    #{idx + 1}
                  </span>
                  <span className="min-w-0 flex-1 line-clamp-2 wrap-anywhere text-subtext">
                    {ann.text.replace(/\s+/g, " ")}
                  </span>
                  <button
                    type="button"
                    aria-label={`移除划线引用 ${idx + 1}`}
                    onClick={() => onRemoveAnnotation(ann.id)}
                    className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:text-text"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <textarea
        ref={inputRef}
        rows={1}
        spellCheck={false}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          syncTextareaHeight();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void handleSend();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        placeholder={
          annotations.length > 0
            ? "补充针对划线的评论或追问…"
            : quotedExcerpt
              ? "围绕引用的段落继续向 OpenResearch 追问…"
              : composerPlaceholder || "继续追问，或在上方划选文字评论与分叉…"
        }
        className="orx-ghost-input max-h-28 min-h-[26px] w-full resize-none text-[13px] leading-relaxed text-text placeholder:text-muted/70"
      />

      <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2 border-t border-border-variant/50 pt-1.5">
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {effectiveSelection && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="flex shrink-0 items-center [&_button.composer-pill]:h-6 [&_button.composer-pill]:px-1.5 [&_button.composer-pill]:text-[11px]"
            >
              <ModelPicker
                value={effectiveSelection}
                onSelect={handleSelectModel}
                onOpenSettings={() => showAlert("请在左侧「Agents」设置中管理模型与账号", "info")}
                reasoningChoices={reasoning.choices}
                defaultReasoningId={reasoning.defaultId}
                onSelectReasoning={handleSelectReasoning}
                disabled={switchingAgent}
              />
            </div>
          )}

          <EmbeddedQuotaBadge
            harness={effectiveSelection?.harness ?? session?.harness}
            model={effectiveSelection?.model ?? session?.model}
            profile={effectiveSelection?.profile ?? session?.profile}
            sessionId={sessionId}
            usage={session?.contextUsage}
            busy={isBusy}
            remote={workspace.identity !== "local"}
            onCompact={
              activeHarness?.supportsCompaction && sessionId
                ? () => void handleCompactSession()
                : undefined
            }
          />

          {isBusy ? (
            <IconButton
              className="send-btn h-7 w-7"
              variant="filled"
              onClick={onInterrupt}
              aria-label="停止当前生成"
            >
              <X size={15} />
            </IconButton>
          ) : (
            <IconButton
              className="send-btn h-7 w-7"
              variant="primary"
              disabled={!canSend}
              onClick={() => void handleSend()}
              aria-label="发送给 OpenResearch (Enter)"
            >
              {sending ? <Loader2 size={14} className="animate-spin" /> : <CornerDownLeft size={15} />}
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
});

const EmbeddedMessageRow = memo(function EmbeddedMessageRow({
  message,
  projectId,
  sessionId,
  streaming,
  editable,
  onExtract,
  onOpenFile,
}: {
  message: ChatMessage;
  projectId: string;
  sessionId: string;
  streaming: boolean;
  editable: boolean;
  onExtract: (markdown: string) => void;
  onOpenFile?: OpenFile;
}) {
  const textParts = useMemo(
    () => message.parts.filter((p) => p.type === "text" && p.text?.trim()),
    [message.parts],
  );
  const reasoningParts = useMemo(
    () => message.parts.filter((p) => p.type === "reasoning" && p.text?.trim()),
    [message.parts],
  );
  const toolParts = useMemo(
    () => message.parts.filter((p) => p.type === "tool" && p.tool !== "interrupted"),
    [message.parts],
  );
  const imageCount = useMemo(
    () => message.parts.filter((p) => p.type === "image").length,
    [message.parts],
  );
  const pendingPrompt = useMemo(
    () => message.parts.find((p) => p.type === "prompt" && p.prompt && !p.prompt.resolved),
    [message.parts],
  );
  const combinedText = useMemo(() => extractMessageText(message.parts), [message.parts]);
  const sentAnnotations = useMemo(
    () => (message.role === "user" ? extractMessageAnnotations(message.parts) : []),
    [message.parts, message.role],
  );

  if (message.role === "user") {
    const cleanUserText = combinedText.replace(
      /^\[(?:文献卡片|外部灵感\/网页折叠卡)上下文\][\s\S]*?\n---\n问题:\s*/,
      "",
    );
    if (!cleanUserText && imageCount === 0 && sentAnnotations.length === 0) return null;
    return (
      <div className="orx-chat-embed-msg flex min-w-0 flex-col items-end">
        <SentAnnotationsPill annotations={sentAnnotations} />
        {(cleanUserText || imageCount > 0) && (
          <div className="min-w-0 max-w-[86%] rounded-2xl bg-surface/75 px-3 py-1.5 text-[13px] leading-relaxed text-text">
            {cleanUserText && <div className="whitespace-pre-wrap wrap-anywhere">{cleanUserText}</div>}
            {imageCount > 0 && (
              <div className="mt-1 inline-flex items-center gap-1 rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-subtext">
                <ImageIcon size={11} />
                <span>{imageCount}</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!combinedText && reasoningParts.length === 0 && toolParts.length === 0 && !pendingPrompt && !streaming) {
    return null;
  }

  return (
    <div className="orx-chat-embed-msg orx-chat-embed-assistant group/embmsg relative min-w-0 max-w-full py-0.5">
      {editable && combinedText && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onExtract(combinedText)}
          title="摘录此条回复到下方笔记"
          aria-label="摘录此条"
          className="absolute end-1 top-0.5 z-10 flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded bg-background/90 text-muted opacity-0 transition-opacity group-hover/embmsg:opacity-100 hover:bg-surface hover:text-text"
        >
          <ArrowDownToLine size={11} />
        </button>
      )}
      <ReasoningPill parts={reasoningParts} />
      <ToolsPill parts={toolParts} />
      {textParts.length > 0 && (
        <div className="orx-chat-embed-md min-w-0 max-w-full select-text overflow-x-hidden text-[13px] leading-relaxed">
          {projectId ? (
            <ChatImageScope projectId={projectId} sessionId={sessionId}>
              <Md text={combinedText} predict={streaming} onOpenFile={onOpenFile} />
            </ChatImageScope>
          ) : (
            <Md text={combinedText} predict={streaming} onOpenFile={onOpenFile} />
          )}
        </div>
      )}
      {pendingPrompt && (
        <div className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-600 dark:text-amber-400">
          <AlertTriangle size={12} className="shrink-0" />
          <span className="truncate">等待交互确认，请点右上角「主栏」处理</span>
        </div>
      )}
    </div>
  );
});

/**
 * Reusable Live Chat Transcript + Codex Inline Comment Dialog + Follow-Up Composer.
 * Used both for the main embedded conversation AND for right-side mind-map side-chat branches!
 * Always opens pinned to the very bottom of the conversation.
 */
export const EmbeddedChatPane = memo(function EmbeddedChatPane({
  sessionId,
  session,
  projectId,
  heightPx,
  fillHeight = false,
  editable,
  initialBusy = false,
  composerRef: externalComposerRef,
  onEnsureSession,
  quickPrompts,
  emptyHint,
  quotedExcerpt,
  onClearQuotedExcerpt,
  composerPlaceholder,
  onExtractMarkdown,
  onOpenInMainPane,
  onStartSideBranch,
  onRebind,
  onMetaChange,
}: {
  sessionId: string;
  session?: ChatSession | null;
  projectId: string;
  heightPx: number;
  fillHeight?: boolean;
  editable: boolean;
  initialBusy?: boolean;
  composerRef?: React.RefObject<HTMLTextAreaElement | null>;
  onEnsureSession?: () => Promise<EnsuredChatSession>;
  quickPrompts?: readonly string[];
  emptyHint?: string;
  quotedExcerpt?: string | null;
  onClearQuotedExcerpt?: () => void;
  composerPlaceholder?: string;
  contextBadge?: string;
  distillLabel?: string;
  onExtractMarkdown: (md: string) => void;
  onOpenInMainPane?: () => void;
  onStartSideBranch?: (parentSessionId: string, excerpt?: string, question?: string) => Promise<void>;
  onRebind?: () => void;
  onMetaChange?: (meta: { messageCount: number; latestAssistantMd: string | null; busy: boolean }) => void;
}) {
  const workspace = useWorkspace();
  const { portalContainer } = useContext(WorkspaceDomContext);
  const host = useContext(NotesHostContext);
  const effectiveProjectId = projectId || host.currentProjectId || "";
  const handleOpenFile = useMemo<OpenFile | undefined>(
    () =>
      host.onOpenFile
        ? (path, line, exp, ref, intent) =>
            host.onOpenFile?.(path, sessionId || undefined, line, exp, ref, intent)
        : undefined,
    [host.onOpenFile, sessionId],
  );
  const [sendingQuick, setSendingQuick] = useState(false);

  const handleQuickPrompt = useCallback(
    async (promptText: string) => {
      if (sendingQuick || (!sessionId && !onEnsureSession)) return;
      setSendingQuick(true);
      try {
        let targetSid = sessionId;
        let contextPreamble: string | undefined;
        if (!targetSid && onEnsureSession) {
          const ensured = await onEnsureSession();
          targetSid = ensured.sessionId;
          contextPreamble = ensured.contextPreamble;
        }
        if (!targetSid) return;
        const wireList: Array<{ text: string }> = [];
        if (contextPreamble?.trim()) wireList.push({ text: contextPreamble.trim() });
        if (quotedExcerpt?.trim()) wireList.push({ text: quotedExcerpt.trim() });
        await workspace.api.sendChatMessage(
          targetSid,
          promptText,
          {},
          undefined,
          wireList.length > 0 ? wireList : undefined,
        );
        onClearQuotedExcerpt?.();
        stickBottomRef.current = true;
        setAtBottom(true);
        setLiveBusy(true);
        void workspace.queries.refreshChatMessages(targetSid).catch(() => {});
      } catch (err) {
        showAlert(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setSendingQuick(false);
      }
    },
    [
      onClearQuotedExcerpt,
      onEnsureSession,
      quotedExcerpt,
      sendingQuick,
      sessionId,
      workspace.api,
      workspace.queries,
    ],
  );
  const highlightOwnerId = useId();
  const internalComposerRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = externalComposerRef ?? internalComposerRef;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentListRef = useRef<HTMLDivElement>(null);

  const [visibleCount, setVisibleCount] = useState(8);
  const [liveBusy, setLiveBusy] = useState<boolean | null>(null);
  const [liveSessionOverride, setLiveSessionOverride] = useState<ChatSession | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [pendingAnnotations, setPendingAnnotations] = useState<PendingEmbedAnnotation[]>([]);
  const [selectionPopover, setSelectionPopover] = useState<SelectionPopoverState | null>(null);
  const [commentDialog, setCommentDialog] = useState<CommentDialogState | null>(null);

  const stickBottomRef = useRef(true);
  const selectingWithPointerRef = useRef(false);

  const sessionsFallbackQuery = useQuery({
    ...workspace.queries.listAllChatSessionsQuery(),
    enabled: Boolean(sessionId && !session),
    staleTime: 20_000,
  });
  const effectiveSession = useMemo(
    () =>
      liveSessionOverride ??
      session ??
      (sessionsFallbackQuery.data ?? []).find((s: ChatSession) => s.id === sessionId) ??
      null,
    [liveSessionOverride, session, sessionId, sessionsFallbackQuery.data],
  );

  const isBusy = liveBusy ?? effectiveSession?.busy ?? initialBusy;

  useEmbedAnnotationHighlights(highlightOwnerId, pendingAnnotations, commentDialog?.range ?? null);

  // Reset scroll-to-bottom & transient selection state whenever switching session
  useEffect(() => {
    setVisibleCount(8);
    setLiveBusy(null);
    setLiveSessionOverride(null);
    setPendingAnnotations([]);
    setSelectionPopover(null);
    setCommentDialog(null);
    stickBottomRef.current = true;
    setAtBottom(true);
  }, [sessionId]);

  // Subscribe to live busy & contextUsage session events for this session
  useEffect(() => {
    if (!sessionId) return;
    return workspace.events.onChatEvent((event) => {
      if (event.type === "busy" && event.sessionId === sessionId) {
        setLiveBusy(event.busy);
      } else if (event.type === "session" && event.session.id === sessionId) {
        setLiveBusy(event.session.busy);
        setLiveSessionOverride(event.session);
      }
    });
  }, [sessionId, workspace.events]);

  const msgQuery = useQuery({
    ...workspace.queries.getChatMessagesQuery(sessionId),
    enabled: Boolean(sessionId),
  });

  const messages = useMemo(
    () => activePath(msgQuery.data?.messages ?? [], msgQuery.data?.activeLeafId ?? null),
    [msgQuery.data?.messages, msgQuery.data?.activeLeafId],
  );

  const visibleMessages = useMemo(
    () => (messages.length > visibleCount ? messages.slice(-visibleCount) : messages),
    [messages, visibleCount],
  );
  const hiddenCount = Math.max(0, messages.length - visibleMessages.length);
  const latestAssistantMd = useMemo(() => extractLatestAssistantMarkdown(messages), [messages]);

  useEffect(() => {
    onMetaChange?.({
      messageCount: messages.length,
      latestAssistantMd,
      busy: isBusy,
    });
  }, [isBusy, latestAssistantMd, messages.length, onMetaChange]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stickBottomRef.current = true;
    setAtBottom(true);
  }, []);

  // Snap to bottom synchronously after render AND keep snapped as Md/KaTeX/images finish layout!
  useLayoutEffect(() => {
    if (!stickBottomRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [sessionId, visibleMessages.length, isBusy, msgQuery.dataUpdatedAt, msgQuery.isSuccess]);

  useEffect(() => {
    const contentEl = contentListRef.current;
    const scrollEl = scrollRef.current;
    if (!contentEl || !scrollEl || typeof ResizeObserver === "undefined") return;
    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (!stickBottomRef.current || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (stickBottomRef.current) {
          scrollEl.scrollTop = scrollEl.scrollHeight;
        }
      });
    });
    ro.observe(contentEl);
    return () => {
      ro.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [sessionId, msgQuery.isSuccess]);

  // Track text selection inside transcript for Codex-style 划线评论 / 侧边分支 / 摘录选区
  useEffect(() => {
    if (!editable) {
      setSelectionPopover(null);
      return;
    }
    let rafId: number | null = null;
    const updateSelection = () => {
      const root = scrollRef.current;
      setSelectionPopover(root ? readEmbedTranscriptSelection(root) : null);
    };
    const onSelectionChange = () => {
      if (selectingWithPointerRef.current) return;
      const root = scrollRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.isCollapsed || !sel.anchorNode || !root.contains(sel.anchorNode)) {
        setSelectionPopover(null);
        return;
      }
      updateSelection();
    };
    const onPointerDown = (event: PointerEvent) => {
      const root = scrollRef.current;
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest(".orx-chat-selection-action") || target.closest(".orx-codex-comment-dialog"))
      ) {
        return;
      }
      if (
        !event.isPrimary ||
        event.button !== 0 ||
        !root ||
        !(target instanceof Node) ||
        !root.contains(target)
      ) {
        setSelectionPopover(null);
        return;
      }
      selectingWithPointerRef.current = true;
      setSelectionPopover(null);
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (!event.isPrimary || !selectingWithPointerRef.current) return;
      selectingWithPointerRef.current = false;
      rafId = window.requestAnimationFrame(updateSelection);
    };

    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
    window.addEventListener("resize", updateSelection);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
      window.removeEventListener("resize", updateSelection);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      selectingWithPointerRef.current = false;
    };
  }, [editable]);

  const openCommentDialog = useCallback((mode: "comment" | "branch") => {
    if (!selectionPopover) return;
    setCommentDialog({
      mode,
      text: selectionPopover.text,
      range: selectionPopover.range,
      x: selectionPopover.x,
      top: selectionPopover.bottom + 8,
    });
    setSelectionPopover(null);
    window.getSelection()?.removeAllRanges();
  }, [selectionPopover]);

  const handleExtractSelection = useCallback(() => {
    if (!selectionPopover) return;
    const md = selectionPopover.text;
    setSelectionPopover(null);
    window.getSelection()?.removeAllRanges();
    onExtractMarkdown(md);
  }, [onExtractMarkdown, selectionPopover]);

  const handleSendInlineComment = useCallback(
    async (commentText: string) => {
      if (!commentDialog || !sessionId) return;
      const msgText = commentText || m.chat_asked_about_selection();
      try {
        await workspace.api.sendChatMessage(sessionId, msgText, {}, undefined, [
          { text: commentDialog.text },
        ]);
        setCommentDialog(null);
        stickBottomRef.current = true;
        setLiveBusy(true);
        void workspace.queries.refreshChatMessages(sessionId).catch(() => {});
      } catch (err) {
        showAlert(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [commentDialog, sessionId, workspace.api, workspace.queries],
  );

  const handleStageBatchFromDialog = useCallback(
    (commentText: string) => {
      if (!commentDialog) return;
      const entryText = commentText
        ? `${commentDialog.text}\n\n（批注：${commentText}）`
        : commentDialog.text;
      setPendingAnnotations((cur) => [
        ...cur,
        {
          id: `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          text: entryText,
          range: commentDialog.range,
        },
      ]);
      setCommentDialog(null);
      window.requestAnimationFrame(() => composerRef.current?.focus());
    },
    [commentDialog, composerRef],
  );

  const handleBranchFromDialog = useCallback(
    async (commentText: string) => {
      if (!commentDialog || !onStartSideBranch) return;
      const excerpt = commentDialog.text;
      setCommentDialog(null);
      await onStartSideBranch(sessionId, excerpt, commentText || undefined);
    },
    [commentDialog, onStartSideBranch, sessionId],
  );

  const handleRemoveAnnotation = useCallback((id: string) => {
    setPendingAnnotations((cur) => cur.filter((a) => a.id !== id));
  }, []);

  const handleClearAnnotations = useCallback(() => {
    setPendingAnnotations([]);
  }, []);

  const handleComposerSent = useCallback(() => {
    stickBottomRef.current = true;
    setAtBottom(true);
    setLiveBusy(true);
  }, []);

  const handleInterrupt = useCallback(async () => {
    if (!sessionId) return;
    try {
      await workspace.api.interruptChat(sessionId);
      setLiveBusy(false);
    } catch (err) {
      showAlert(err instanceof Error ? err.message : String(err), "error");
    }
  }, [sessionId, workspace.api]);

  return (
    <div className={`relative flex min-w-0 flex-1 flex-col ${fillHeight ? "h-full min-h-0" : ""}`}>
      <div className={`relative flex min-w-0 flex-1 flex-col ${fillHeight ? "min-h-0" : ""}`}>
        <div
          ref={scrollRef}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              stickBottomRef.current = false;
            }
          }}
          onScroll={(e) => {
            const el = e.currentTarget;
            const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            if (nearBottom) {
              stickBottomRef.current = true;
              setAtBottom(true);
            } else if (!stickBottomRef.current) {
              setAtBottom(false);
            } else if (el.scrollHeight - el.scrollTop - el.clientHeight > 96) {
              stickBottomRef.current = false;
              setAtBottom(false);
            }
            if (selectionPopover) setSelectionPopover(null);
          }}
          style={fillHeight ? undefined : { height: `${heightPx}px` }}
          className={`orx-chat-embed-transcript select-text overflow-y-auto pe-2 py-1.5 [scrollbar-width:thin] ${fillHeight ? "min-h-0 flex-1" : ""}`}
        >
          <div ref={contentListRef} className="flex min-w-0 flex-col gap-2.5">
            {sessionId && msgQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
                <Loader2 size={14} className="animate-spin" />
                <span>加载对话记录...</span>
              </div>
            ) : sessionId && msgQuery.isError ? (
              <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-subtext">
                <span>无法加载该对话（可能已被删除或暂不可达）</span>
                {editable && onRebind && (
                  <button
                    type="button"
                    onClick={onRebind}
                    className="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-text hover:bg-panel"
                  >
                    重新选择对话
                  </button>
                )}
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-6 text-center">
                <span className="text-xs text-muted">
                  {emptyHint || "空对话 · 直接在下方输入问题，或点选快捷指令开启对话"}
                </span>
                {editable && quickPrompts && quickPrompts.length > 0 && (
                  <div className="flex max-w-xl flex-wrap justify-center gap-1.5">
                    {quickPrompts.map((qp) => (
                      <button
                        key={qp}
                        type="button"
                        disabled={sendingQuick}
                        onClick={() => void handleQuickPrompt(qp)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-variant bg-surface/55 px-3 py-1 text-[11.5px] text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text disabled:opacity-50"
                      >
                        <Sparkles size={10.5} className="shrink-0 text-muted" />
                        <span>{qp}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {hiddenCount > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        stickBottomRef.current = false;
                        setVisibleCount((c) => c + 12);
                      }}
                      className="cursor-pointer rounded-full border border-border-variant bg-surface px-2.5 py-0.5 text-[11px] text-subtext transition-colors hover:border-border hover:text-text"
                    >
                      加载更早 {Math.min(12, hiddenCount)} 条（剩余 {hiddenCount} 条）
                    </button>
                    {onOpenInMainPane && (
                      <button
                        type="button"
                        onClick={onOpenInMainPane}
                        className="cursor-pointer rounded-full px-2 py-0.5 text-[11px] text-muted hover:bg-surface hover:text-text"
                      >
                        主栏看完整记录
                      </button>
                    )}
                  </div>
                )}
                {visibleMessages.map((msg, idx) => (
                  <EmbeddedMessageRow
                    key={msg.id}
                    message={msg}
                    projectId={effectiveProjectId}
                    sessionId={sessionId}
                    streaming={Boolean(isBusy && idx === visibleMessages.length - 1)}
                    editable={editable}
                    onExtract={onExtractMarkdown}
                    onOpenFile={handleOpenFile}
                  />
                ))}
                {isBusy && (
                  <div className="flex items-center gap-1.5 px-1 text-[11px] text-muted">
                    <Loader2 size={11} className="animate-spin text-emerald-500" />
                    <span>OpenResearch 正在回复...</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Floating Jump-to-Bottom Pill when scrolled up */}
        {!atBottom && messages.length > 0 && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="滚动到最新消息"
            className="absolute end-3 bottom-2 z-20 inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-background/95 px-2.5 py-1 text-[11px] text-subtext shadow-md backdrop-blur-xs transition-colors hover:bg-surface hover:text-text"
          >
            <ArrowDown size={11} />
            <span>回到底部</span>
          </button>
        )}
      </div>

      {/* Floating Selection Action Strip: Codex 评论 + 侧边分支 + 摘录选区 (portaled to viewport so fixed coords never shift) */}
      {selectionPopover &&
        createPortal(
          <div
            className="orx-chat-selection-action fixed z-[90] flex w-max items-center gap-0.5 whitespace-nowrap rounded-lg border border-border bg-background p-1 shadow-lg"
            style={{
              left: selectionPopover.x,
              top: selectionPopover.top,
              transform: "translateX(-50%)",
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <button
              type="button"
              onClick={() => openCommentDialog("comment")}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs font-medium text-text transition-colors hover:bg-surface"
            >
              <MessageSquareQuote size={12} className="shrink-0 text-amber-500" />
              <span>评论</span>
            </button>
            {onStartSideBranch && (
              <>
                <span className="h-3.5 w-px shrink-0 bg-border-variant" />
                <button
                  type="button"
                  onClick={() => openCommentDialog("branch")}
                  className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs text-subtext transition-colors hover:bg-surface hover:text-text"
                >
                  <GitBranch size={12} className="shrink-0 text-sky-500" />
                  <span>侧边分支</span>
                </button>
              </>
            )}
            <span className="h-3.5 w-px shrink-0 bg-border-variant" />
            <button
              type="button"
              onClick={handleExtractSelection}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs text-subtext transition-colors hover:bg-surface hover:text-text"
            >
              <ArrowDownToLine size={12} className="shrink-0" />
              <span>摘录</span>
            </button>
          </div>,
          portalContainer ?? document.body,
        )}

      {/* Codex-Style Floating Comment Dialog */}
      {commentDialog &&
        createPortal(
          <CodexCommentDialog
            dialog={commentDialog}
            canBranch={Boolean(onStartSideBranch)}
            onClose={() => setCommentDialog(null)}
            onSendComment={handleSendInlineComment}
            onStageBatch={handleStageBatchFromDialog}
            onBranchFromComment={handleBranchFromDialog}
          />,
          portalContainer ?? document.body,
        )}

      {/* Inline Follow-Up Composer */}
      {editable && (
        <EmbeddedFollowUpComposer
          sessionId={sessionId}
          session={effectiveSession}
          onEnsureSession={onEnsureSession}
          isBusy={isBusy}
          inputRef={composerRef}
          annotations={pendingAnnotations}
          quotedExcerpt={quotedExcerpt}
          onClearQuotedExcerpt={onClearQuotedExcerpt}
          composerPlaceholder={composerPlaceholder}
          onRemoveAnnotation={handleRemoveAnnotation}
          onClearAnnotations={handleClearAnnotations}
          onSent={handleComposerSent}
          onInterrupt={() => void handleInterrupt()}
        />
      )}
    </div>
  );
});

/**
 * Collapsible Embedded OpenResearch Chat Block (`chatEmbed`):
 * - Symmetrical centered Width resize (`figure*` wide breakout!) + Scroll-locked Height resize
 * - Real 2D Interactive `@xyflow/react` Mind-Map for multi-level side-chat branching
 * - Fullscreen Workspace toggle (`Maximize2` / `Esc`)
 * - Codex-style floating inline comment dialog
 */
export const createChatEmbedBlock = createReactBlockSpec(
  {
    type: "chatEmbed",
    propSchema: {
      sessionId: { default: "" },
      projectId: { default: "" },
      title: { default: "" },
      customTitle: { default: "" },
      collapsed: { default: false },
      sideMapOpen: { default: false },
      widthPx: { default: 0 },
      heightPx: { default: 420 },
      heightMode: {
        default: "normal" as const,
        values: ["compact", "normal", "tall"] as const,
      },
    },
    content: "none",
  },
  {
    render: (props) => {
      const workspace = useWorkspace();
      const queryClient = useQueryClient();
      const host = useContext(NotesHostContext);

      const sessionId = props.block.props.sessionId.trim();
      const storedProjectId = props.block.props.projectId.trim();
      const storedTitle = props.block.props.title.trim();
      const customTitle = props.block.props.customTitle.trim();
      const heightMode = props.block.props.heightMode;
      const storedHeightPx =
        props.block.props.heightPx > 0 ? props.block.props.heightPx : LEGACY_HEIGHT_PX[heightMode];
      const storedWidthPx = props.block.props.widthPx;
      const editable = props.editor.isEditable;

      const [localCollapsed, setLocalCollapsed] = useState(props.block.props.collapsed);
      const [localSideMapOpen, setLocalSideMapOpen] = useState(props.block.props.sideMapOpen);
      const [selectedSideId, setSelectedSideId] = useState<string | null>(null);
      const [fullscreen, setFullscreen] = useState(false);
      const [moreMenuOpen, setMoreMenuOpen] = useState(false);
      const [pinActions, togglePinActions] = useCapsulePinActions();
      const [picking, setPicking] = useState(!sessionId);
      const [searchText, setSearchText] = useState("");
      const [creating, setCreating] = useState(false);
      const [creatingBranch, setCreatingBranch] = useState(false);
      const [liveTitleOverride, setLiveTitleOverride] = useState<string | null>(null);
      const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
      const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
      const [paneMeta, setPaneMeta] = useState<{
        messageCount: number;
        latestAssistantMd: string | null;
        busy: boolean;
      }>({ messageCount: 0, latestAssistantMd: null, busy: false });

      // Independent inline title rename state
      const [renamingTitle, setRenamingTitle] = useState(false);
      const embedCardRef = useRef<HTMLDivElement>(null);
      const titleClickTimerRef = useRef<number | null>(null);
      const composerRef = useRef<HTMLTextAreaElement>(null);

      const effectiveHeightPx = Math.min(
        MAX_EMBED_HEIGHT,
        Math.max(MIN_EMBED_HEIGHT, dragHeightPx ?? storedHeightPx),
      );
      const effectiveWidthPx = dragWidthPx ?? storedWidthPx;

      useEffect(() => {
        setLocalCollapsed(props.block.props.collapsed);
      }, [props.block.props.collapsed]);

      useEffect(() => {
        setLocalSideMapOpen(props.block.props.sideMapOpen);
      }, [props.block.props.sideMapOpen]);

      useEffect(() => {
        if (!sessionId) setPicking(true);
        setSelectedSideId(null);
      }, [sessionId]);

      useEffect(() => {
        return () => {
          if (titleClickTimerRef.current !== null) {
            window.clearTimeout(titleClickTimerRef.current);
          }
        };
      }, []);

      const pickerOpen = picking || !sessionId;
      const isExpanded = !localCollapsed && Boolean(sessionId) && !pickerOpen;

      const allSessionsQuery = useQuery({
        ...workspace.queries.listAllChatSessionsQuery(),
        enabled: pickerOpen || Boolean(sessionId && !storedTitle),
        staleTime: 20_000,
      });

      const projectsQuery = useQuery({
        ...workspace.queries.listProjectsQuery(),
        enabled: pickerOpen || Boolean(sessionId),
        staleTime: 60_000,
      });

      const harnessesQuery = useQuery({
        ...workspace.queries.getHarnessesQuery(),
        enabled: pickerOpen,
        staleTime: 30_000,
      });

      const projectNameById = useMemo(() => {
        const map = new Map<string, string>();
        for (const p of projectsQuery.data ?? []) {
          map.set(p.id, p.name || "No project");
        }
        return map;
      }, [projectsQuery.data]);

      const liveSessionFromAll: ChatSession | undefined = useMemo(
        () => (sessionId ? (allSessionsQuery.data ?? []).find((s) => s.id === sessionId) : undefined),
        [allSessionsQuery.data, sessionId],
      );

      const effectiveProjectId =
        liveSessionFromAll?.projectId || storedProjectId || host.currentProjectId || "";

      // Fetch project sessions so we get ALL nested side chats (`sideParentSessionId`) for the Mind-Map!
      const projectSessionsQuery = useQuery({
        ...workspace.queries.listChatSessionsQuery(effectiveProjectId),
        enabled: Boolean(sessionId && effectiveProjectId),
        staleTime: 20_000,
      });

      const liveSession: ChatSession | undefined = useMemo(
        () =>
          (projectSessionsQuery.data ?? []).find((s) => s.id === sessionId) ?? liveSessionFromAll,
        [liveSessionFromAll, projectSessionsQuery.data, sessionId],
      );

      const sideTree = useMemo(
        () => buildSideChatTree(projectSessionsQuery.data ?? [], sessionId),
        [projectSessionsQuery.data, sessionId],
      );

      const selectedSideSession: ChatSession | null = useMemo(
        () =>
          selectedSideId
            ? (projectSessionsQuery.data ?? []).find((s) => s.id === selectedSideId) ?? null
            : null,
        [projectSessionsQuery.data, selectedSideId],
      );

      const currentHostSession: ChatSession | undefined = useMemo(
        () =>
          host.currentSessionId
            ? (allSessionsQuery.data ?? []).find((s) => s.id === host.currentSessionId)
            : undefined,
        [allSessionsQuery.data, host.currentSessionId],
      );

      const underlyingTitle =
        liveTitleOverride ||
        liveSession?.title?.trim() ||
        storedTitle ||
        (sessionId ? `对话 ${sessionId.slice(0, 12)}` : "嵌入 OpenResearch 对话");
      const displayTitle = customTitle || underlyingTitle;
      const isBusy = paneMeta.busy || Boolean(liveSession?.busy);

      useEffect(() => {
        if (!editable || !sessionId || !liveSession) return;
        const nextTitle = liveSession.title?.trim() || "";
        const nextProjectId = liveSession.projectId || "";
        if (
          (nextTitle && nextTitle !== storedTitle) ||
          (nextProjectId && nextProjectId !== storedProjectId)
        ) {
          props.editor.updateBlock(props.block, {
            props: {
              title: nextTitle || storedTitle,
              projectId: nextProjectId || storedProjectId,
            },
          });
        }
      }, [editable, liveSession, props.block, props.editor, sessionId, storedProjectId, storedTitle]);

      useEffect(() => {
        if (!sessionId) return;
        setLiveTitleOverride(null);
        return workspace.events.onChatEvent((event) => {
          if (event.type === "session" && event.session.id === sessionId && event.session.title?.trim()) {
            setLiveTitleOverride(event.session.title.trim());
          }
        });
      }, [sessionId, workspace.events]);

      const toggleCollapsed = useCallback(() => {
        if (!sessionId) {
          setPicking((v) => !v);
          return;
        }
        const next = !localCollapsed;
        setLocalCollapsed(next);
        if (!next) setPicking(false);
        if (editable) {
          props.editor.updateBlock(props.block, {
            props: { collapsed: next },
          });
        }
      }, [editable, localCollapsed, props.block, props.editor, sessionId]);

      const toggleSideMap = useCallback(() => {
        const next = !localSideMapOpen;
        setLocalSideMapOpen(next);
        if (next && localCollapsed) {
          setLocalCollapsed(false);
          setPicking(false);
        }
        if (editable) {
          props.editor.updateBlock(props.block, {
            props: {
              sideMapOpen: next,
              ...(next && localCollapsed ? { collapsed: false } : {}),
            },
          });
        }
      }, [editable, localCollapsed, localSideMapOpen, props.block, props.editor]);

      const startRenameTitle = useCallback(() => {
        if (!editable) return;
        setRenamingTitle(true);
      }, [editable]);

      const commitRenameTitle = useCallback(
        (draftVal: string) => {
          setRenamingTitle(false);
          if (!editable) return;
          const trimmed = draftVal.trim();
          const nextCustom = trimmed === underlyingTitle ? "" : trimmed;
          if (nextCustom !== customTitle) {
            props.editor.updateBlock(props.block, {
              props: { customTitle: nextCustom },
            });
          }
        },
        [customTitle, editable, props.block, props.editor, underlyingTitle],
      );

      const bindSession = useCallback(
        (target: { sessionId: string; projectId?: string | null; title?: string | null }) => {
          setLocalCollapsed(false);
          setPicking(false);
          setSearchText("");
          setSelectedSideId(null);
          props.editor.updateBlock(props.block, {
            props: {
              sessionId: target.sessionId,
              projectId: target.projectId ?? "",
              title: target.title?.trim() || "",
              customTitle: "",
              collapsed: false,
            },
          });
        },
        [props.block, props.editor],
      );

      const handleCreateNewChat = useCallback(async () => {
        const targetProjectId = host.currentProjectId || projectsQuery.data?.[0]?.id;
        if (!targetProjectId) {
          showAlert("请先在 OpenResearch 中选择一个项目", "info");
          return;
        }
        const harnesses = harnessesQuery.data ?? [];
        const chosen =
          (host.preferredHarness
            ? harnesses.find((h) => h.id === host.preferredHarness && h.agentReady)
            : undefined) ??
          harnesses.find((h) => h.agentReady) ??
          harnesses.find((h) => h.installed) ??
          harnesses[0];
        const harnessId: HarnessId = chosen?.id ?? host.preferredHarness ?? "codex";
        setCreating(true);
        try {
          const created = await workspace.api.createChatSession(targetProjectId, harnessId, {
            model: host.preferredModel ?? undefined,
          });
          bindSession({
            sessionId: created.id,
            projectId: created.projectId,
            title: created.title || "新建 OpenResearch 对话",
          });
          window.requestAnimationFrame(() => composerRef.current?.focus());
        } catch (err) {
          showAlert(err instanceof Error ? err.message : String(err), "error");
        } finally {
          setCreating(false);
        }
      }, [
        bindSession,
        harnessesQuery.data,
        host.currentProjectId,
        host.preferredHarness,
        host.preferredModel,
        projectsQuery.data,
        workspace.api,
      ]);

      const handleStartSideBranch = useCallback(
        async (parentSid: string, excerpt?: string, question?: string) => {
          if (!parentSid || creatingBranch) return;
          setCreatingBranch(true);
          try {
            const created = await workspace.api.openSideChat(parentSid);
            if (effectiveProjectId) {
              queryClient.setQueryData<ChatSession[]>(
                workspace.queries.listChatSessionsQuery(effectiveProjectId).queryKey,
                (cur) => (cur ? [created, ...cur.filter((r) => r.id !== created.id)] : [created]),
              );
            }
            setLocalSideMapOpen(true);
            setSelectedSideId(created.id);
            if (editable && !localSideMapOpen) {
              props.editor.updateBlock(props.block, { props: { sideMapOpen: true } });
            }
            if (excerpt || question?.trim()) {
              const msgText = question?.trim() || m.chat_asked_about_selection();
              const wireAnnotations = excerpt ? [{ text: excerpt }] : undefined;
              await queryClient
                .fetchQuery(workspace.queries.getChatMessagesQuery(created.id))
                .catch(() => {});
              await workspace.api.sendChatMessage(created.id, msgText, {}, undefined, wireAnnotations);
              void workspace.queries.refreshChatMessages(created.id).catch(() => {});
            }
            showAlert("已在右侧创建侧边分支对话", "success");
          } catch (err) {
            showAlert(err instanceof Error ? err.message : String(err), "error");
          } finally {
            setCreatingBranch(false);
          }
        },
        [
          creatingBranch,
          editable,
          effectiveProjectId,
          localSideMapOpen,
          props.block,
          props.editor,
          queryClient,
          workspace.api,
          workspace.queries,
        ],
      );

      const handleExtractMarkdown = useCallback(
        async (markdown: string) => {
          const cleaned = markdown.trim();
          if (!cleaned) return;
          try {
            const parsed = await props.editor.tryParseMarkdownToBlocks(cleaned);
            if (parsed.length > 0) {
              props.editor.insertBlocks(parsed as never, props.block, "after");
              showAlert(`已摘录 ${parsed.length} 个内容块到笔记下方`, "success");
            }
          } catch (err) {
            showAlert(err instanceof Error ? err.message : String(err), "error");
          }
        },
        [props.block, props.editor],
      );

      const handleOpenSessionInMain = useCallback(
        (targetSessionId: string) => {
          if (!targetSessionId) return;
          if (host.onOpenSession) {
            host.onOpenSession(targetSessionId, effectiveProjectId || undefined);
          } else if (effectiveProjectId) {
            window.open(
              `/projects/${encodeURIComponent(effectiveProjectId)}/tasks/${encodeURIComponent(targetSessionId)}`,
              "_blank",
              "noopener,noreferrer",
            );
          }
        },
        [effectiveProjectId, host],
      );

      const startResize = useCallback(
        (
          axis: "left" | "right" | "height" | "corner-right" | "corner-left",
          event: React.PointerEvent<HTMLDivElement>,
        ) => {
          if (!editable || fullscreen) return;
          startSymmetricalResize({
            event,
            boxEl: embedCardRef.current,
            axis,
            minWidth: MIN_EMBED_WIDTH,
            minHeight: MIN_EMBED_HEIGHT,
            maxHeight: MAX_EMBED_HEIGHT,
            initialHeight: effectiveHeightPx,
            onWidthPreview: setDragWidthPx,
            onHeightPreview: setDragHeightPx,
            onCommit: ({ widthPx, heightPx, maxWidthPx }) => {
              setDragWidthPx(null);
              setDragHeightPx(null);
              const patch: Partial<{ widthPx: number; heightPx: number }> = {};
              if (widthPx !== undefined) {
                patch.widthPx = Math.abs(widthPx - maxWidthPx) < 10 ? 0 : widthPx;
              }
              if (heightPx !== undefined) {
                patch.heightPx = heightPx;
              }
              props.editor.updateBlock(props.block, { props: patch });
            },
          });
        },
        [editable, effectiveHeightPx, fullscreen, props.block, props.editor],
      );

      const handleResetSize = useCallback(() => {
        if (!editable) return;
        props.editor.updateBlock(props.block, {
          props: { widthPx: 0, heightPx: 420, heightMode: "normal" },
        });
      }, [editable, props.block, props.editor]);

      const handleRemoveBlock = useCallback(() => {
        if (!editable) return;
        props.editor.removeBlocks([props.block]);
      }, [editable, props.block, props.editor]);

      const parsedUrlRef = useMemo(() => extractOpenResearchChatRef(searchText), [searchText]);

      const filteredSessions = useMemo(() => {
        const all = (allSessionsQuery.data ?? []).filter((s) => !s.archived && !s.sideParentSessionId);
        const q = searchText.trim().toLowerCase();
        if (!q) return all.slice(0, 30);
        return all
          .filter((s) => {
            const title = (s.title || "").toLowerCase();
            const proj = (projectNameById.get(s.projectId) || "").toLowerCase();
            return title.includes(q) || proj.includes(q) || s.id.toLowerCase().includes(q);
          })
          .slice(0, 30);
      }, [allSessionsQuery.data, projectNameById, searchText]);

      const paneRenderHeight = fullscreen
        ? typeof window !== "undefined"
          ? Math.max(360, window.innerHeight - 132)
          : 640
        : effectiveHeightPx;

      const sizeLabel = `${dragWidthPx !== null ? `${dragWidthPx}` : effectiveWidthPx > 0 ? `${effectiveWidthPx}` : "Auto"} × ${effectiveHeightPx}px`;

      return (
        <FolioCapsule
          boxRef={embedCardRef}
          collapsed={!isExpanded && !pickerOpen}
          onToggleCollapse={toggleCollapsed}
          toggleAriaLabel={isExpanded ? "收起嵌入对话" : "展开嵌入对话"}
          fullscreen={fullscreen}
          onToggleFullscreen={() => {
            if (localCollapsed) {
              setLocalCollapsed(false);
              setPicking(false);
            }
            setFullscreen((v) => !v);
          }}
          canFullscreen={Boolean(sessionId)}
          hierarchyEditor={editable ? props.editor : undefined}
          blockId={props.block.id}
          isFloating={Boolean(host.floatingItemIds?.has(`chat:${props.block.id}`))}
          onFloat={
            sessionId && host.onPinFloatingItem
              ? () =>
                  host.onPinFloatingItem?.({
                    id: `chat:${props.block.id}`,
                    kind: "chat",
                    title: displayTitle,
                    sessionId,
                    projectId: effectiveProjectId,
                    sourceNoteId: host.currentNoteId ?? undefined,
                    sourceBlockId: props.block.id,
                  })
              : undefined
          }
          pinActions={pinActions}
          onTogglePinActions={togglePinActions}
          hideActions={renamingTitle}
          forceShowActions={picking || localSideMapOpen || moreMenuOpen}
          renderBody={Boolean(sessionId) && !pickerOpen}
          widthPx={storedWidthPx}
          dragWidthPx={dragWidthPx}
          dragHeightPx={dragHeightPx}
          resizable={isExpanded && editable}
          onResizeStart={(axis, e) => startResize(axis, e)}
          onResetSize={handleResetSize}
          sizeLabel={sizeLabel}
          leftResizeAriaLabel="左侧拖拽调节对话宽度"
          rightResizeAriaLabel="拖拽调节对话宽度"
          bottomResizeAriaLabel="拖拽调节对话高度"
          dataAttributes={{ "data-chat-embed-session": sessionId || undefined }}
          className="orx-chat-embed @container/chatembed"
          bodyClassName="ms-[10px] mt-0.5 flex min-h-0 min-w-0 flex-1 flex-col items-stretch overflow-hidden border-s border-border-variant/85 ps-4 @[600px]/chatembed:flex-row"
          fullscreenBodyClassName="mt-2 flex min-h-0 min-w-0 flex-1 flex-col items-stretch overflow-hidden border-t border-border-variant pt-2 @[600px]/chatembed:flex-row"
          assistant={
            sessionId
              ? {
                  title: displayTitle,
                  summary: paneMeta.latestAssistantMd
                    ? paneMeta.latestAssistantMd.replace(/\s+/g, " ").slice(0, 96)
                    : `${displayTitle} · ${paneMeta.messageCount} 条消息`,
                  placeholder: "向此对话快速提问… (Enter)",
                  quickActions: [
                    ...(editable && paneMeta.latestAssistantMd
                      ? [
                          {
                            id: "extract",
                            label: "摘录最新结论",
                            onRun: () => handleExtractMarkdown(paneMeta.latestAssistantMd!),
                          },
                        ]
                      : []),
                    ...(editable
                      ? [
                          {
                            id: "fork",
                            label: "开思维导图分叉",
                            onRun: () => handleStartSideBranch(sessionId),
                          },
                        ]
                      : []),
                  ],
                  onSubmitPrompt: editable
                    ? async (q) => {
                        await workspace.api.sendChatMessage(sessionId, q, {});
                        void workspace.queries.refreshChatMessages(sessionId).catch(() => {});
                        if (localCollapsed) setLocalCollapsed(false);
                        showAlert("悬浮助手已发送到该对话", "success");
                      }
                    : undefined,
                }
              : undefined
          }
          headerLeft={
            renamingTitle ? (
              <InlineRenameInput
                initialValue={customTitle || underlyingTitle}
                ariaLabel="编辑嵌入对话标题"
                placeholder={underlyingTitle}
                onCommit={commitRenameTitle}
                onCancel={() => setRenamingTitle(false)}
                className="orx-ghost-input orx-capsule-title-btn min-w-0 flex-1 border-b border-border text-text select-text"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (fullscreen) return;
                  if (titleClickTimerRef.current !== null) {
                    window.clearTimeout(titleClickTimerRef.current);
                  }
                  titleClickTimerRef.current = window.setTimeout(() => {
                    titleClickTimerRef.current = null;
                    toggleCollapsed();
                  }, 180);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (titleClickTimerRef.current !== null) {
                    window.clearTimeout(titleClickTimerRef.current);
                    titleClickTimerRef.current = null;
                  }
                  if (editable) startRenameTitle();
                }}
                title={
                  customTitle
                    ? `双击重命名（原会话：${underlyingTitle}）`
                    : "单击展开/收起，双击重命名"
                }
                className="orx-capsule-title-btn flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden text-start text-text"
              >
                <span className="min-w-0 truncate">{displayTitle}</span>
                <MessageSquare
                  size={11.5}
                  strokeWidth={1.5}
                  className="shrink-0 text-muted/50"
                />
                {sessionId && isBusy && (
                  <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent-green" title="正在运行" />
                )}
                {sideTree.totalCount > 0 && !localSideMapOpen && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.2 font-mono text-[10px] font-normal text-muted/80">
                    <GitBranch size={10} strokeWidth={1.5} />
                    {sideTree.totalCount}
                  </span>
                )}
              </button>
            )
          }
          headerActions={
            <>
              {sessionId && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSideMap();
                  }}
                  aria-pressed={localSideMapOpen}
                  aria-label="侧边对话导图"
                  title={`2D 思维导图分叉 (${sideTree.totalCount})`}
                  className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[10.5px] transition-colors ${
                    localSideMapOpen
                      ? "bg-surface font-medium text-text"
                      : "text-muted hover:bg-surface hover:text-text"
                  }`}
                >
                  <GitBranch size={11.5} />
                  {sideTree.totalCount > 0 && (
                    <span className="font-mono text-[10px]">{sideTree.totalCount}</span>
                  )}
                </button>
              )}
              {sessionId ? (
                <div className="relative">
                  <CapsuleIconButton
                    active={moreMenuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMoreMenuOpen((v) => !v);
                    }}
                    title="对话操作菜单"
                    ariaLabel="更多对话操作"
                  >
                    <MoreHorizontal size={13} />
                  </CapsuleIconButton>
                  {moreMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMoreMenuOpen(false);
                        }}
                      />
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute end-0 top-7 z-40 w-42 rounded-lg border border-border bg-background p-1 text-xs text-text shadow-xl"
                      >
                        {editable && (
                          <button
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              startRenameTitle();
                            }}
                            className="flex h-7 w-full cursor-pointer items-center gap-2 rounded px-2 hover:bg-surface"
                          >
                            <Pencil size={11.5} className="text-subtext" />
                            <span>重命名标题</span>
                          </button>
                        )}
                        {editable && paneMeta.latestAssistantMd && (
                          <button
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void handleExtractMarkdown(paneMeta.latestAssistantMd!);
                            }}
                            className="flex h-7 w-full cursor-pointer items-center gap-2 rounded px-2 hover:bg-surface"
                          >
                            <ArrowDownToLine size={11.5} className="text-subtext" />
                            <span>摘录最新回复</span>
                          </button>
                        )}
                        {editable && (
                          <button
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setPicking((v) => !v);
                              if (localCollapsed) setLocalCollapsed(false);
                            }}
                            className="flex h-7 w-full cursor-pointer items-center gap-2 rounded px-2 hover:bg-surface"
                          >
                            <ArrowLeftRight size={11.5} className="text-subtext" />
                            <span>切换绑定对话</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            handleOpenSessionInMain(sessionId);
                          }}
                          className="flex h-7 w-full cursor-pointer items-center gap-2 rounded px-2 hover:bg-surface"
                        >
                          <ExternalLink size={11.5} className="text-subtext" />
                          <span>在主栏打开</span>
                        </button>
                        {editable && (
                          <>
                            <div className="my-1 border-t border-border-variant" />
                            <button
                              type="button"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                handleRemoveBlock();
                              }}
                              className="flex h-7 w-full cursor-pointer items-center gap-2 rounded px-2 text-accent-red hover:bg-surface"
                            >
                              <Trash2 size={11.5} />
                              <span>移除此块</span>
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                editable && (
                  <CapsuleIconButton
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveBlock();
                    }}
                    title="移除空块"
                    ariaLabel="移除对话块"
                  >
                    <X size={12} />
                  </CapsuleIconButton>
                )
              )}
            </>
          }
          subHeader={
            pickerOpen ? (
              <div
                className="ms-2.5 mt-1 min-w-0 max-w-full overflow-hidden rounded-lg border border-border-variant bg-surface/35 p-2.5"
                onKeyDown={(e) => e.stopPropagation()}
              >
                <div className="mb-2 flex min-w-0 flex-wrap items-center gap-1.5">
                  {host.currentSessionId && host.currentSessionId !== sessionId && (
                    <button
                      type="button"
                      onClick={() =>
                        bindSession({
                          sessionId: host.currentSessionId!,
                          projectId: currentHostSession?.projectId ?? host.currentProjectId,
                          title: currentHostSession?.title || "当前 OpenResearch 对话",
                        })
                      }
                      className="flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-text transition-colors hover:bg-panel"
                    >
                      <Sparkles size={12} className="shrink-0 text-amber-500" />
                      <span className="shrink-0">嵌入当前左侧对话</span>
                      {currentHostSession?.title && (
                        <span className="min-w-0 flex-1 truncate font-normal text-subtext">
                          · {currentHostSession.title}
                        </span>
                      )}
                    </button>
                  )}
                  {editable && (
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => void handleCreateNewChat()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-border px-2.5 py-1 text-xs text-subtext transition-colors hover:border-text/40 hover:bg-surface hover:text-text disabled:opacity-50"
                    >
                      {creating ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                      <span>新建 OpenResearch 对话</span>
                    </button>
                  )}
                  {sessionId && (
                    <button
                      type="button"
                      onClick={() => setPicking(false)}
                      className="ms-auto cursor-pointer rounded px-2 py-1 text-[11px] text-muted hover:bg-surface hover:text-text"
                    >
                      取消
                    </button>
                  )}
                </div>

                <div className="mb-1.5 flex h-7.5 items-center gap-1.5 rounded-md border border-border-variant bg-surface/50 px-2 focus-within:border-border">
                  <Search size={12} className="shrink-0 text-muted" />
                  <input
                    autoFocus
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter" && parsedUrlRef) {
                        e.preventDefault();
                        const match = (allSessionsQuery.data ?? []).find(
                          (s) => s.id === parsedUrlRef.sessionId,
                        );
                        bindSession({
                          sessionId: parsedUrlRef.sessionId,
                          projectId: parsedUrlRef.projectId ?? match?.projectId,
                          title: match?.title ?? `对话 ${parsedUrlRef.sessionId.slice(0, 12)}`,
                        });
                      } else if (e.key === "Escape" && sessionId) {
                        e.preventDefault();
                        setPicking(false);
                      }
                    }}
                    placeholder="搜索历史对话标题 / 项目，或粘贴 OpenResearch 对话链接..."
                    className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
                  />
                  {searchText && (
                    <button
                      type="button"
                      onClick={() => setSearchText("")}
                      className="cursor-pointer text-muted hover:text-text"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>

                {parsedUrlRef && (
                  <button
                    type="button"
                    onClick={() => {
                      const match = (allSessionsQuery.data ?? []).find(
                        (s) => s.id === parsedUrlRef.sessionId,
                      );
                      bindSession({
                        sessionId: parsedUrlRef.sessionId,
                        projectId: parsedUrlRef.projectId ?? match?.projectId,
                        title: match?.title ?? `对话 ${parsedUrlRef.sessionId.slice(0, 12)}`,
                      });
                    }}
                    className="mb-1 flex h-7 w-full cursor-pointer items-center gap-2 rounded-md bg-panel px-2 text-start text-xs text-text hover:opacity-90"
                  >
                    <Link2 size={12} className="shrink-0 text-subtext" />
                    <span className="truncate font-medium">
                      绑定链接对话：{parsedUrlRef.sessionId}
                    </span>
                  </button>
                )}

                <div className="max-h-52 overflow-y-auto [scrollbar-width:thin]">
                  {allSessionsQuery.isLoading ? (
                    <div className="flex items-center gap-1.5 px-2 py-3 text-xs text-muted">
                      <Loader2 size={12} className="animate-spin" />
                      <span>加载 OpenResearch 对话列表...</span>
                    </div>
                  ) : filteredSessions.length === 0 ? (
                    <div className="px-2 py-3 text-center text-xs text-muted">
                      没有匹配的对话，可粘贴链接或点击上方「新建 OpenResearch 对话」
                    </div>
                  ) : (
                    filteredSessions.map((s) => {
                      const pName = projectNameById.get(s.projectId);
                      const isCurrent = s.id === sessionId;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() =>
                            bindSession({
                              sessionId: s.id,
                              projectId: s.projectId,
                              title: s.title || "未命名对话",
                            })
                          }
                          className={`flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs transition-colors ${
                            isCurrent
                              ? "bg-panel font-medium text-text"
                              : "text-subtext hover:bg-surface hover:text-text"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              s.busy ? "animate-pulse bg-emerald-500" : "bg-border"
                            }`}
                          />
                          <span className="min-w-0 flex-1 truncate text-text">
                            {s.title?.trim() || `未命名对话 (${s.id.slice(0, 10)})`}
                          </span>
                          {pName && (
                            <span className="hidden max-w-24 shrink-0 truncate rounded bg-surface px-1.5 py-0.5 text-[10px] text-muted sm:inline">
                              {pName}
                            </span>
                          )}
                          <span className="shrink-0 font-mono text-[10px] text-muted">
                            {shortHarnessLabel(s.harness)}
                          </span>
                          <span className="shrink-0 text-[10px] text-muted">
                            {formatCompactChatTime(s.updatedAt)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : null
          }
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <EmbeddedChatPane
              key={sessionId}
              sessionId={sessionId}
              session={liveSession}
              projectId={effectiveProjectId}
              heightPx={paneRenderHeight}
              fillHeight={fullscreen}
              editable={editable}
              initialBusy={Boolean(liveSession?.busy)}
              composerRef={composerRef}
              onExtractMarkdown={(md) => void handleExtractMarkdown(md)}
              onOpenInMainPane={() => handleOpenSessionInMain(sessionId)}
              onStartSideBranch={handleStartSideBranch}
              onRebind={() => setPicking(true)}
              onMetaChange={setPaneMeta}
            />
          </div>

          {localSideMapOpen && (
            <Suspense fallback={null}>
              <LazyNotesChatMindMap
                rootSessionId={sessionId}
                rootTitle={displayTitle}
                rootBusy={isBusy}
                treeRoots={sideTree.roots}
                totalCount={sideTree.totalCount}
                selectedSideId={selectedSideId}
                heightPx={paneRenderHeight + (editable ? 34 : 0)}
                editable={editable}
                creatingBranch={creatingBranch}
                onSelectSide={setSelectedSideId}
                onCreateBranch={handleStartSideBranch}
                onClose={toggleSideMap}
                onOpenSession={handleOpenSessionInMain}
              />
            </Suspense>
          )}

          {localSideMapOpen && selectedSideSession && (
            <div className="flex w-full min-w-0 shrink-0 flex-col overflow-hidden border-t border-border-variant pt-2 @[600px]/chatembed:w-auto @[600px]/chatembed:min-w-[250px] @[600px]/chatembed:flex-1 @[600px]/chatembed:shrink @[600px]/chatembed:border-s @[600px]/chatembed:border-t-0 @[600px]/chatembed:ps-3 @[600px]/chatembed:pt-0">
              <div className="flex h-7 shrink-0 items-center justify-between border-b border-border-variant/60 pb-1 text-[11px]">
                <span className="min-w-0 flex-1 truncate font-medium text-text" title={selectedSideSession.title ?? undefined}>
                  {selectedSideSession.title?.trim() || "分支对话"}
                </span>
                {editable && (
                  <Tooltip interactive content={m.chat_panel_rename()}>
                    <IconButton
                      size="small"
                      aria-label={m.chat_panel_rename()}
                      onClick={() => workspace.dialogs.showTextDialog({
                        title: m.chat_panel_rename(),
                        description: null,
                        initialValue: selectedSideSession.title ?? "",
                        confirmLabel: m.common_save(),
                        validateInput: (value) => Boolean(value.trim()),
                        onCancel: "close",
                        onConfirm: async (value) => {
                          const title = value.trim();
                          if (title !== selectedSideSession.title?.trim()) {
                            await mutPatchChatSession.runAsHeadlessPromise(workspace, selectedSideSession, { title }, {});
                          }
                        },
                      })}
                    >
                      <Pencil size={13} />
                    </IconButton>
                  </Tooltip>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedSideId(null)}
                  title="关闭分支对话面板"
                  className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-muted hover:bg-surface hover:text-text"
                >
                  <X size={11} />
                </button>
              </div>
              <EmbeddedChatPane
                key={selectedSideSession.id}
                sessionId={selectedSideSession.id}
                session={selectedSideSession}
                projectId={selectedSideSession.projectId || effectiveProjectId}
                heightPx={Math.max(168, paneRenderHeight - 28)}
                fillHeight={fullscreen}
                editable={editable}
                initialBusy={selectedSideSession.busy}
                onExtractMarkdown={(md) => void handleExtractMarkdown(md)}
                onOpenInMainPane={() => handleOpenSessionInMain(selectedSideSession.id)}
                onStartSideBranch={handleStartSideBranch}
              />
            </div>
          )}
        </FolioCapsule>
      );
    },
    toExternalHTML: (props) => {
      const title =
        props.block.props.customTitle ||
        props.block.props.title ||
        props.block.props.sessionId ||
        "OpenResearch 对话";
      const sid = props.block.props.sessionId;
      const pid = props.block.props.projectId;
      const href = pid && sid ? `/projects/${pid}/tasks/${sid}` : undefined;
      return (
        <p data-chat-embed={sid}>
          {href ? <a href={href}>{`💬 OpenResearch 对话：${title}`}</a> : `💬 OpenResearch 对话：${title}`}
        </p>
      );
    },
  },
);
