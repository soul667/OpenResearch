import { CHAT_COMPOSER_DENSITIES, CHAT_THEMES, resolveChatAppearance, type ChatAppearance } from "./chatAppearance";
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
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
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
  ArrowUp,
  Brain,
  CheckCircle2,
  ChevronRight,
  Copy,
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
  Send,
  Sparkles,
  Trash2,
  Wand2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import {
  ChatTranscriptError,
  fmtTokens,
  reasoningFor,
  reconcileServiceTier,
  type ChatMessage,
  type ChatPart,
  type ChatSession,
  type ContextUsage,
  type HarnessId,
} from "../api";
import { copyToClipboard } from "../clipboard";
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
  appendChatAssistantOutput,
  buildSideChatTree,
  CHAT_PANE_LIMITS,
  extractLatestAssistantMarkdown,
  extractMessageAnnotations,
  extractMessageText,
  extractOpenResearchChatRef,
  formatCompactChatTime,
  normalizeChatPaneLayout,
  parseChatAssistantOutputs,
  resolveChatPaneWidths,
  serializeChatAssistantOutputs,
  type ChatAssistantOutput,
} from "./chatEmbedHelpers";
const LazyNotesChatMindMap = lazy(() =>
  import("./NotesChatMindMap").then((mod) => ({ default: mod.NotesChatMindMap })),
);
import { NotesHostContext, type NotesHostContextValue } from "./NotesContext";
import { FolioCapsule, useCapsulePinActions, type FolioAssistantSectionId } from "./FolioCapsule";
import {
  buildChatWidgetContextSnapshot,
  CHAT_DISPATCH_QUEUE_LIMIT,
  CHAT_ORCHESTRATOR_PRESETS,
  enqueueChatDispatchPrompt,
  filterOutAssistantSessions,
  flattenSideTreeForContext,
  isChatOrchestratorContextAnnotation,
  moveChatDispatchPrompt,
  parseChatDispatchQueue,
  popNextMainDispatchPrompt,
  removeChatDispatchPrompt,
  shouldSyncChatWidgetContext,
  type ChatDispatchQueueItem,
  type ChatDispatchTarget,
  type ChatOrchestratorBranchSummary,
  type ChatWidgetContextSnapshot,
} from "./chatAssistantModel";
import { CapsuleIconButton, InlineRenameInput } from "./NotesUiPrimitives";
import { startSymmetricalResize } from "./resizeHelpers";
import { fmtClock } from "../i18n";
import { isOpenCodeGoModel, type OpenCodeGoQuotaWindow } from "./openCodeGoQuota";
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

interface DraftPatch {
  seq: number;
  text: string;
  mode?: "replace" | "append";
}

type BuildTurnAnnotations = () => Promise<Array<{ text: string }>> | Array<{ text: string }>;
type AssistantReplyAction = "fill-main" | "send-main" | "new-branch" | "queue-main";
type DispatchAssistantReply = (markdown: string, action: AssistantReplyAction) => void;

interface EmbeddedPaneMeta {
  messageCount: number;
  latestAssistantMd: string | null;
  busy: boolean;
}

const EMPTY_PANE_META: EmbeddedPaneMeta = { messageCount: 0, latestAssistantMd: null, busy: false };
const COPILOT_SESSION_TITLE_PREFIX = "副驾调度 · ";

const COPILOT_REPLY_ACTIONS = [
  { id: "fill-main", label: "填入主输入框", icon: Pencil },
  { id: "send-main", label: "派发主对话", icon: Send },
  { id: "new-branch", label: "派生新分支", icon: GitBranch },
  { id: "queue-main", label: "入队待发", icon: Plus },
] as const;

