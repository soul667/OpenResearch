import { useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { VALID_LINK_PROTOCOLS } from "@blocknote/core/extensions";
import { zh } from "@blocknote/core/locales";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { Check, ChevronDown, ChevronRight, Copy, Flag, GitBranchPlus, Tag } from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { copyToClipboard } from "../clipboard";
import { MenuItem } from "../components/ui";
import { WorkspaceDomContext } from "../WorkspaceDom";
import {
  BUG_PRIORITIES, BUG_STATUSES, bugPriority, bugStatus, buildBugGroups, hasBugFilters, matchesBugFilters, tagsFor,
  type BugBranch, type BugFilters, type BugIssue, type BugPriority, type BugStatus,
} from "./bugLedgerModel";
import { useWorkspace } from "../workspace";
import { CapsuleIconButton, ConfirmDeleteButton } from "./NotesUiPrimitives";
import { releaseNoteCardSelection } from "./blockActionHelpers";
import { notesSchema } from "./notesBlocks";
import { uploadNoteMediaFile, type NoteBlockLike } from "./notesStore";

interface BugSelection {
  rootId: string;
  issueId: string;
}

const debugFields = [
  ["reproduction", "复现步骤"],
  ["environment", "环境与版本"],
  ["findings", "排查发现"],
  ["verification", "修复验证"],
] as const;

const statusTone: Record<BugStatus, string> = {
  待处理: "border-border-variant bg-surface/60 text-subtext",
  进行中: "border-sky-500/30 bg-sky-500/12 text-sky-600 dark:text-sky-400",
  已修复: "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  已归档: "border-border-variant bg-muted/10 text-muted",
};

const statusDot: Record<BugStatus, string> = {
  待处理: "bg-muted",
  进行中: "bg-sky-500",
  已修复: "bg-emerald-500",
  已归档: "bg-slate-400",
};

function initialBody(issue: BugIssue): NoteBlockLike[] {
  if (Array.isArray(issue.bodyBlocks) && issue.bodyBlocks.length) return issue.bodyBlocks;
  const text = [
    issue.report && issue.report !== issue.title ? issue.report : "",
    ...(issue.notes ?? []),
    ...debugFields.flatMap(([key, label]) => issue.debug?.[key] ? [`${label}：${issue.debug[key]}`] : []),
  ].filter(Boolean);
  return [
    ...text.map((line, index) => ({
      id: `${issue.id}-text-${index}`,
      type: "paragraph",
      content: [{ type: "text", text: line, styles: {} }],
    })),
    ...(issue.evidence ?? []).map(({ src, caption }, index) => ({
      id: `${issue.id}-evidence-${index}`,
      type: "mediaAsset",
      props: { kind: "image", src, caption: caption ?? "", widthPx: 0 },
    })),
  ];
}

function bodyText(blocks: readonly NoteBlockLike[]): string[] {
  const lines: string[] = [];
  const stack = [...blocks].reverse();
  while (stack.length) {
    const block = stack.pop()!;
    const inline = Array.isArray(block.content) ? block.content as { text?: string; content?: { text?: string }[] }[] : [];
    const line = inline.map((part) => part.text ?? part.content?.map((child) => child.text ?? "").join("") ?? "").join("");
    if (line.trim()) lines.push(line);
    if (block.children) stack.push(...[...block.children].reverse());
  }
  return lines;
}

function IssueEditor({ issue, editable, dark, onSave }: {
  issue: BugIssue;
  editable: boolean;
  dark: boolean;
  onSave: (blocks: NoteBlockLike[]) => void;
}) {
  const body = useMemo(() => initialBody(issue), [issue]);
  const editor = useCreateBlockNote({
    schema: notesSchema,
    dictionary: zh,
    initialContent: body.length ? body as never : undefined,
    uploadFile: async (file) => (await uploadNoteMediaFile(file)).url,
    links: {
      isValidLink: (href) => {
        if (/^orx-note:\/\/[\w-]+(?:#[\w-]+)?$/.test(href)) return true;
        try {
          return VALID_LINK_PROTOCOLS.includes(new URL(href, window.location.href).protocol.slice(0, -1));
        } catch {
          return false;
        }
      },
    },
  });
  const source = useRef(JSON.stringify(body));
  const replacing = useRef(false);
  useEffect(() => {
    const next = JSON.stringify(body);
    if (next === source.current) return;
    source.current = next;
    replacing.current = true;
    try {
      editor.replaceBlocks(editor.document, (body.length ? body : [{ type: "paragraph" }]) as never);
    } finally {
      replacing.current = false;
    }
  }, [body, editor]);

  return (
    <div
      className="orx-notes-editor orx-note-content min-w-0 flex-1 [&_.bn-editor]:px-3.5 [&_.bn-editor]:pt-2"
      data-bug-note-editor
      onFocusCapture={(event) => releaseNoteCardSelection(editor, event.target)}
    >
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme={dark ? "dark" : "light"}
        sideMenu={false}
        onChange={() => {
          if (!editable || replacing.current) return;
          const blocks = editor.document as unknown as NoteBlockLike[];
          const next = JSON.stringify(blocks);
          if (next === source.current) return;
          source.current = next;
          onSave(blocks);
        }}
      />
    </div>
  );
}

function IssueTitle({ issue, autofocus, onRename }: {
  issue: BugIssue;
  autofocus: boolean;
  onRename: (value: string) => void;
}) {
  const [value, setValue] = useState(issue.title);
  const skipSave = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setValue(issue.title);
  }, [issue.title]);
  useEffect(() => {
    if (autofocus) {
      input.current?.focus();
      input.current?.select();
    }
  }, [autofocus]);

  return <input ref={input} aria-label="任务标题" value={value} title={issue.title}
    className="orx-ghost-input min-w-0 flex-1 truncate rounded px-1 text-xs font-medium text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
    onChange={(event) => setValue(event.currentTarget.value)}
    onBlur={() => {
      const next = skipSave.current ? issue.title : value.trim() || issue.title;
      skipSave.current = false;
      setValue(next);
      if (next !== issue.title) onRename(next);
    }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        skipSave.current = event.key === "Escape";
        event.currentTarget.blur();
      }
    }}
  />;
}