const DECK_BUTTON_CLASS = "inline-flex min-h-6 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border border-border-variant px-1.5 text-2xs text-subtext hover:bg-surface hover:text-text disabled:pointer-events-none disabled:opacity-45";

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
  const isOpenCodeGo = workspace.url("/api/usage") === "/api/usage" && isOpenCodeGoModel(harness, model);
  const openCodeGoQuery = useQuery({
    queryKey: workspace.workspaceKey("notes-opencode-go-usage"),
    enabled: isOpenCodeGo,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const response = await workspace.request("/__notes/opencode-go-usage", { cache: "no-store", signal });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return [];
      const { windows } = (await response.json()) as { windows: OpenCodeGoQuotaWindow[] };
      return windows;
    },
  });
  const openCodeGoWindows = openCodeGoQuery.isError ? [] : openCodeGoQuery.data ?? [];
  const primaryGoWindow = openCodeGoWindows[0];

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

  const badgeLabel = isOpenCodeGo ? "OpenCode Go" : shortHarnessLabel(harness);
  const openCodeGoLabel = m.usage_window_model({ model: "OpenCode Go", window: m.usage_window_limit() });
  const effectiveQuotaPct = primaryGoWindow?.remainingPercent ?? low?.remainingPercent ?? agyLow?.remainingPercent ?? null;

  const otherQuotaText = low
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

  const quotaText = isOpenCodeGo
    ? primaryGoWindow
      ? `${badgeLabel} ${fmtPercent(primaryGoWindow.remainingPercent)}`
      : openCodeGoLabel
    : otherQuotaText;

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

  const triggerTooltip = isOpenCodeGo
    ? `${openCodeGoLabel} · DX Board`
    : low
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
            if (isOpenCodeGo) void openCodeGoQuery.refetch();
          }
        }}
      >
        <Popover.Trigger
          type="button"
          data-embed-quota-trigger
          title={triggerTooltip}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border-variant/75 bg-background/80 px-1.5 text-2xs tabular-nums transition-colors hover:border-border hover:bg-surface"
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
                      <span className="tabular-nums text-2xs text-subtext">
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
                          className="inline-flex h-5 cursor-pointer items-center rounded border border-border bg-surface px-1.5 text-2xs font-medium text-text transition-colors hover:bg-panel"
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

              {isOpenCodeGo ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-text">{openCodeGoLabel}</span>
                    <span className="text-2xs text-muted">DX Board</span>
                  </div>
                  {openCodeGoWindows.length ? (
                    openCodeGoWindows.map((window) => {
                      const reset = window.resetTime
                        ? m.usage_resets({ date: fmtClock(Date.parse(window.resetTime)) })
                        : null;
                      const label = window.id === "rolling"
                        ? m.usage_window_hours({ count: 5 })
                        : window.id === "weekly"
                          ? m.usage_window_weekly()
                          : m.usage_window_monthly();
                      return (
                        <div key={window.id} className="flex items-baseline justify-between gap-2">
                          <span>{label}</span>
                          <span className="flex items-baseline gap-1.5 tabular-nums">
                            {reset && <span className="text-2xs text-muted">{reset}</span>}
                            <span className={`font-medium ${leftTone(window.remainingPercent).text}`}>
                              {fmtPercent(window.remainingPercent)}
                            </span>
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <span className="text-muted">
                      {openCodeGoQuery.isFetching ? m.usage_reading_plans() : m.usage_plan_unread({ plan: "DX Board" })}
                    </span>
                  )}
                </div>
              ) : matchedPlan ? (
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
                      className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 text-2xs text-subtext transition-colors hover:bg-surface hover:text-text disabled:opacity-45"
                    >
                      <RefreshCw
                        size={10.5}
                        className={refreshingAgy || agyUsageQuery.isFetching ? "motion-safe:animate-spin" : ""}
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
                              <span className="text-2xs font-medium text-subtext">
                                {formatAgyGroupLabel(group.name)}
                              </span>
                              {isCurrentGroup && (
                                <span className="rounded bg-surface px-1.5 py-0.5 text-2xs font-medium text-text">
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
                                    <div className="flex items-baseline justify-between gap-2 text-2xs">
                                      <span className="text-text">
                                        {formatAgyBucketLabel(bucket.window, bucket.name)}
                                      </span>
                                      <span className="flex items-baseline gap-1.5 tabular-nums">
                                        {countdown && (
                                          <span className="text-2xs text-muted">{countdown}</span>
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
                    <div className="flex items-center gap-1.5 py-1 text-2xs text-subtext">
                      <Loader2 size={11} className="motion-safe:animate-spin" />
                      <span>正在读取 Antigravity 实时额度…</span>
                    </div>
                  ) : (
                    <div className="text-2xs text-muted">
                      {agyUsageQuery.data?.error || "暂未读取到 Antigravity 额度，点击右上角刷新重试。"}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-text">{badgeLabel} 用量</span>
                  <span className="tabular-nums text-2xs text-subtext">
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
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded py-0.5 text-xs text-muted transition-colors hover:text-subtext"
      >
        <ChevronRight size={11} className={`shrink-0 motion-safe:transition-transform ${open ? "rotate-90" : ""}`} />
        <Brain size={11} className="shrink-0 opacity-75" />
        <span className="truncate">思考 · {combined.length} 字</span>
      </button>
      {open && (
        <div className="mt-1 max-h-44 overflow-y-auto border-s border-border-variant ps-2.5 py-1 font-mono text-2xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-subtext">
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
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded py-0.5 text-xs text-muted transition-colors hover:text-subtext"
      >
        <ChevronRight size={11} className={`shrink-0 motion-safe:transition-transform ${open ? "rotate-90" : ""}`} />
        {running ? (
          <Loader2 size={11} className="shrink-0 motion-safe:animate-spin text-accent-green" />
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
        <div className="mt-1 flex max-h-52 flex-col gap-1 overflow-y-auto border-s border-border-variant ps-2.5 py-1 text-2xs [scrollbar-width:thin]">
          {displayed.map((p) => {
            const st = p.state?.status;
            return (
              <div key={p.id} className="flex min-w-0 items-start gap-1.5 text-subtext">
                {st === "running" ? (
                  <Loader2 size={11} className="mt-0.5 shrink-0 motion-safe:animate-spin text-accent-green" />
                ) : st === "error" || p.state?.error ? (
                  <XCircle size={11} className="mt-0.5 shrink-0 text-accent-red" />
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
              className="mt-1 cursor-pointer self-start rounded px-1.5 py-0.5 text-2xs text-subtext hover:bg-surface hover:text-text"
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
  const hasOrchestratorContext = annotations.some((ann) => isChatOrchestratorContextAnnotation(ann.text));
  return (
    <div className="mb-1 flex max-w-full flex-col items-end">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/80 px-2 py-0.5 text-2xs text-subtext transition-colors hover:border-border hover:text-text"
      >
        <MessageSquareQuote size={11} className="shrink-0 text-accent-amber" />
        <span className="truncate">
          {hasOrchestratorContext
            ? "全局调度上下文快照"
            : annotations.length === 1
              ? `划线引用：${annotations[0].text.replace(/\s+/g, " ").slice(0, 32)}${annotations[0].text.length > 32 ? "…" : ""}`
              : `引用了 ${annotations.length} 处划线文本`}
        </span>
        <ChevronRight size={10} className={`shrink-0 motion-safe:transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 flex max-h-60 max-w-full flex-col gap-1.5 overflow-y-auto overscroll-contain rounded-md border border-border bg-background p-2 text-start text-xs shadow-hairline">
          {annotations.map((ann, idx) => (
            <div
              key={ann.id}
              className="min-w-0 border-s-2 border-accent-amber/60 ps-2 text-xs text-subtext"
            >
              <div className="mb-0.5 text-2xs text-muted">
                {isChatOrchestratorContextAnnotation(ann.text) ? "调度上下文" : `划线 #${idx + 1}`}
              </div>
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
              <GitBranch size={12} className="text-accent-blue" />
              <span>从划选内容开侧边分支</span>
            </>
          ) : (
            <>
              <MessageSquareQuote size={12} className="text-accent-amber" />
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
        <div className="line-clamp-2 border-s-2 border-accent-amber/75 ps-2 text-2xs leading-relaxed text-subtext">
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
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/70 px-2 text-2xs text-subtext transition-colors hover:border-border hover:text-text"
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
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border border-border-variant bg-surface/70 px-2 text-2xs text-subtext transition-colors hover:border-border hover:text-text disabled:opacity-50"
              >
                {submitting === "branch" ? (
                  <Loader2 size={11} className="motion-safe:animate-spin" />
                ) : (
                  <GitBranch size={11} className="text-accent-blue" />
                )}
                <span>分支追问</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => (isBranchDefault ? void submitBranch() : void submitComment())}
            className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md bg-text px-2.5 text-2xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 size={11} className="motion-safe:animate-spin" />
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
  composerDensity = "standard",
  externalDraftPatch,
  onExternalDraftApplied,
  onBuildTurnAnnotations,
  onTurnSendError,
  onRemoveAnnotation,
  onClearAnnotations,
  onSent,
  onTurnStart,
  onInterrupt,
}: {
  sessionId: string;
  session?: ChatSession | null;
  onEnsureSession?: (preferredSelection?: ModelSelection | null) => Promise<EnsuredChatSession>;
  isBusy: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  annotations: readonly PendingEmbedAnnotation[];
  quotedExcerpt?: string | null;
  onClearQuotedExcerpt?: () => void;
  composerPlaceholder?: string;
  composerDensity?: ChatAppearance["composerDensity"];
  externalDraftPatch?: DraftPatch | null;
  onExternalDraftApplied?: (seq: number) => void;
  onBuildTurnAnnotations?: BuildTurnAnnotations;
  onTurnSendError?: () => void;
  onRemoveAnnotation: (id: string) => void;
  onClearAnnotations: () => void;
  onSent: () => void;
  onTurnStart: () => () => void;
  onInterrupt: () => void;
}) {
  const workspace = useWorkspace();
  const [draft, setDraft] = useState("");
  const lastAppliedDraftSeq = useRef(0);
  const [sending, setSending] = useState(false);
  const [switchingAgent, setSwitchingAgent] = useState(false);
  const [annotationsExpanded, setAnnotationsExpanded] = useState(true);
  const [modelOverride, setModelOverride] = useState<Partial<ModelSelection>>({});
  const prevSessionIdRef = useRef(sessionId);

  useEffect(() => {
    if (prevSessionIdRef.current && prevSessionIdRef.current !== sessionId) {
      setModelOverride({});
    }
    prevSessionIdRef.current = sessionId;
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

  const minInputHeight = composerDensity === "compact" ? 20 : 26;
  const syncTextareaHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minInputHeight), 112)}px`;
  }, [inputRef, minInputHeight]);

  useEffect(() => {
    if (!draft) {
      const el = inputRef.current;
      if (el) el.style.height = `${minInputHeight}px`;
    }
  }, [draft, inputRef, minInputHeight]);

  useLayoutEffect(() => {
    if (!externalDraftPatch || externalDraftPatch.seq <= 0 || externalDraftPatch.seq === lastAppliedDraftSeq.current) return;
    const { seq, text, mode } = externalDraftPatch;
    lastAppliedDraftSeq.current = seq;
    setDraft((prev) => mode === "append" && prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text);
    onExternalDraftApplied?.(seq);
    requestAnimationFrame(() => {
      syncTextareaHeight();
      inputRef.current?.focus();
    });
  }, [externalDraftPatch, inputRef, onExternalDraftApplied, syncTextareaHeight]);

  const handleSend = useCallback(async () => {
    const rawText = draft.trim();
    if ((!rawText && !hasAttachment) || (!sessionId && !onEnsureSession) || isBusy || sending || switchingAgent) {
      return;
    }
    setSending(true);
    const markTurnAccepted = onTurnStart();
    try {
      let targetSid = sessionId;
      let contextPreamble: string | undefined;
      if (!targetSid && onEnsureSession) {
        const ensured = await onEnsureSession(effectiveSelection);
        targetSid = ensured.sessionId;
        contextPreamble = ensured.contextPreamble;
      }
      if (!targetSid) return;

      const wireList: Array<{ text: string }> = [];
      if (contextPreamble?.trim()) wireList.push({ text: contextPreamble.trim() });
      wireList.push(...(await onBuildTurnAnnotations?.() ?? []));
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

      const sent = await workspace.api.sendChatMessage(
        targetSid,
        messageText,
        turnOpts,
        undefined,
        wireAnnotations,
      );
      if (!sent.ok) throw new Error("未能发送对话消息");
      setDraft((current) => current === draft ? "" : current);
      onClearAnnotations();
      onClearQuotedExcerpt?.();
      if (sent.turn?.turnId && !sent.turn.queued && !sent.turn.existing) markTurnAccepted();
      onSent();
      void workspace.queries.refreshChatMessages(targetSid).catch(() => {});
    } catch (err) {
      onTurnSendError?.();
      showAlert(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  }, [
    annotations,
    draft,
    effectiveSelection,
    hasAttachment,
    isBusy,
    onBuildTurnAnnotations,
    onClearAnnotations,
    onClearQuotedExcerpt,
    onEnsureSession,
    onSent,
    onTurnSendError,
    onTurnStart,
    quotedExcerpt,
    sending,
    sessionId,
    switchingAgent,
    workspace.api,
    workspace.queries,
  ]);

  return (
    <div
      data-chat-composer-density={composerDensity}
      className="orx-academic-composer group/composer mt-1.5 flex min-w-0 shrink-0 flex-col rounded-xl border border-border-variant/90 bg-surface/30 px-3 pt-2.5 pb-2 shadow-2xs transition-colors focus-within:border-border focus-within:bg-background data-[chat-composer-density=compact]:px-2 data-[chat-composer-density=compact]:py-1"
      onKeyDown={(e) => e.stopPropagation()}
    >
      {quotedExcerpt && (
        <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border-s-2 border-accent-amber/75 bg-surface/70 px-2.5 py-1.5 text-xs text-subtext">
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 text-2xs font-medium text-muted">引用原文片段</div>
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
          <div className="flex items-center justify-between gap-2 text-2xs">
            <button
              type="button"
              onClick={() => setAnnotationsExpanded((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 font-medium text-text hover:opacity-85"
            >
              <MessageSquareQuote size={12} className="text-subtext" />
              <span>已暂存划线 {annotations.length} 处</span>
              <ChevronRight
                size={11}
                className={`text-muted motion-safe:transition-transform ${annotationsExpanded ? "rotate-90" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClearAnnotations}
              className="cursor-pointer rounded px-1.5 py-0.5 text-2xs text-muted hover:bg-panel hover:text-text"
            >
              清空
            </button>
          </div>
          {annotationsExpanded && (
            <div className="mt-1 flex max-h-24 flex-col gap-1 overflow-y-auto [scrollbar-width:thin]">
              {annotations.map((ann, idx) => (
                <div
                  key={ann.id}
                  className="flex min-w-0 items-start gap-1.5 border-s-2 border-border-strong ps-2 py-0.5 text-2xs"
                >
                  <span className="shrink-0 font-mono text-2xs text-muted">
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
        className="orx-ghost-input max-h-28 w-full resize-none text-menu leading-relaxed text-text placeholder:text-muted/70"
      />

      <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2 border-t border-border-variant/50 pt-1.5 group-data-[chat-composer-density=compact]/composer:mt-0.5 group-data-[chat-composer-density=compact]/composer:gap-1 group-data-[chat-composer-density=compact]/composer:pt-0.5">
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {effectiveSelection && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="flex shrink-0 items-center [&_button.composer-pill]:h-6 [&_button.composer-pill]:px-1.5 [&_button.composer-pill]:text-2xs"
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
              {sending ? <Loader2 size={14} className="motion-safe:animate-spin" /> : <CornerDownLeft size={15} />}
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
  onDispatchAssistantReply,
}: {
  message: ChatMessage;
  projectId: string;
  sessionId: string;
  streaming: boolean;
  editable: boolean;
  onExtract: (markdown: string) => void;
  onOpenFile?: OpenFile;
  onDispatchAssistantReply?: DispatchAssistantReply;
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
          <div className="min-w-0 max-w-[86%] rounded-2xl bg-surface/75 px-3 py-1.5 text-menu leading-relaxed text-text">
            {cleanUserText && <div className="whitespace-pre-wrap wrap-anywhere">{cleanUserText}</div>}
            {imageCount > 0 && (
              <div className="mt-1 inline-flex items-center gap-1 rounded bg-background/80 px-1.5 py-0.5 text-2xs text-subtext">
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
      {editable && combinedText && !onDispatchAssistantReply && (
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
        <div className="orx-chat-embed-md min-w-0 max-w-full select-text overflow-x-hidden text-menu leading-relaxed">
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
        <div className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md border border-accent-amber/35 bg-accent-amber-subtle px-2.5 py-1 text-2xs text-ink-amber">
          <AlertTriangle size={12} className="shrink-0" />
          <span className="truncate">等待交互确认，请点右上角「主栏」处理</span>
        </div>
      )}
      {message.role === "assistant" && editable && combinedText && onDispatchAssistantReply && (
        <div
          data-copilot-reply-actions
          role="group"
          aria-label="副驾回复操作"
          className="mt-1.5 flex flex-wrap gap-1 border-t border-border-variant pt-1.5"
        >
          {COPILOT_REPLY_ACTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-copilot-dispatch={id}
              className={DECK_BUTTON_CLASS}
              onClick={() => onDispatchAssistantReply(combinedText, id)}
            >
              <Icon size={11} aria-hidden />
              {label}
            </button>
          ))}
          <button type="button" className={DECK_BUTTON_CLASS} onClick={() => onExtract(combinedText)}>
            <ArrowDownToLine size={11} aria-hidden />
            摘录到笔记
          </button>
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
  composerDensity = "standard",
  externalDraftPatch,
  onExternalDraftApplied,
  onBuildTurnAnnotations,
  onTurnSendError,
  onDispatchAssistantReply,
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
  onEnsureSession?: (preferredSelection?: ModelSelection | null) => Promise<EnsuredChatSession>;
  quickPrompts?: readonly string[];
  emptyHint?: string;
  quotedExcerpt?: string | null;
  onClearQuotedExcerpt?: () => void;
  composerPlaceholder?: string;
  composerDensity?: ChatAppearance["composerDensity"];
  contextBadge?: string;
  distillLabel?: string;
  externalDraftPatch?: DraftPatch | null;
  onExternalDraftApplied?: (seq: number) => void;
  onBuildTurnAnnotations?: BuildTurnAnnotations;
  onTurnSendError?: () => void;
  onDispatchAssistantReply?: DispatchAssistantReply;
  onExtractMarkdown: (md: string) => void;
  onOpenInMainPane?: () => void;
  onStartSideBranch?: (parentSessionId: string, excerpt?: string, question?: string) => Promise<void | boolean>;
  onRebind?: () => void;
  onMetaChange?: (meta: EmbeddedPaneMeta) => void;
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
  const [pendingAnnotations, setPendingAnnotations] = useState<PendingEmbedAnnotation[]>([]);
  const [liveBusy, setLiveBusy] = useState<boolean | null>(null);
  const busyRevisionRef = useRef(0);
  const prepareTurn = useCallback(() => {
    const revision = busyRevisionRef.current;
    return () => {
      if (busyRevisionRef.current === revision) setLiveBusy(true);
    };
  }, []);

  const handleQuickPrompt = useCallback(
    async (promptText: string) => {
      if (sendingQuick || (!sessionId && !onEnsureSession)) return;
      setSendingQuick(true);
      const markTurnAccepted = prepareTurn();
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
        wireList.push(...(await onBuildTurnAnnotations?.() ?? []));
        if (quotedExcerpt?.trim()) wireList.push({ text: quotedExcerpt.trim() });
        wireList.push(...pendingAnnotations.map(({ text }) => ({ text })));
        const sent = await workspace.api.sendChatMessage(
          targetSid,
          promptText,
          {},
          undefined,
          wireList.length > 0 ? wireList : undefined,
        );
        if (!sent.ok) throw new Error("未能发送对话消息");
        onClearQuotedExcerpt?.();
        setPendingAnnotations([]);
        stickBottomRef.current = true;
        setAtBottom(true);
        if (sent.turn?.turnId && !sent.turn.queued && !sent.turn.existing) markTurnAccepted();
        void workspace.queries.refreshChatMessages(targetSid).catch(() => {});
      } catch (err) {
        onTurnSendError?.();
        showAlert(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setSendingQuick(false);
      }
    },
    [
      onBuildTurnAnnotations,
      onClearQuotedExcerpt,
      onEnsureSession,
      onTurnSendError,
      pendingAnnotations,
      prepareTurn,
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
  const [liveSessionOverride, setLiveSessionOverride] = useState<ChatSession | null>(null);
  const [atBottom, setAtBottom] = useState(true);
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

  const isBusy = liveBusy ?? (initialBusy || Boolean(effectiveSession?.busy));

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
        busyRevisionRef.current += 1;
        setLiveBusy(event.busy);
      } else if (event.type === "session" && event.session.id === sessionId) {
        busyRevisionRef.current += 1;
        setLiveBusy(event.session.busy);
        setLiveSessionOverride(event.session);
      } else if (event.type === "reconnected") {
        busyRevisionRef.current += 1;
        setLiveBusy(null);
        setLiveSessionOverride(null);
      }
    });
  }, [sessionId, workspace.events]);

  const msgQuery = useQuery({
    ...workspace.queries.getChatMessagesQuery(sessionId),
    enabled: Boolean(sessionId),
  });

  const transcriptStatus = msgQuery.error instanceof ChatTranscriptError ? msgQuery.error.status : null;
  const transcriptError = sessionId && msgQuery.isError
    ? transcriptStatus === 401 ? "登录已失效，请重新登录后读取对话。"
      : transcriptStatus === 403 ? "当前登录没有权限读取此对话。"
      : transcriptStatus === 404 ? "服务器找不到此对话。"
      : "暂时无法读取对话，请重试。"
    : null;
  const { refetch: refetchTranscript } = msgQuery;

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
      const markTurnAccepted = prepareTurn();
      try {
        const sent = await workspace.api.sendChatMessage(sessionId, msgText, {}, undefined, [
          ...(await onBuildTurnAnnotations?.() ?? []),
          { text: commentDialog.text },
        ]);
        if (!sent.ok) throw new Error("未能发送对话消息");
        setCommentDialog(null);
        stickBottomRef.current = true;
        if (sent.turn?.turnId && !sent.turn.queued && !sent.turn.existing) markTurnAccepted();
        void workspace.queries.refreshChatMessages(sessionId).catch(() => {});
      } catch (err) {
        onTurnSendError?.();
        showAlert(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [commentDialog, onBuildTurnAnnotations, onTurnSendError, prepareTurn, sessionId, workspace.api, workspace.queries],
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
            {transcriptError && (
              <div role="status" className="flex flex-wrap items-center justify-center gap-2 rounded-md border border-border bg-surface px-2.5 py-2 text-xs text-subtext">
                <span>{transcriptError}</span>
                {transcriptStatus === 401 && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="cursor-pointer rounded-md px-2 py-1 text-text hover:bg-panel"
                  >
                    重新登录
                  </button>
                )}
                <button
                  type="button"
                  disabled={msgQuery.isFetching}
                  onClick={() => void refetchTranscript()}
                  className="cursor-pointer rounded-md px-2 py-1 text-text hover:bg-panel disabled:opacity-50"
                >
                  重试读取
                </button>
                {transcriptStatus === 404 && editable && onRebind && (
                  <button
                    type="button"
                    onClick={onRebind}
                    className="cursor-pointer rounded-md px-2 py-1 text-text hover:bg-panel"
                  >
                    重新选择对话
                  </button>
                )}
              </div>
            )}
            {sessionId && msgQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
                <Loader2 size={14} className="motion-safe:animate-spin" />
                <span>加载对话记录...</span>
              </div>
            ) : transcriptError && messages.length === 0 ? null : messages.length === 0 ? (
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
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-variant bg-surface/55 px-3 py-1 text-xs text-subtext transition-colors hover:border-border hover:bg-surface hover:text-text disabled:opacity-50"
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
                      className="cursor-pointer rounded-full border border-border-variant bg-surface px-2.5 py-0.5 text-2xs text-subtext transition-colors hover:border-border hover:text-text"
                    >
                      加载更早 {Math.min(12, hiddenCount)} 条（剩余 {hiddenCount} 条）
                    </button>
                    {onOpenInMainPane && (
                      <button
                        type="button"
                        onClick={onOpenInMainPane}
                        className="cursor-pointer rounded-full px-2 py-0.5 text-2xs text-muted hover:bg-surface hover:text-text"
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
                    onDispatchAssistantReply={onDispatchAssistantReply}
                  />
                ))}
                {isBusy && (
                  <div className="flex items-center gap-1.5 px-1 text-2xs text-muted">
                    <Loader2 size={11} className="motion-safe:animate-spin text-accent-green" />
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
            className="absolute end-3 bottom-2 z-20 inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-background/95 px-2.5 py-1 text-2xs text-subtext shadow-md backdrop-blur-xs transition-colors hover:bg-surface hover:text-text"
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
              <MessageSquareQuote size={12} className="shrink-0 text-accent-amber" />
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
                  <GitBranch size={12} className="shrink-0 text-accent-blue" />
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
          composerDensity={composerDensity}
          externalDraftPatch={externalDraftPatch}
          onExternalDraftApplied={onExternalDraftApplied}
          onBuildTurnAnnotations={onBuildTurnAnnotations}
          onTurnSendError={onTurnSendError}
          onRemoveAnnotation={handleRemoveAnnotation}
          onClearAnnotations={handleClearAnnotations}
          onSent={handleComposerSent}
          onTurnStart={prepareTurn}
          onInterrupt={() => void handleInterrupt()}
        />
      )}
    </div>
  );
});

function selectCopilotReply(transcript: { messages: ChatMessage[]; activeLeafId: string | null }) {
  const messages = activePath(transcript.messages, transcript.activeLeafId);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant") continue;
    const markdown = extractMessageText(message.parts);
    if (markdown) return { id: message.id, markdown };
  }
  return null;
}

function ChatOrchestrationDeck({
  title,
  model,
  mainBusy,
  messageCount,
  branches,
  notes,
  outputCount,
  queue,
  autoDispatch,
  latestCopilotReply,
  editable,
  copilotUnavailable,
  dispatching,
  onOpenBranch,
  onRunPreset,
  onEnqueue,
  onToggleAuto,
  onMove,
  onDispatch,
  onFill,
  onRemove,
}: {
  title: string;
  model?: string | null;
  mainBusy: boolean;
  messageCount: number;
  branches: readonly ChatOrchestratorBranchSummary[];
  notes: string;
  outputCount: number;
  queue: readonly ChatDispatchQueueItem[];
  autoDispatch: boolean;
  latestCopilotReply: string | null;
  editable: boolean;
  copilotUnavailable: boolean;
  dispatching: boolean;
  onOpenBranch: (id: string) => void;
  onRunPreset: (prompt: string) => void;
  onEnqueue: (text: string, target: ChatDispatchTarget) => boolean;
  onToggleAuto: () => void;
  onMove: (id: string, direction: "up" | "down") => void;
  onDispatch: (item: ChatDispatchQueueItem) => void;
  onFill: (text: string) => void;
  onRemove: (id: string) => void;
}) {
  const [queueDraft, setQueueDraft] = useState("");
  const [queueTarget, setQueueTarget] = useState<ChatDispatchTarget>("main");
  const visibleBranches = branches.slice(0, 4);
  if (!visibleBranches.some((branch) => branch.selected)) {
    const selected = branches.find((branch) => branch.selected);
    if (selected) visibleBranches[3] = selected;
  }
  const addDraft = () => {
    if (onEnqueue(queueDraft, queueTarget)) setQueueDraft("");
  };
  return (
    <div className="flex min-w-0 flex-col gap-2 text-xs text-subtext">
      <section
        data-orchestrator-radar
        aria-label="组件上下文雷达"
        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border-variant bg-surface/45 p-2.5"
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h3 className="font-medium text-text">上下文雷达</h3>
          <span className={mainBusy ? "text-ink-green" : "text-muted"}>{mainBusy ? "运行中" : "空闲"}</span>
        </div>
        <div className="min-w-0">
          <div className="truncate font-medium text-text" title={title}>主对话 · {title}</div>
          <div className="mt-0.5 truncate text-2xs text-muted" title={model ?? undefined}>
            {model || "默认模型"} · {messageCount} 条消息
          </div>
        </div>
        <div>
          <div>{branches.length} 个导图分支</div>
          {visibleBranches.length > 0 && (
            <div className="mt-1 flex min-w-0 flex-wrap gap-1">
              {visibleBranches.map((branch) => (
                <button
                  key={branch.id}
                  type="button"
                  aria-pressed={Boolean(branch.selected)}
                  title={branch.title}
                  className={`${DECK_BUTTON_CLASS} max-w-full shrink aria-pressed:border-accent-blue-border aria-pressed:bg-accent-blue-subtle`}
                  onClick={() => onOpenBranch(branch.id)}
                >
                  <GitBranch size={11} className={branch.busy ? "shrink-0 text-ink-green" : "shrink-0"} aria-hidden />
                  <span className="truncate">{branch.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="border-t border-border-variant pt-1.5 text-2xs text-muted">
          速记 {notes.trim().length} 字 · 收藏 {outputCount} 条
        </div>
      </section>

      {editable && (
        <section aria-label="调度预设" className="flex flex-col gap-1.5">
          <h3 className="font-medium text-text">调度预设</h3>
          <div className="flex flex-wrap gap-1">
            {CHAT_ORCHESTRATOR_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-orchestrator-preset={preset.id}
                title={preset.shortHint}
                disabled={copilotUnavailable}
                className={`${DECK_BUTTON_CLASS} bg-surface/45`}
                onClick={() => onRunPreset(preset.prompt)}
              >
                <Sparkles size={10} aria-hidden />
                {preset.label}
              </button>
            ))}
          </div>
        </section>
      )}

      <section
        data-orchestrator-queue
        aria-label="待发调度队列"
        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border-variant p-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h3 className="font-medium text-text">待发队列 · {queue.length}</h3>
          {editable && (
            <button
              type="button"
              data-queue-auto-toggle
              aria-pressed={autoDispatch}
              className={`${DECK_BUTTON_CLASS} aria-pressed:border-accent-blue-border aria-pressed:bg-accent-blue-subtle`}
              onClick={onToggleAuto}
            >
              {autoDispatch && <CheckCircle2 size={11} aria-hidden />}
              主对话空闲时自动派发
            </button>
          )}
        </div>
        {editable && (
          <>
            <textarea
              rows={2}
              aria-label="添加待发调度指令"
              placeholder="输入下一条调度指令…"
              value={queueDraft}
              onChange={(event) => setQueueDraft(event.currentTarget.value)}
              className="w-full resize-y rounded-md border border-border-variant bg-surface/45 px-2 py-1.5 text-xs text-text placeholder:text-muted focus:border-border"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <div role="group" aria-label="派发目标" className="flex gap-1">
                {(["main", "branch"] as const).map((target) => (
                  <button
                    key={target}
                    type="button"
                    aria-pressed={queueTarget === target}
                    className={`${DECK_BUTTON_CLASS} aria-pressed:bg-surface aria-pressed:text-text`}
                    onClick={() => setQueueTarget(target)}
                  >
                    {target === "main" ? "主对话" : "新分支"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-queue-add
                className={`${DECK_BUTTON_CLASS} bg-surface-bright text-text`}
                onClick={addDraft}
                disabled={!queueDraft.trim() || queue.length >= CHAT_DISPATCH_QUEUE_LIMIT}
              >
                <Plus size={11} aria-hidden />
                添加
              </button>
              {latestCopilotReply && (
                <button
                  type="button"
                  className={DECK_BUTTON_CLASS}
                  disabled={queue.length >= CHAT_DISPATCH_QUEUE_LIMIT}
                  onClick={() => onEnqueue(latestCopilotReply, queueTarget)}
                >
                  把副驾最新回复入队
                </button>
              )}
            </div>
          </>
        )}
        {queue.length === 0 ? (
          <p className="text-2xs text-muted">还没有待发指令</p>
        ) : (
          <ol className="flex min-w-0 flex-col gap-1.5">
            {queue.map((item, index) => (
              <li key={item.id} className="min-w-0 rounded-md border border-border-variant bg-surface/35 p-2">
                <div className="mb-1 text-2xs text-muted">{index + 1} · {item.target === "main" ? "主对话" : "新分支"}</div>
                <details className="min-w-0">
                  <summary className="cursor-pointer truncate text-text" title={item.text}>
                    {item.text.split("\n", 1)[0]}
                  </summary>
                  <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap wrap-anywhere">{item.text}</p>
                </details>
                {editable && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <button
                      type="button"
                      aria-label="上移指令"
                      disabled={dispatching || index === 0}
                      className={DECK_BUTTON_CLASS}
                      onClick={() => onMove(item.id, "up")}
                    >
                      <ArrowUp size={11} aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label="下移指令"
                      disabled={dispatching || index === queue.length - 1}
                      className={DECK_BUTTON_CLASS}
                      onClick={() => onMove(item.id, "down")}
                    >
                      <ArrowDown size={11} aria-hidden />
                    </button>
                    <button
                      type="button"
                      data-queue-send-now={item.id}
                      disabled={dispatching || (mainBusy && item.target === "main")}
                      className={DECK_BUTTON_CLASS}
                      onClick={() => onDispatch(item)}
                    >
                      立即派发
                    </button>
                    <button type="button" className={DECK_BUTTON_CLASS} onClick={() => onFill(item.text)}>
                      填入主框
                    </button>
                    <button
                      type="button"
                      aria-label="删除待发指令"
                      disabled={dispatching}
                      className={DECK_BUTTON_CLASS}
                      onClick={() => onRemove(item.id)}
                    >
                      <Trash2 size={11} aria-hidden />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

const NEW_CHAT_HEADER_BUTTON_PROMPT = [
  "请为 Noted 的 Chat 组件新增顶部按钮。",
  "按钮名称：[填写名称]。点击行为：[填写预期操作]。",
  "在 ui/src/notes/NotesChatEmbed.tsx 的 headerActions 接入。通用按钮放到 FolioCapsule。复用 CapsuleIconButton（24×24 px）和 13 px Lucide 图标，用 Paraglide 提供可访问名称与提示，切换型按钮提供 aria-pressed。",
  "为按钮添加稳定的显示属性和兼容旧笔记的默认值，登记到 CHAT_HEADER_BUTTONS，让「更多」中的开关按 Chat 块保存。保留「更多」入口。",
  "用隔离笔记验证按钮点击、隐藏与恢复、刷新后记住设置，再运行 UI 类型检查。记录已验证和未验证项。",
].join("\n");

const CHAT_HEADER_BUTTONS = [
  ["showSideMapButton", "侧边对话导图"],
  ["showOpenBlockTabButton", "在独立标签页打开"],
  ["showFloatButton", "置为悬浮组件"],
  ["showFullscreenButton", "全屏展开"],
  ["showPinButton", "固定工具栏"],
] as const;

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
      showSideMapButton: { default: true },
      showOpenBlockTabButton: { default: true },
      showFloatButton: { default: true },
      showFullscreenButton: { default: true },
      showPinButton: { default: true },
      widthPx: { default: 0 },
      heightPx: { default: 420 },
      mainPanePct: { default: 0 },
      mapPanePct: { default: 0 },
      assistantX: { default: 0.985 },
      assistantY: { default: 0.78 },
      assistantNotes: { default: "" },
      assistantOutputs: { default: "" },
      assistantSessionId: { default: "" },
      assistantWide: { default: false },
      assistantQueue: { default: "" },
      assistantAutoDispatch: { default: false },
      composerDensity: { default: "standard" as const, values: CHAT_COMPOSER_DENSITIES },
      chatTheme: { default: "inherit" as const, values: CHAT_THEMES },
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

      const appearance = resolveChatAppearance(props.block.props);
      const sessionId = props.block.props.sessionId.trim();
      const assistantSessionId = props.block.props.assistantSessionId.trim();
      const { assistantAutoDispatch, assistantQueue } = props.block.props;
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
      const moreMenuRef = useRef<HTMLDivElement>(null);
      const moreMenuId = useId();
      const [iterateOpen, setIterateOpen] = useState(false);
      const [iteratePrompt, setIteratePrompt] = useState("");
      const [sendingIterate, setSendingIterate] = useState(false);

      const buildChatIterateInstruction = useCallback(
        (prompt: string) =>
          [
            `请持续修改 OpenResearch Notes 的内嵌 Chat 组件（ui/src/notes/NotesChatEmbed.tsx）：`,
            prompt.trim() || "请优化该内嵌 Chat 组件的交互与细节体验。",
          ].join("\n"),
        [],
      );

      const handleSendIterateToAi = useCallback(async () => {
        const text = buildChatIterateInstruction(iteratePrompt);
        if (host.currentSessionId) {
          setSendingIterate(true);
          try {
            await workspace.api.sendChatMessage(host.currentSessionId, text, {});
            void workspace.queries.refreshChatMessages(host.currentSessionId).catch(() => {});
            showAlert("已发给当前对话执行持续修改", "success");
            setIteratePrompt("");
            setIterateOpen(false);
          } catch (err) {
            showAlert(err instanceof Error ? err.message : String(err), "error");
          } finally {
            setSendingIterate(false);
          }
        } else {
          if (await copyToClipboard(text)) {
            showAlert("已复制持续修改指令", "success");
            setIterateOpen(false);
          }
        }
      }, [buildChatIterateInstruction, host.currentSessionId, iteratePrompt, workspace.api, workspace.queries]);

      useEffect(() => {
        if (!moreMenuOpen) return;
        const menu = moreMenuRef.current;
        if (!menu) return;
        const owner = menu.ownerDocument;
        const closeOnOutsidePointerDown = (event: PointerEvent) => {
          if (event.target instanceof Node && !menu.contains(event.target)) {
            setMoreMenuOpen(false);
          }
        };
        owner.addEventListener("pointerdown", closeOnOutsidePointerDown, true);
        return () => owner.removeEventListener("pointerdown", closeOnOutsidePointerDown, true);
      }, [moreMenuOpen]);
      const [pinActions, togglePinActions] = useCapsulePinActions();
      const [picking, setPicking] = useState(!sessionId);
      const [searchText, setSearchText] = useState("");
      const [creating, setCreating] = useState(false);
      const [creatingBranch, setCreatingBranch] = useState(false);
      const [liveTitleOverride, setLiveTitleOverride] = useState<string | null>(null);
      const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
      const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
      const [paneMeta, setPaneMeta] = useState<EmbeddedPaneMeta>(EMPTY_PANE_META);
      const [assistantTab, setAssistantTab] = useState<FolioAssistantSectionId>("chat");
      const [forceContextSync, setForceContextSync] = useState(false);
      const lastSyncedFingerprintRef = useRef<string | null>(null);
      const creatingCopilotRef = useRef<Promise<EnsuredChatSession> | null>(null);
      const [creatingCopilot, setCreatingCopilot] = useState(false);
      const [sendingPreset, setSendingPreset] = useState(false);
      const sendingPresetRef = useRef(false);
      const [mainDraftPatch, setMainDraftPatch] = useState<DraftPatch | null>(null);
      const draftSeqRef = useRef(0);
      const dispatchQueue = useMemo(() => parseChatDispatchQueue(assistantQueue), [assistantQueue]);
      const dispatchingQueueRef = useRef(false);
      const [dispatchingQueue, setDispatchingQueue] = useState(false);
      const failedAutoDispatchRef = useRef<string | null>(null);
      const creatingBranchRef = useRef(false);
      const [paneAreaWidth, setPaneAreaWidth] = useState(0);
      const paneAreaElRef = useRef<HTMLDivElement | null>(null);
      const paneObserverRef = useRef<ResizeObserver | null>(null);
      const paneDragRef = useRef<{
        which: "main" | "map";
        startX: number;
        startMain: number;
        startMap: number;
        width: number;
        hasSide: boolean;
      } | null>(null);
      const panePendingRef = useRef<{ main: number; map: number } | null>(null);
      const observePaneArea = useCallback((el: HTMLDivElement | null) => {
        paneObserverRef.current?.disconnect();
        paneObserverRef.current = null;
        paneAreaElRef.current = el;
        if (!el) return;
        const measure = () => setPaneAreaWidth(el.getBoundingClientRect().width);
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        paneObserverRef.current = observer;
      }, []);
      useEffect(() => () => paneObserverRef.current?.disconnect(), []);

      // Floating assistant: persistent quick notes + saved outputs.
      const [assistantNotes, setAssistantNotes] = useState(props.block.props.assistantNotes || "");
      const assistantNotesRef = useRef(assistantNotes);
      assistantNotesRef.current = assistantNotes;
      const lastSavedAssistantNotesRef = useRef(props.block.props.assistantNotes || "");
      const assistantNotesTimerRef = useRef<number | null>(null);
      const flushAssistantNotes = useCallback((value?: string) => {
        if (!editable) return;
        const next = value ?? assistantNotesRef.current;
        if (next === lastSavedAssistantNotesRef.current) return;
        lastSavedAssistantNotesRef.current = next;
        props.editor.updateBlock(props.block, { props: { assistantNotes: next } });
      }, [editable, props.block, props.editor]);
      const updateAssistantNotes = useCallback((value: string) => {
        setAssistantNotes(value);
        assistantNotesRef.current = value;
        if (assistantNotesTimerRef.current !== null) window.clearTimeout(assistantNotesTimerRef.current);
        assistantNotesTimerRef.current = window.setTimeout(() => {
          assistantNotesTimerRef.current = null;
          flushAssistantNotes(value);
        }, 450);
      }, [flushAssistantNotes]);
      useEffect(() => {
        const next = props.block.props.assistantNotes || "";
        if (next === lastSavedAssistantNotesRef.current) return;
        lastSavedAssistantNotesRef.current = next;
        setAssistantNotes(next);
      }, [props.block.props.assistantNotes]);
      useEffect(() => () => {
        if (assistantNotesTimerRef.current !== null) {
          window.clearTimeout(assistantNotesTimerRef.current);
          assistantNotesTimerRef.current = null;
        }
      }, []);
      const assistantOutputs = useMemo(
        () => parseChatAssistantOutputs(props.block.props.assistantOutputs),
        [props.block.props.assistantOutputs],
      );
      const saveAssistantOutputs = useCallback((items: readonly ChatAssistantOutput[]) => {
        if (!editable) return;
        props.editor.updateBlock(props.block, {
          props: { assistantOutputs: serializeChatAssistantOutputs(items) },
        });
      }, [editable, props.block, props.editor]);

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

      const assistantLiveSession = projectSessionsQuery.data?.find((s) => s.id === assistantSessionId)
        ?? allSessionsQuery.data?.find((s) => s.id === assistantSessionId);

      const [branchParentOverrides, setBranchParentOverrides] = useState<Record<string, string>>(() => {
        if (!sessionId || typeof window === "undefined") return {};
        try {
          const raw = window.localStorage.getItem(`orx:chat-branch-parents:${sessionId}`);
          return raw ? (JSON.parse(raw) as Record<string, string>) : {};
        } catch {
          return {};
        }
      });
      useEffect(() => {
        if (!sessionId || typeof window === "undefined") {
          setBranchParentOverrides({});
          return;
        }
        try {
          const raw = window.localStorage.getItem(`orx:chat-branch-parents:${sessionId}`);
          setBranchParentOverrides(raw ? (JSON.parse(raw) as Record<string, string>) : {});
        } catch {
          setBranchParentOverrides({});
        }
      }, [sessionId]);
      const handleReparentBranch = useCallback((sourceId: string, targetParentId: string) => {
        if (!sessionId || !sourceId || !targetParentId || sourceId === targetParentId) return;
        setBranchParentOverrides((prev) => {
          const next = { ...prev, [sourceId]: targetParentId };
          try {
            window.localStorage.setItem(`orx:chat-branch-parents:${sessionId}`, JSON.stringify(next));
          } catch {}
          return next;
        });
      }, [sessionId]);

      const sideTree = useMemo(
        () => buildSideChatTree(
          filterOutAssistantSessions(projectSessionsQuery.data ?? [], assistantSessionId)
            .filter((row) => !row.title?.startsWith(COPILOT_SESSION_TITLE_PREFIX))
            .map((row) =>
              branchParentOverrides[row.id]
                ? { ...row, sideParentSessionId: branchParentOverrides[row.id] }
                : row,
            ),
          sessionId,
        ),
        [assistantSessionId, branchParentOverrides, projectSessionsQuery.data, sessionId],
      );
      const branchSummaries = useMemo(() => flattenSideTreeForContext(sideTree.roots, { selectedSideId }), [selectedSideId, sideTree.roots]);

      const selectedSideSession: ChatSession | null = useMemo(
        () =>
          selectedSideId
            ? (projectSessionsQuery.data ?? []).find((s) => s.id === selectedSideId) ?? null
            : null,
        [projectSessionsQuery.data, selectedSideId],
      );

      const visibleSideSessionId = localSideMapOpen && !localCollapsed && !pickerOpen ? selectedSideSession?.id : undefined;
      const visibleSideProjectId = selectedSideSession?.projectId || effectiveProjectId;
      const visibleSideTitle = selectedSideSession?.title?.trim() || "分支对话";
      const { currentNoteId, publishEmbeddedBranch } = host;
      useEffect(() => {
        if (!currentNoteId || !visibleSideSessionId || !publishEmbeddedBranch) return;
        return publishEmbeddedBranch(currentNoteId, {
          sessionId: visibleSideSessionId,
          projectId: visibleSideProjectId,
          title: visibleSideTitle,
        });
      }, [currentNoteId, publishEmbeddedBranch, visibleSideSessionId, visibleSideProjectId, visibleSideTitle]);

      const storedPaneLayout = useMemo(
        () => normalizeChatPaneLayout(props.block.props.mainPanePct, props.block.props.mapPanePct),
        [props.block.props.mainPanePct, props.block.props.mapPanePct],
      );
      const paneHasMap = localSideMapOpen;
      const paneHasSide = Boolean(paneHasMap && selectedSideSession);
      const paneWidths = useMemo(
        () => resolveChatPaneWidths(storedPaneLayout, paneAreaWidth, paneHasMap, paneHasSide),
        [storedPaneLayout, paneAreaWidth, paneHasMap, paneHasSide],
      );
      const paneDragEnabled = editable && paneAreaWidth >= 600 && paneHasMap;
      const paneStyle = paneDragEnabled
        ? ({
            "--chat-main": `${paneWidths.mainPx}px`,
            "--chat-map": `${paneWidths.mapPx}px`,
            "--chat-side": `${paneWidths.sidePx}px`,
          } as CSSProperties)
        : undefined;

      const persistPaneLayout = useCallback((next: { main: number; map: number }) => {
        if (!editable) return;
        props.editor.updateBlock(props.block, {
          props: { mainPanePct: next.main, mapPanePct: next.map },
        });
      }, [editable, props.block, props.editor]);

      const beginPaneResize = (which: "main" | "map") => (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!paneDragEnabled) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        paneDragRef.current = {
          which,
          startX: event.clientX,
          startMain: paneWidths.mainPx,
          startMap: paneWidths.mapPx,
          width: paneAreaWidth,
          hasSide: paneHasSide,
        };
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      };

      const movePaneResize = (event: ReactPointerEvent<HTMLDivElement>) => {
        const drag = paneDragRef.current;
        if (!drag) return;
        event.preventDefault();
        event.stopPropagation();
        const available = Math.max(
          0,
          drag.width - CHAT_PANE_LIMITS.dividerPx * (drag.hasSide ? 2 : 1),
        );
        const dx = event.clientX - drag.startX;
        let mainPx = drag.startMain;
        let mapPx = drag.startMap;
        if (drag.which === "main") {
          mainPx = Math.min(
            Math.max(drag.startMain + dx, CHAT_PANE_LIMITS.minMainPx),
            available - CHAT_PANE_LIMITS.minMapPx - (drag.hasSide ? CHAT_PANE_LIMITS.minSidePx : 0),
          );
        } else if (drag.hasSide) {
          mapPx = Math.min(
            Math.max(drag.startMap + dx, CHAT_PANE_LIMITS.minMapPx),
            available - drag.startMain - CHAT_PANE_LIMITS.minSidePx,
          );
        }
        const next = {
          main: mainPx / drag.width,
          map: (drag.hasSide ? mapPx : drag.startMap) / drag.width,
        };
        const sidePx = drag.hasSide ? Math.max(0, available - mainPx - mapPx) : 0;
        const shownMapPx = drag.hasSide ? mapPx : Math.max(0, available - mainPx);
        const el = paneAreaElRef.current;
        if (el) {
          el.style.setProperty("--chat-main", `${mainPx}px`);
          el.style.setProperty("--chat-map", `${shownMapPx}px`);
          el.style.setProperty("--chat-side", `${sidePx}px`);
        }
        panePendingRef.current = next;
      };

      const endPaneResize = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!paneDragRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // The pointer may already be released.
        }
        paneDragRef.current = null;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        if (panePendingRef.current) persistPaneLayout(panePendingRef.current);
        panePendingRef.current = null;
      };

      const nudgePaneResize = (which: "main" | "map") => (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        if (!paneDragEnabled) return;
        const step = event.shiftKey ? 48 : 16;
        const dx = event.key === "ArrowLeft" ? -step : step;
        const available = Math.max(0, paneAreaWidth - paneWidths.handlesPx);
        let mainPx = paneWidths.mainPx;
        let mapPx = paneWidths.mapPx;
        if (which === "main") {
          mainPx = Math.min(
            Math.max(paneWidths.mainPx + dx, CHAT_PANE_LIMITS.minMainPx),
            available - CHAT_PANE_LIMITS.minMapPx - (paneHasSide ? CHAT_PANE_LIMITS.minSidePx : 0),
          );
        } else if (paneHasSide) {
          mapPx = Math.min(
            Math.max(paneWidths.mapPx + dx, CHAT_PANE_LIMITS.minMapPx),
            available - paneWidths.mainPx - CHAT_PANE_LIMITS.minSidePx,
          );
        }
        persistPaneLayout({
          main: mainPx / paneAreaWidth,
          map: (paneHasSide ? mapPx : storedPaneLayout.map) / paneAreaWidth,
        });
      };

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
      const [mainBusySignal, setMainBusySignal] = useState<{ id: string; busy: boolean } | null>(null);
      const mainBusyRevisionRef = useRef(0);
      const mainSessionBusy = mainBusySignal?.id === sessionId ? mainBusySignal.busy : Boolean(liveSession?.busy);
      const isBusy = mainSessionBusy || (!pickerOpen && paneMeta.busy);

      useEffect(() => {
        if (!sessionId) return;
        return workspace.events.onChatEvent((event) => {
          if (event.type === "reconnected") {
            mainBusyRevisionRef.current += 1;
            setMainBusySignal(null);
          } else if (event.type === "busy" && event.sessionId === sessionId) {
            mainBusyRevisionRef.current += 1;
            setMainBusySignal({ id: sessionId, busy: event.busy });
          } else if (event.type === "session" && event.session.id === sessionId) {
            mainBusyRevisionRef.current += 1;
            setMainBusySignal({ id: sessionId, busy: event.session.busy });
          }
        });
      }, [sessionId, workspace.events]);

      const [copilotOpen, setCopilotOpen] = useState(false);
      const [copilotUnread, setCopilotUnread] = useState(false);
      const [copilotPaneMeta, setCopilotPaneMeta] = useState<(EmbeddedPaneMeta & { id: string }) | null>(null);
      const handleCopilotMetaChange = useCallback((meta: EmbeddedPaneMeta) => {
        setCopilotPaneMeta({ ...meta, id: assistantSessionId });
      }, [assistantSessionId]);
      const observeCopilotHeader = useCallback((el: HTMLDivElement | null) => {
        setCopilotOpen(Boolean(el));
        if (el) setCopilotUnread(false);
      }, []);
      // The dialog can unmount its pane. Keep observing the transcript so replies
      // arriving in the background still light up the orb and the dispatch deck.
      const copilotMessagesQuery = useQuery({
        ...workspace.queries.getChatMessagesQuery(assistantSessionId),
        enabled: Boolean(assistantSessionId),
        refetchOnMount: false,
        select: selectCopilotReply,
      });
      const lastObservedCopilotReplyRef = useRef<{ session: string; reply: string | null } | null>(null);
      const latestCopilotReply = copilotMessagesQuery.data;
      const copilotReplyId = latestCopilotReply?.id ?? null;
      useEffect(() => {
        if (!copilotMessagesQuery.isSuccess) return;
        const previous = lastObservedCopilotReplyRef.current;
        lastObservedCopilotReplyRef.current = { session: assistantSessionId, reply: copilotReplyId };
        if (previous?.session !== assistantSessionId) setCopilotUnread(false);
        else if (copilotReplyId && previous.reply !== copilotReplyId && !copilotOpen) setCopilotUnread(true);
      }, [assistantSessionId, copilotMessagesQuery.isSuccess, copilotOpen, copilotReplyId]);
      const visibleCopilotMeta = copilotOpen && assistantTab === "chat" && copilotPaneMeta?.id === assistantSessionId
        ? copilotPaneMeta
        : null;
      const copilotBusy = visibleCopilotMeta?.busy ?? Boolean(assistantLiveSession?.busy);
      const copilotMeta = {
        busy: copilotBusy,
        latestAssistantMd: latestCopilotReply?.markdown ?? visibleCopilotMeta?.latestAssistantMd ?? null,
      };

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
          if (target.sessionId === assistantSessionId) {
            showAlert("独立副驾不能绑定为主对话", "info");
            return;
          }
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
        [assistantSessionId, props.block, props.editor],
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
          if (!parentSid || creatingBranchRef.current) return false;
          creatingBranchRef.current = true;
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
              const sent = await workspace.api.sendChatMessage(created.id, msgText, {}, undefined, wireAnnotations);
              if (!sent.ok) throw new Error("分支已创建，但未能发送对话消息");
              void workspace.queries.refreshChatMessages(created.id).catch(() => {});
            }
            showAlert("已在右侧创建侧边分支对话", "success");
            return true;
          } catch (err) {
            showAlert(err instanceof Error ? err.message : String(err), "error");
            return false;
          } finally {
            creatingBranchRef.current = false;
            setCreatingBranch(false);
          }
        },
        [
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

      const [copilotEpoch, setCopilotEpoch] = useState(0);
      const createIndependentCopilot = useCallback((preferredSelection?: ModelSelection | null) => {
        if (creatingCopilotRef.current) return creatingCopilotRef.current;
        setCreatingCopilot(true);
        const creation = (async () => {
          const rawCreated = await workspace.api.openSideChat(sessionId).catch(() =>
            workspace.api.createChatSession(
              effectiveProjectId || host.currentProjectId || "default",
              preferredSelection?.harness ?? liveSession?.harness ?? host.preferredHarness ?? "codex",
              { model: preferredSelection?.model ?? liveSession?.model ?? host.preferredModel ?? undefined },
            ),
          );
          const block = props.editor.getBlock(props.block.id);
          if (block?.type !== "chatEmbed" || block.props.sessionId.trim() !== sessionId) {
            throw new Error("主对话已切换，未绑定新建的副驾");
          }
          const switchedAgent = Boolean(
            preferredSelection &&
              (preferredSelection.harness !== rawCreated.harness ||
                (preferredSelection.profile ?? null) !== (rawCreated.profile ?? null)),
          );
          const created: ChatSession = preferredSelection
            ? {
                ...rawCreated,
                harness: preferredSelection.harness,
                profile: preferredSelection.profile ?? null,
                model: preferredSelection.model,
                serviceTier: preferredSelection.serviceTier ?? rawCreated.serviceTier,
                permissionMode: preferredSelection.permissionMode ?? rawCreated.permissionMode,
                reasoningLevel: preferredSelection.reasoningLevel ?? rawCreated.reasoningLevel,
              }
            : rawCreated;
          const nextTitle = `${COPILOT_SESSION_TITLE_PREFIX}${displayTitle.slice(0, 24)}`;
          if (switchedAgent && preferredSelection) {
            await mutPatchChatSession.runAsHeadlessPromise(workspace, rawCreated, {
              title: nextTitle,
              agent: preferredSelection,
            }, {}).catch(() => {});
          } else {
            void mutPatchChatSession.runAsHeadlessPromise(workspace, rawCreated, {
              title: nextTitle,
              ...(preferredSelection ? { agent: preferredSelection } : {}),
            }, {}).catch(() => {});
          }
          lastSyncedFingerprintRef.current = null;
          lastObservedCopilotReplyRef.current = { session: created.id, reply: null };
          setCopilotUnread(false);
          props.editor.updateBlock(block, { props: { assistantSessionId: created.id } });

          const projectId = created.projectId || effectiveProjectId;
          const addSession = (rows: ChatSession[] = []) => [created, ...rows.filter((s) => s.id !== created.id)];
          if (projectId) queryClient.setQueryData(workspace.queries.listChatSessionsQuery(projectId).queryKey, addSession);
          queryClient.setQueryData(workspace.queries.listAllChatSessionsQuery().queryKey, (rows) => rows && addSession(rows));
          return { sessionId: created.id, projectId };
        })().finally(() => {
          creatingCopilotRef.current = null;
          setCreatingCopilot(false);
        });
        creatingCopilotRef.current = creation;
        return creation;
      }, [displayTitle, effectiveProjectId, host, liveSession, props.block.id, props.editor, queryClient, sessionId, workspace]);

      const ensureAssistantSession = useCallback(async (preferredSelection?: ModelSelection | null): Promise<EnsuredChatSession> => {
        if (assistantSessionId) return { sessionId: assistantSessionId, projectId: effectiveProjectId };
        const block = props.editor.getBlock(props.block.id);
        const persistedId = block?.type === "chatEmbed" ? block.props.assistantSessionId.trim() : "";
        if (persistedId) return { sessionId: persistedId, projectId: effectiveProjectId };
        return createIndependentCopilot(preferredSelection);
      }, [assistantSessionId, createIndependentCopilot, effectiveProjectId, props.block.id, props.editor]);

      const handleCreateFreshCopilotSession = useCallback(async () => {
        if (!editable || creatingCopilotRef.current || sendingPresetRef.current) return;
        try {
          await createIndependentCopilot();
          setCopilotEpoch((n) => n + 1);
          setAssistantTab("chat");
          showAlert("已开启新的独立调度副驾对话", "success");
        } catch (err) {
          showAlert(err instanceof Error ? err.message : String(err), "error");
        }
      }, [createIndependentCopilot, editable]);

      const buildCurrentWidgetSnapshot = useCallback(async (): Promise<ChatWidgetContextSnapshot> => {
        const mainQuery = workspace.queries.getChatMessagesQuery(sessionId);
        const mainTranscript = sessionId
          ? queryClient.getQueryData(mainQuery.queryKey) ?? await queryClient.fetchQuery(mainQuery)
          : undefined;
        const mainMessages = activePath(mainTranscript?.messages ?? [], mainTranscript?.activeLeafId ?? null);
        const messagesBySessionId = new Map<string, ChatMessage[]>();
        for (const { id } of branchSummaries) {
          const branch = queryClient.getQueryData(workspace.queries.getChatMessagesQuery(id).queryKey);
          if (branch) messagesBySessionId.set(id, activePath(branch.messages, branch.activeLeafId));
        }
        const branches = flattenSideTreeForContext(sideTree.roots, { selectedSideId, messagesBySessionId });
        return buildChatWidgetContextSnapshot({
          mainSessionId: sessionId,
          mainTitle: displayTitle,
          mainHarness: liveSession?.harness,
          mainModel: liveSession?.model,
          mainBusy: isBusy,
          mainMessages,
          branches,
          selectedBranchId: selectedSideId,
          scratchpad: assistantNotesRef.current,
          savedOutputs: assistantOutputs,
          queuedPrompts: dispatchQueue,
        });
      }, [assistantOutputs, branchSummaries, dispatchQueue, displayTitle, isBusy, liveSession, queryClient, selectedSideId, sessionId, sideTree.roots, workspace.queries]);

      const buildCopilotTurnAnnotations = useCallback(async () => {
        const snapshot = await buildCurrentWidgetSnapshot();
        if (!shouldSyncChatWidgetContext(lastSyncedFingerprintRef.current, snapshot.fingerprint, forceContextSync)) return [];
        lastSyncedFingerprintRef.current = snapshot.fingerprint;
        setForceContextSync(false);
        return [{ text: snapshot.wireText }];
      }, [buildCurrentWidgetSnapshot, forceContextSync]);
      const retryCopilotContextSync = useCallback(() => {
        lastSyncedFingerprintRef.current = null;
      }, []);

      const handleCopilotPreset = useCallback(async (prompt: string) => {
        if (!editable || copilotBusy || sendingPresetRef.current || creatingCopilotRef.current) return;
        sendingPresetRef.current = true;
        setSendingPreset(true);
        setAssistantTab("chat");
        try {
          const { sessionId: copilotId } = await ensureAssistantSession();
          const annotations = await buildCopilotTurnAnnotations();
          const sent = await workspace.api.sendChatMessage(copilotId, prompt, {}, undefined, annotations.length ? annotations : undefined);
          if (!sent.ok) throw new Error("未能发送副驾调度预设");
          void workspace.queries.refreshChatMessages(copilotId).catch(() => {});
        } catch (err) {
          retryCopilotContextSync();
          showAlert(err instanceof Error ? err.message : String(err), "error");
        } finally {
          sendingPresetRef.current = false;
          setSendingPreset(false);
        }
      }, [buildCopilotTurnAnnotations, copilotBusy, editable, ensureAssistantSession, retryCopilotContextSync, workspace]);

      const updateDispatchQueue = useCallback((transform: (raw: string) => string) => {
        if (!editable) return false;
        const block = props.editor.getBlock(props.block.id);
        if (block?.type !== "chatEmbed") return false;
        const raw = block.props.assistantQueue;
        const next = transform(raw);
        if (next === raw) return false;
        props.editor.updateBlock(block, { props: { assistantQueue: next } });
        return true;
      }, [editable, props.block.id, props.editor]);

      const stageDispatch = useCallback((text: string, target: ChatDispatchTarget, successMessage = "已加入待发调度队列") => {
        if (!text.trim()) return false;
        let full = false;
        const added = updateDispatchQueue((raw) => {
          full = parseChatDispatchQueue(raw).length >= CHAT_DISPATCH_QUEUE_LIMIT;
          return full ? raw : enqueueChatDispatchPrompt(raw, text, target);
        });
        if (added) showAlert(successMessage, "success");
        else if (full) showAlert("待发调度队列已满", "info");
        return added;
      }, [updateDispatchQueue]);

      const fillMainDraft = useCallback((text: string) => {
        if (!editable || !sessionId || !text.trim()) return;
        if (localCollapsed) toggleCollapsed();
        else if (picking) setPicking(false);
        setMainDraftPatch({ seq: ++draftSeqRef.current, text, mode: "replace" });
        showAlert("已填入主对话输入框", "success");
      }, [editable, localCollapsed, picking, sessionId, toggleCollapsed]);
      const acknowledgeMainDraft = useCallback((seq: number) => {
        setMainDraftPatch((patch) => patch?.seq === seq ? null : patch);
      }, []);
      const openRadarBranch = useCallback((id: string) => {
        setSelectedSideId(id);
        if (!localSideMapOpen) toggleSideMap();
        else if (localCollapsed) toggleCollapsed();
        setPicking(false);
      }, [localCollapsed, localSideMapOpen, toggleCollapsed, toggleSideMap]);

      const dispatchPrompt = useCallback(async (item: Pick<ChatDispatchQueueItem, "text" | "target"> & { id?: string }, automatic = false) => {
        if (!editable || !sessionId || dispatchingQueueRef.current) return;
        if (item.target === "main" && isBusy) {
          showAlert("主对话正在运行，请等待空闲后再派发", "info");
          return;
        }
        dispatchingQueueRef.current = true;
        setDispatchingQueue(true);
        try {
          if (item.target === "branch") {
            if (localCollapsed) toggleCollapsed();
            if (!await handleStartSideBranch(sessionId, undefined, item.text)) return;
          } else {
            const revision = mainBusyRevisionRef.current;
            const sent = await workspace.api.sendChatMessage(sessionId, item.text, {});
            if (!sent.ok) throw new Error("未能派发至主对话");
            // A fast turn can finish before the POST resolves. Never overwrite
            // a newer busy/idle event with the optimistic busy indicator.
            if (sent.turn?.turnId && !sent.turn.queued && !sent.turn.existing && mainBusyRevisionRef.current === revision) {
              setMainBusySignal({ id: sessionId, busy: true });
            }
            void workspace.queries.refreshChatMessages(sessionId).catch(() => {});
            showAlert("已派发至主对话执行", "success");
          }
          const { id } = item;
          if (id) updateDispatchQueue((raw) => removeChatDispatchPrompt(raw, id));
        } catch (err) {
          if (automatic && item.id) failedAutoDispatchRef.current = `${sessionId}:${item.id}`;
          showAlert(err instanceof Error ? err.message : String(err), "error");
        } finally {
          dispatchingQueueRef.current = false;
          setDispatchingQueue(false);
        }
      }, [editable, handleStartSideBranch, isBusy, localCollapsed, sessionId, toggleCollapsed, updateDispatchQueue, workspace]);

      useEffect(() => {
        if (!assistantAutoDispatch) failedAutoDispatchRef.current = null;
        if (isBusy || !editable || !assistantAutoDispatch || !sessionId || dispatchingQueue || dispatchingQueueRef.current) return;
        const block = props.editor.getBlock(props.block.id);
        if (block?.type !== "chatEmbed") return;
        const { item } = popNextMainDispatchPrompt(block.props.assistantQueue);
        if (!item || failedAutoDispatchRef.current === `${sessionId}:${item.id}`) return;
        // Commit the dequeue only after the server accepts it. If the request
        // fails, retain the prompt and stop automatic retries for this item.
        void dispatchPrompt(item, true);
      }, [assistantAutoDispatch, assistantQueue, dispatchPrompt, dispatchingQueue, editable, isBusy, props.block.id, props.editor, sessionId]);

      const handleDispatchFromCopilot = useCallback<DispatchAssistantReply>((markdown, action) => {
        if (!editable || !sessionId || !markdown.trim()) return;
        if (action === "fill-main") fillMainDraft(markdown);
        else if (action === "queue-main") {
          if (stageDispatch(markdown, "main")) setAssistantTab("orchestrate");
        } else if (action === "new-branch") {
          void dispatchPrompt({ text: markdown, target: "branch" });
        } else if (isBusy || dispatchingQueueRef.current) {
          stageDispatch(markdown, "main", "主对话正在运行，已加入待发调度队列");
        } else {
          void dispatchPrompt({ text: markdown, target: "main" });
        }
      }, [dispatchPrompt, editable, fillMainDraft, isBusy, sessionId, stageDispatch]);

      const saveLatestAssistantOutput = useCallback(() => {
        if (!editable) return;
        const latest = paneMeta.latestAssistantMd?.trim();
        if (!latest) {
          showAlert("还没有可收藏的回复", "info");
          return;
        }
        const next = appendChatAssistantOutput(props.block.props.assistantOutputs, latest);
        if (next === props.block.props.assistantOutputs) {
          showAlert("这条回复已经收藏过了", "info");
          return;
        }
        props.editor.updateBlock(props.block, { props: { assistantOutputs: next } });
        showAlert("已收藏最新回复", "success");
      }, [editable, paneMeta.latestAssistantMd, props.block, props.editor]);

      const deleteAssistantOutput = useCallback((id: string) => {
        saveAssistantOutputs(
          parseChatAssistantOutputs(props.block.props.assistantOutputs).filter((item) => item.id !== id),
        );
      }, [props.block.props.assistantOutputs, saveAssistantOutputs]);

      const appendLatestToScratchpad = useCallback(() => {
        if (!editable) return;
        const latest = paneMeta.latestAssistantMd?.trim();
        if (!latest) {
          showAlert("还没有可存入的回复", "info");
          return;
        }
        const stamp = new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
        const prefix = assistantNotesRef.current.trim() ? "\n\n" : "";
        const next = `${assistantNotesRef.current.trimEnd()}${prefix}[${stamp}]\n${latest}`;
        updateAssistantNotes(next);
        flushAssistantNotes(next);
        showAlert("已存入速记", "success");
      }, [editable, flushAssistantNotes, paneMeta.latestAssistantMd, updateAssistantNotes]);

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
          event: ReactPointerEvent<HTMLDivElement>,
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
        const all = (allSessionsQuery.data ?? []).filter((s) => !s.archived && !s.sideParentSessionId &&
          s.id !== assistantSessionId && !s.title?.startsWith(COPILOT_SESSION_TITLE_PREFIX));
        const q = searchText.trim().toLowerCase();
        if (!q) return all.slice(0, 30);
        return all
          .filter((s) => {
            const title = (s.title || "").toLowerCase();
            const proj = (projectNameById.get(s.projectId) || "").toLowerCase();
            return title.includes(q) || proj.includes(q) || s.id.toLowerCase().includes(q);
          })
          .slice(0, 30);
      }, [allSessionsQuery.data, assistantSessionId, projectNameById, searchText]);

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
          canFullscreen={fullscreen || (Boolean(sessionId) && props.block.props.showFullscreenButton)}
          hierarchyEditor={editable ? props.editor : undefined}
          showHierarchyActions={false}
          blockId={props.block.id}
          showOpenBlockTabButton={props.block.props.showOpenBlockTabButton}
          isFloating={Boolean(host.floatingItemIds?.has(`chat:${props.block.id}`))}
          onFloat={
            props.block.props.showFloatButton && sessionId && host.onPinFloatingItem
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
          showPinButton={props.block.props.showPinButton}
          hideActions={renamingTitle && !fullscreen}
          forceShowActions={picking || localSideMapOpen || moreMenuOpen || iterateOpen}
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
          dataAttributes={{ "data-chat-embed-session": sessionId || undefined, "data-chat-theme": appearance.chatTheme }}
          className="orx-chat-embed @container/chatembed"
          bodyClassName="relative ms-[10px] mt-0.5 flex min-h-0 min-w-0 flex-1 flex-col items-stretch overflow-hidden border-s border-border-variant/85 ps-4 @[600px]/chatembed:flex-row"
          fullscreenBodyClassName="relative mt-2 flex min-h-0 min-w-0 flex-1 flex-col items-stretch overflow-hidden border-t border-border-variant pt-2 @[600px]/chatembed:flex-row"
          assistant={
            sessionId
              ? {
                  variant: "floating",
                  position: { x: props.block.props.assistantX, y: props.block.props.assistantY },
                  onPositionChange: editable
                    ? ({ x, y }) => props.editor.updateBlock(props.block, { props: { assistantX: x, assistantY: y } })
                    : undefined,
                  title: displayTitle,
                  activeSection: assistantTab,
                  onSectionChange: setAssistantTab,
                  wide: props.block.props.assistantWide,
                  onWideChange: editable
                    ? (wide) => props.editor.updateBlock(props.block, { props: { assistantWide: wide } })
                    : undefined,
                  busy: copilotMeta.busy || sendingPreset,
                  unread: copilotUnread,
                  queueCount: dispatchQueue.length,
                  headerExtra: (
                    <div ref={observeCopilotHeader} className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        data-copilot-context-sync
                        aria-label="同步组件全局上下文"
                        aria-pressed={forceContextSync}
                        disabled={!editable}
                        className={`${DECK_BUTTON_CLASS} aria-pressed:border-accent-blue-border aria-pressed:bg-accent-blue-subtle`}
                        onClick={() => {
                          setForceContextSync(true);
                          showAlert("下一条副驾消息将附带最新组件全局上下文", "info");
                        }}
                      >
                        <RefreshCw size={10} aria-hidden />
                        {forceContextSync ? "将强制同步最新上下文" : "上下文已就绪"}
                      </button>
                      {editable && (
                        <button
                          type="button"
                          data-copilot-new-session
                          aria-label="新建独立副驾对话"
                          title="新建独立副驾对话"
                          disabled={creatingCopilot || sendingPreset}
                          className={DECK_BUTTON_CLASS}
                          onClick={() => void handleCreateFreshCopilotSession()}
                        >
                          {creatingCopilot
                            ? <Loader2 size={12} className="motion-safe:animate-spin" aria-hidden />
                            : <Plus size={12} aria-hidden />}
                        </button>
                      )}
                    </div>
                  ),
                  chatSlot: (
                    <div
                      data-chat-copilot-pane
                      data-copilot-session-id={assistantSessionId || ""}
                      className="flex h-80 min-h-0 min-w-0 flex-1 flex-col"
                    >
                      <EmbeddedChatPane
                        key={`copilot-${copilotEpoch}`}
                        sessionId={assistantSessionId}
                        session={assistantLiveSession}
                        projectId={assistantLiveSession?.projectId || effectiveProjectId}
                        heightPx={320}
                        fillHeight
                        editable={editable}
                        composerDensity="compact"
                        onEnsureSession={ensureAssistantSession}
                        onBuildTurnAnnotations={buildCopilotTurnAnnotations}
                        onTurnSendError={retryCopilotContextSync}
                        onExtractMarkdown={handleExtractMarkdown}
                        onDispatchAssistantReply={handleDispatchFromCopilot}
                        onMetaChange={handleCopilotMetaChange}
                        emptyHint="独立副驾对话 · 第一次提问时创建，不会打断主对话。"
                        composerPlaceholder="向独立调度副驾提问…"
                      />
                    </div>
                  ),
                  orchestrateSlot: (
                    <ChatOrchestrationDeck
                      title={displayTitle}
                      model={liveSession?.model ?? shortHarnessLabel(liveSession?.harness)}
                      mainBusy={isBusy}
                      messageCount={paneMeta.messageCount}
                      branches={branchSummaries}
                      notes={assistantNotes}
                      outputCount={assistantOutputs.length}
                      queue={dispatchQueue}
                      autoDispatch={assistantAutoDispatch}
                      latestCopilotReply={copilotMeta.latestAssistantMd}
                      editable={editable}
                      copilotUnavailable={copilotBusy || creatingCopilot || sendingPreset}
                      dispatching={dispatchingQueue}
                      onOpenBranch={openRadarBranch}
                      onRunPreset={(prompt) => void handleCopilotPreset(prompt)}
                      onEnqueue={stageDispatch}
                      onToggleAuto={() => props.editor.updateBlock(props.block, { props: { assistantAutoDispatch: !assistantAutoDispatch } })}
                      onMove={(id, direction) => updateDispatchQueue((raw) => moveChatDispatchPrompt(raw, id, direction))}
                      onDispatch={(item) => void dispatchPrompt(item)}
                      onFill={fillMainDraft}
                      onRemove={(id) => updateDispatchQueue((raw) => removeChatDispatchPrompt(raw, id))}
                    />
                  ),
                  scratchpad: editable
                    ? {
                        value: assistantNotes,
                        placeholder: "随手记下结论、待办或下一句想问的话…",
                        onChange: updateAssistantNotes,
                        onCommit: () => flushAssistantNotes(),
                        onInsert: (value) => void handleExtractMarkdown(value),
                        onAppendLatest: paneMeta.latestAssistantMd
                          ? appendLatestToScratchpad
                          : undefined,
                      }
                    : undefined,
                  outputs: {
                    items: assistantOutputs,
                    onSaveLatest: editable && paneMeta.latestAssistantMd
                      ? saveLatestAssistantOutput
                      : undefined,
                    onInsert: editable ? (text) => void handleExtractMarkdown(text) : undefined,
                    onDelete: editable ? deleteAssistantOutput : undefined,
                  },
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
                  <span className="h-1.5 w-1.5 shrink-0 motion-safe:animate-pulse rounded-full bg-accent-green" title="正在运行" />
                )}
              </button>
            )
          }
          headerActions={
            <>
              {sessionId && props.block.props.showSideMapButton && (
                <CapsuleIconButton
                  active={localSideMapOpen}
                  ariaPressed={localSideMapOpen}
                  title="侧边对话导图"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSideMap();
                  }}
                >
                  <GitBranch size={13} />
                </CapsuleIconButton>
              )}
              {sessionId && editable && (
                <CapsuleIconButton
                  active={iterateOpen}
                  ariaPressed={iterateOpen}
                  title="持续修改此 Chat 组件"
                  ariaLabel="持续修改"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIterateOpen((v) => !v);
                  }}
                >
                  <Wand2 size={12} />
                </CapsuleIconButton>
              )}
            </>
          }
          headerActionsEnd={
            sessionId ? (
              <div
                ref={moreMenuRef}
                className="relative"
                onKeyDown={(e) => {
                  // Let Tab navigate the menu instead of changing block hierarchy.
                  if (e.key === "Tab") e.stopPropagation();
                  if (e.key === "Escape" && moreMenuOpen) {
                    e.stopPropagation();
                    setMoreMenuOpen(false);
                    moreMenuRef.current?.querySelector("button")?.focus();
                  }
                }}
              >
                <CapsuleIconButton
                  active={moreMenuOpen}
                  ariaExpanded={moreMenuOpen}
                  ariaControls={moreMenuOpen ? moreMenuId : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMoreMenuOpen((open) => !open);
                  }}
                  title="对话操作菜单"
                  ariaLabel="更多对话操作"
                >
                  <MoreHorizontal size={13} />
                </CapsuleIconButton>
                {moreMenuOpen && (
                  <div
                    id={moreMenuId}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute end-0 top-7 z-40 w-max min-w-44 rounded-lg border border-border bg-background p-1 text-xs text-text shadow-xl"
                  >
                    {editable && (
                      <>
                        <div role="group" aria-label="顶部按钮">
                          {CHAT_HEADER_BUTTONS.map(([key, label]) => (
                            <label key={key} className="flex min-h-7 cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface">
                              <input
                                type="checkbox"
                                checked={props.block.props[key]}
                                onChange={(event) => {
                                  props.editor.updateBlock(props.block, { props: { [key]: event.currentTarget.checked } });
                                }}
                              />
                              {label}
                            </label>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            if (await copyToClipboard(NEW_CHAT_HEADER_BUTTON_PROMPT)) {
                              setMoreMenuOpen(false);
                              moreMenuRef.current?.querySelector("button")?.focus();
                            }
                          }}
                          className="flex min-h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 text-start hover:bg-surface"
                        >
                          <Plus size={13} className="shrink-0 text-subtext" />
                          <span>{m.notes_chat_copy_new_toolbar_button_prompt()}</span>
                        </button>
                        <div className="my-1 border-t border-border-variant" />
                      </>
                    )}
                    {editable && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          startRenameTitle();
                        }}
                        className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface"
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
                        className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface"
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
                        className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface"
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
                      className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 hover:bg-surface"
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
                          className="flex h-7 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded px-2 text-accent-red hover:bg-surface"
                        >
                          <Trash2 size={11.5} />
                          <span>移除此块</span>
                        </button>
                      </>
                    )}
                  </div>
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
            )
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
                      <Sparkles size={12} className="shrink-0 text-accent-amber" />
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
                      {creating ? <Loader2 size={12} className="motion-safe:animate-spin" /> : <Plus size={12} />}
                      <span>新建 OpenResearch 对话</span>
                    </button>
                  )}
                  {sessionId && (
                    <button
                      type="button"
                      onClick={() => setPicking(false)}
                      className="ms-auto cursor-pointer rounded px-2 py-1 text-2xs text-muted hover:bg-surface hover:text-text"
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
                      <Loader2 size={12} className="motion-safe:animate-spin" />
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
                              s.busy ? "motion-safe:animate-pulse bg-accent-green" : "bg-border"
                            }`}
                          />
                          <span className="min-w-0 flex-1 truncate text-text">
                            {s.title?.trim() || `未命名对话 (${s.id.slice(0, 10)})`}
                          </span>
                          {pName && (
                            <span className="hidden max-w-24 shrink-0 truncate rounded bg-surface px-1.5 py-0.5 text-2xs text-muted sm:inline">
                              {pName}
                            </span>
                          )}
                          <span className="shrink-0 font-mono text-2xs text-muted">
                            {shortHarnessLabel(s.harness)}
                          </span>
                          <span className="shrink-0 text-2xs text-muted">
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
          footer={
            iterateOpen && editable ? (
              <div
                onKeyDown={(e) => e.stopPropagation()}
                className="ms-[10px] mt-1.5 flex items-center gap-1.5 rounded-md border border-border bg-surface/75 px-2.5 py-1.5 text-xs"
              >
                <Wand2 size={13} className="shrink-0 text-subtext" />
                <input
                  autoFocus
                  value={iteratePrompt}
                  onChange={(e) => setIteratePrompt(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleSendIterateToAi();
                    } else if (e.key === "Escape") {
                      setIterateOpen(false);
                    }
                  }}
                  placeholder={`输入 Chat 组件迭代需求，${host.currentSessionId ? "回车直发当前 AI 对话" : "回车复制迭代指令"}…`}
                  className="orx-ghost-input min-w-0 flex-1 text-xs text-text placeholder:text-muted"
                />
                <button
                  type="button"
                  onClick={() =>
                    void copyToClipboard(buildChatIterateInstruction(iteratePrompt)).then(() =>
                      showAlert("已复制持续修改指令", "success"),
                    )
                  }
                  title="复制持续修改指令"
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-subtext hover:bg-panel hover:text-text"
                >
                  <Copy size={12} />
                </button>
                <button
                  type="button"
                  disabled={sendingIterate}
                  onClick={() => void handleSendIterateToAi()}
                  title={host.currentSessionId ? "发送到当前 OpenResearch 对话" : "复制迭代指令"}
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded bg-text text-background hover:opacity-90 disabled:opacity-45"
                >
                  <CornerDownLeft size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => setIterateOpen(false)}
                  title="关闭"
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-text"
                >
                  <X size={12} />
                </button>
              </div>
            ) : undefined
          }
        >
          <div
            ref={observePaneArea}
            className="flex min-h-0 min-w-0 flex-1 flex-col items-stretch overflow-hidden @[600px]/chatembed:flex-row"
            style={{
              ...paneStyle,
              ...(fullscreen ? {} : { height: `${paneRenderHeight + (editable ? 92 : 24)}px` }),
            }}
            data-chat-panes={paneHasMap ? (paneHasSide ? "3" : "2") : "1"}
          >
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            data-chat-pane="main"
            style={paneDragEnabled ? { flex: "0 0 var(--chat-main)" } : undefined}
          >
            <EmbeddedChatPane
              key={sessionId}
              sessionId={sessionId}
              session={liveSession}
              projectId={effectiveProjectId}
              heightPx={paneRenderHeight}
              fillHeight
              editable={editable}
              initialBusy={mainSessionBusy}
              composerRef={composerRef}
              composerDensity={appearance.composerDensity}
              externalDraftPatch={mainDraftPatch}
              onExternalDraftApplied={acknowledgeMainDraft}
              onExtractMarkdown={(md) => void handleExtractMarkdown(md)}
              onOpenInMainPane={() => handleOpenSessionInMain(sessionId)}
              onStartSideBranch={handleStartSideBranch}
              onRebind={() => setPicking(true)}
              onMetaChange={setPaneMeta}
            />
          </div>

          {paneDragEnabled && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整主对话宽度"
              title="拖动调整宽度，双击恢复默认"
              tabIndex={0}
              data-chat-pane-divider="main"
              onPointerDown={beginPaneResize("main")}
              onPointerMove={movePaneResize}
              onPointerUp={endPaneResize}
              onPointerCancel={endPaneResize}
              onDoubleClick={() => persistPaneLayout({ main: 0.45, map: 0.3 })}
              onKeyDown={nudgePaneResize("main")}
              className="orx-chatembed-divider w-[5px] shrink-0 cursor-col-resize touch-none"
            />
          )}

          {localSideMapOpen && (
            <div
              className="orx-chatembed-map flex w-full min-h-0 min-w-0 shrink-0 flex-col overflow-hidden @[600px]/chatembed:flex-1"
              data-chat-pane="map"
              style={paneDragEnabled ? { flex: "0 0 var(--chat-map)" } : undefined}
            >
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
                onCreateBranch={async (parentId, excerpt, question) => { await handleStartSideBranch(parentId, excerpt, question); }}
                onReparentBranch={handleReparentBranch}
                onClose={toggleSideMap}
                onOpenSession={handleOpenSessionInMain}
              />
            </Suspense>
            </div>
          )}

          {paneDragEnabled && paneHasSide && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整分支管理宽度"
              title="拖动调整宽度，双击恢复默认"
              tabIndex={0}
              data-chat-pane-divider="map"
              onPointerDown={beginPaneResize("map")}
              onPointerMove={movePaneResize}
              onPointerUp={endPaneResize}
              onPointerCancel={endPaneResize}
              onDoubleClick={() => persistPaneLayout({ main: 0.45, map: 0.3 })}
              onKeyDown={nudgePaneResize("map")}
              className="orx-chatembed-divider w-[5px] shrink-0 cursor-col-resize touch-none"
            />
          )}

          {localSideMapOpen && selectedSideSession && (
            <div
              className="flex w-full min-w-0 shrink-0 flex-col overflow-hidden border-t border-border-variant pt-2 @[600px]/chatembed:w-auto @[600px]/chatembed:min-w-[250px] @[600px]/chatembed:flex-1 @[600px]/chatembed:shrink @[600px]/chatembed:border-s @[600px]/chatembed:border-t-0 @[600px]/chatembed:ps-3 @[600px]/chatembed:pt-0"
              data-chat-pane="side"
              style={paneDragEnabled ? { flex: "0 0 var(--chat-side)", minWidth: 0 } : undefined}
            >
              <div className="flex h-7 shrink-0 items-center justify-between border-b border-border-variant/60 pb-1 text-2xs">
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
                fillHeight
                editable={editable}
                initialBusy={selectedSideSession.busy}
                composerDensity={appearance.composerDensity}
                onExtractMarkdown={(md) => void handleExtractMarkdown(md)}
                onOpenInMainPane={() => handleOpenSessionInMain(selectedSideSession.id)}
                onStartSideBranch={handleStartSideBranch}
              />
            </div>
          )}
          </div>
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