export default function BugLedgerPane({ data, editable, dark, filters, onResetFilters, createRequest, onConsumeCreate, updateIssues }: {
  data: Record<string, unknown>;
  editable: boolean;
  dark: boolean;
  filters: BugFilters;
  onResetFilters: () => void;
  createRequest: number | null;
  onConsumeCreate: (request: number) => void;
  updateIssues: (update: (issues: BugIssue[]) => BugIssue[]) => void;
}) {
  const workspace = useWorkspace();
  const { portalContainer } = useContext(WorkspaceDomContext);
  const draftId = useId();
  const issues = useMemo(() => Array.isArray(data.issues) ? data.issues as BugIssue[] : [], [data.issues]);
  const [selection, setSelection] = useState<BugSelection | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (createRequest === null || !editable) return;
    setDraft("");
    onConsumeCreate(createRequest);
  }, [createRequest, editable, onConsumeCreate]);

  const { groups, byId } = useMemo(() => buildBugGroups(issues, filters), [issues, filters]);
  const group = groups.find(({ root }) => root.id === selection?.rootId) ?? groups[0];
  const picked = group && selection && group.matches.has(selection.issueId) ? byId.get(selection.issueId) : undefined;
  const issue = picked ?? (group && byId.get(group.matches.values().next().value ?? ""));
  const filtering = hasBugFilters(filters);

  function createIssue(rootId: string | null, parent?: BugIssue, report?: string) {
    const id = "bug-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), (value) => value.toString(16).padStart(2, "0")).join("");
    const first = report?.split(/[。！？\n]/, 1)[0].trim() || report || "新分支";
    const chars = Array.from(first);
    const title = chars.length > 42 ? chars.slice(0, 42).join("") + "…" : first;
    const selectedTags = (filters.tags ?? []).filter((tag): tag is string => tag !== null);
    const entry: BugIssue = {
      id, parentId: parent?.id ?? null, title, report, status: "待处理",
      // Only a single selected tag is auto-applied; multiple tag filters and the 无标签
      // sentinel are never stamped onto new tasks (无标签-only keeps them tagless so they stay visible).
      tags: filters.tags?.length && selectedTags.length === 0
        ? []
        : selectedTags.length === 1
          ? [...new Set([...tagsFor(parent), selectedTags[0]])]
          : tagsFor(parent),
      createdAt: new Date().toISOString(),
      debug: Object.fromEntries(debugFields.map(([key]) => [key, ""])),
    };
    updateIssues((current) => [...current, entry]);
    if (!matchesBugFilters(entry, filters)) onResetFilters();
    if (parent) {
      setFolded((current) => {
        const next = new Set(current);
        const seen = new Set<string>();
        for (let entry: BugIssue | undefined = parent; entry && !seen.has(entry.id); entry = entry.parentId ? byId.get(entry.parentId) : undefined) {
          seen.add(entry.id);
          next.delete(entry.id);
        }
        return next;
      });
    }
    setSelection({rootId: rootId ?? id, issueId: id});
    setRenameId(parent ? id : null);
    setDraft(null);
  }

  function submitRoot(event: FormEvent) {
    event.preventDefault();
    if (!editable || !draft?.trim()) return;
    createIssue(null, undefined, draft.trim());
  }

  function patchIssue(id: string, patch: Partial<BugIssue>) {
    updateIssues((current) => current.map((entry) => entry.id === id ? {...entry, ...patch} : entry));
  }

  function deleteIssue(target: BugIssue) {
    const doomed = new Set([target.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const entry of issues) {
        if (entry.parentId && doomed.has(entry.parentId) && !doomed.has(entry.id)) {
          doomed.add(entry.id);
          grew = true;
        }
      }
    }
    updateIssues((current) => current.filter((entry) => !doomed.has(entry.id)));
    setFolded((current) => {
      const next = new Set(current);
      for (const id of doomed) next.delete(id);
      return next;
    });
    setSelection((current) => current && doomed.has(current.issueId) ? null : current);
    setRenameId((current) => current && doomed.has(current) ? null : current);
    setDraft(null);
  }

  function editTags(target: BugIssue) {
    workspace.dialogs.showTextDialog({
      title: "编辑任务标签",
      description: "用逗号分隔标签。",
      initialValue: tagsFor(target).join("，"),
      validateInput: () => true,
      onCancel: "close",
      onConfirm: (value) => {
        const tags = [...new Set(value.split(/[，,]/).map((part) => part.trim()).filter(Boolean))];
        updateIssues((current) => current.map((entry) => entry.id === target.id ? { ...entry, tags } : entry));
      },
    });
  }

  function copyIssue(target: BugIssue) {
    const context = data.context as { noteId?: string; blockId?: string } | undefined;
    const link = context?.noteId && context.blockId ? `orx-note://${context.noteId}#${context.blockId}` : "当前 Noted 笔记的任务列表组件";
    const source = target.parentId ? byId.get(target.parentId) : undefined;
    void copyToClipboard([
      `请排查 ${link} 的任务「${target.title}」。`,
      `条目 ID：${target.id}`,
      source ? `父条目：${source.title}（${source.id}）` : "",
      `状态：${target.status || "待处理"}`,
      tagsFor(target).length ? `标签：${tagsFor(target).join("、")}` : "",
      bugPriority(target) ? `优先级：${BUG_PRIORITIES.find(([value]) => value === target.priority)?.[1]}` : "",
      ...bodyText(initialBody(target)),
      "读取组件最新的 propsJson.issues，通过条目 ID 定位本条。用 update_widget_in_note 更新本条 bodyBlocks，保留已有正文、媒体、其他条目与 parentId。标明未验证的结论。",
    ].filter(Boolean).join("\n"));
  }

  function renderBranch(node: BugBranch, isRoot = false) {
    if (!group?.visible.has(node.issue.id)) return null;
    const row = node.issue;
    const children = node.children.filter((child) => group.visible.has(child.issue.id));
    const isFolded = folded.has(row.id) && !filtering;
    const disabled = !group.matches.has(row.id);
    return (
      <li key={row.id} className={isRoot ? "" : "relative ps-2 before:absolute before:start-0 before:top-4 before:w-2 before:border-t before:border-border-strong"} data-bug-branch-node={row.id}>
        <div className={`group/row flex h-8 min-w-0 items-center gap-0.5 rounded pe-0.5 ${issue?.id === row.id ? "bg-surface" : ""}`}>
          {children.length > 0 && !filtering ? (
            <CapsuleIconButton className="shrink-0" ariaLabel={isFolded ? `展开分支：${row.title}` : `折叠分支：${row.title}`}
              ariaPressed={!isFolded} onClick={() => setFolded((current) => {
                const next = new Set(current);
                if (next.has(row.id)) next.delete(row.id);
                else next.add(row.id);
                return next;
              })}
            >{isFolded ? <ChevronRight size={12}/> : <ChevronDown size={12}/>}</CapsuleIconButton>
          ) : <span aria-hidden className="mx-2 inline-block size-1.5 shrink-0 rounded-full bg-border-strong" />}
          <button type="button" disabled={disabled}
            aria-current={issue?.id === row.id ? "true" : undefined}
            className={`min-w-0 flex-1 truncate text-start text-xs disabled:text-muted ${isRoot ? "font-medium" : ""}`}
            title={row.title}
            onClick={() => {
              setSelection({rootId: group.root.id, issueId: row.id});
              setRenameId(null);
              setDraft(null);
            }}
          >{row.title}</button>
          {editable && !disabled && (
            <>
              <CapsuleIconButton className="shrink-0" title={`为「${row.title}」新建分支`}
                onClick={() => createIssue(group.root.id, row)}>
                <GitBranchPlus size={12}/>
              </CapsuleIconButton>
              <ConfirmDeleteButton
                ariaLabel={`删除分支：${row.title}`}
                title={`删除分支：${row.title}`}
                iconSize={12}
                buttonClassName={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted transition-opacity hover:bg-surface hover:text-text ${issue?.id === row.id ? "" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"}`}
                onDelete={() => deleteIssue(row)}
              />
            </>
          )}
        </div>
        {children.length > 0 && !isFolded && (
          <ul className="ms-3 border-s border-border-strong">
            {children.map((child) => renderBranch(child))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <div className="@container" data-bug-ledger-panes>
      <div className="grid min-w-0 grid-cols-2 border-t border-border-variant/60 @min-[590px]:grid-cols-[minmax(132px,0.9fr)_minmax(144px,1fr)_minmax(240px,2fr)]">
        <section aria-label="主任务" className="min-w-0">
          <h3 className="border-b border-border-variant/60 px-2.5 py-2 text-xs font-medium text-subtext">主任务</h3>
          <div className="max-h-52 overflow-y-auto px-1.5 py-1 @min-[590px]:max-h-[31rem]">
            {groups.map(({ root, matches, descendants, fixed }) => (
              <button key={root.id} type="button"
                aria-current={group?.root.id === root.id ? "true" : undefined}
                onClick={() => {
                  setSelection({rootId: root.id, issueId: matches.values().next().value ?? root.id});
                  setRenameId(null);
                  setDraft(null);
                }}
                className={`flex w-full min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-start text-xs hover:bg-surface ${group?.root.id === root.id ? "bg-surface text-text" : "text-subtext"}`}
              >
                <span className="min-w-0 flex-1 truncate" title={root.title}>{root.title}</span>
                {bugPriority(root) && <span className="shrink-0 text-subtext">{BUG_PRIORITIES.find(([value]) => value === root.priority)?.[1]}</span>}
                {descendants > 0 && <span className="shrink-0 text-muted" title={`${descendants} 个子任务：已修复 ${fixed}，未修复 ${descendants - fixed}`}>{fixed}/{descendants}</span>}
              </button>
            ))}
            {groups.length === 0 && <p className="px-1.5 py-2 text-xs text-muted">{filtering ? "没有匹配的任务" : "暂无任务"}</p>}
          </div>
        </section>

        <section aria-label="子任务" className="min-w-0 border-s border-border-variant/60">
          <h3 className="border-b border-border-variant/60 px-2.5 py-2 text-xs font-medium text-subtext">子任务</h3>
          <div className="max-h-52 overflow-y-auto px-1.5 py-1 @min-[590px]:max-h-[31rem]">
            {group && <ul>{renderBranch(group.tree, true)}</ul>}
          </div>
        </section>

        <section aria-label="任务正文" className="col-span-2 flex min-w-0 flex-col border-t border-border-variant/60 @min-[590px]:col-span-1 @min-[590px]:border-s @min-[590px]:border-t-0">
          {draft !== null ? (
            <form className="flex min-w-0 flex-col gap-2 p-3" onSubmit={submitRoot}>
              <div className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="grid size-5 shrink-0 place-items-center rounded-md bg-amber-500/10 text-amber-500"><Flag size={12}/></span>
                <span className="shrink-0 font-medium text-text">新建主任务</span>
                <span className="min-w-0 truncate text-[10.5px] text-muted">描述现象，标题会自动生成</span>
              </div>
              <div className="rounded-xl border border-border-variant/70 bg-surface/35 p-2.5 transition-colors focus-within:border-border focus-within:bg-surface/55">
                <textarea id={draftId} autoFocus rows={3} value={draft} aria-label="任务描述"
                  placeholder="发生了什么？"
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      submitRoot(event);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setDraft(null);
                    }
                  }}
                  className="orx-ghost-input block w-full resize-none text-sm leading-relaxed text-text placeholder:text-muted"
                />
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-muted">Enter 创建 · Shift+Enter 换行</span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" className="h-6.5 rounded-md px-2 text-[11px] text-subtext transition-colors hover:bg-surface hover:text-text" onClick={() => setDraft(null)}>取消</button>
                    <button type="submit" className="h-6.5 rounded-md bg-text px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40" disabled={!draft.trim()}>创建</button>
                  </div>
                </div>
              </div>
            </form>
          ) : issue && (
            <>
              <div className="flex min-w-0 items-center gap-1 border-b border-border-variant/60 px-3 py-1.5">
                {editable ? <IssueTitle key={issue.id} issue={issue} autofocus={renameId === issue.id}
                  onRename={(title) => patchIssue(issue.id, {title})}
                /> : <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-text" title={issue.title}>{issue.title}</h3>}
                {editable && (
                  <Menu.Root>
                    <Menu.Trigger aria-label="设置优先级" title={BUG_PRIORITIES.find(([key]) => key === issue.priority)?.[1] ?? "设置优先级"}
                      className={`grid size-6 shrink-0 place-items-center rounded hover:bg-surface ${bugPriority(issue) ? "text-text" : "text-muted"}`}>
                      <Flag size={12} />
                    </Menu.Trigger>
                    <Menu.Portal container={portalContainer}>
                      <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-100">
                        <Menu.Popup aria-label="优先级" className="option-menu min-w-32 rounded-md border border-border bg-background p-1 shadow-menu outline-none">
                          <Menu.RadioGroup value={bugPriority(issue) ?? ""} onValueChange={(value) => patchIssue(issue.id, {priority: (value || undefined) as BugPriority | undefined})}>
                            {([...BUG_PRIORITIES, ["", "未设置"]] as const).map(([value, label]) => (
                              <Menu.RadioItem key={value} value={value} closeOnClick nativeButton render={<MenuItem size="compact" className="justify-between gap-2 data-highlighted:bg-surface" />}>
                                {label}<Menu.RadioItemIndicator><Check size={12}/></Menu.RadioItemIndicator>
                              </Menu.RadioItem>
                            ))}
                          </Menu.RadioGroup>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>
                )}
                {editable ? (
                  <Menu.Root>
                    <Menu.Trigger
                      aria-label="设置状态"
                      title="设置状态"
                      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-opacity hover:opacity-80 ${statusTone[bugStatus(issue)]}`}
                    >
                      <span className={`size-1.5 rounded-full ${statusDot[bugStatus(issue)]}`} />
                      <span>{bugStatus(issue)}</span>
                      <ChevronDown size={10} className="opacity-60" />
                    </Menu.Trigger>
                    <Menu.Portal container={portalContainer}>
                      <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-100">
                        <Menu.Popup aria-label="状态" className="option-menu min-w-28 rounded-md border border-border bg-background p-1 shadow-menu outline-none">
                          <Menu.RadioGroup value={bugStatus(issue)} onValueChange={(value) => patchIssue(issue.id, {status: value as BugStatus})}>
                            {BUG_STATUSES.map((status) => (
                              <Menu.RadioItem key={status} value={status} closeOnClick nativeButton render={<MenuItem size="compact" className="justify-between gap-2 data-highlighted:bg-surface" />}>
                                <span className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${statusDot[status]}`} />{status}</span>
                                <Menu.RadioItemIndicator><Check size={12}/></Menu.RadioItemIndicator>
                              </Menu.RadioItem>
                            ))}
                          </Menu.RadioGroup>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>
                ) : (
                  <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${statusTone[bugStatus(issue)]}`}>
                    <span className={`size-1.5 rounded-full ${statusDot[bugStatus(issue)]}`} />
                    {bugStatus(issue)}
                  </span>
                )}
                <CapsuleIconButton className="shrink-0" title="复制给 Agent" onClick={() => copyIssue(issue)}><Copy size={12}/></CapsuleIconButton>
                {editable && <CapsuleIconButton className="shrink-0" title="编辑标签" onClick={() => editTags(issue)}><Tag size={12}/></CapsuleIconButton>}
              </div>
              <div className="max-h-[31rem] min-w-0 overflow-y-auto">
                <IssueEditor key={issue.id} issue={issue} editable={editable} dark={dark}
                  onSave={(blocks) => patchIssue(issue.id, {bodyBlocks:blocks})}
                />
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
