import { useContext, useEffect, useRef, useState, type DragEvent } from "react";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { Menu } from "@base-ui/react/menu";
import {
  ChevronDown,
  ChevronRight,
  FileCode,
  FlaskConical,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MessagesSquare,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ScrollText,
  Users,
  X,
} from "lucide-react";
import { WorkspaceDomContext } from "../WorkspaceDom";
import { m } from "../paraglide/messages.js";
import { TAB_GROUP_PALETTES, findTabGroup, type ChatTabGroup, type TabGroupPalette } from "../tabGroups";
import type { SideChatRailItem, SideChatRailItemKind } from "./SideChatTabRail";
import { IconButton, MenuItem, Tooltip } from "./ui";

const SIDE_CHAT_DRAG_MIME = "application/x-openresearch-side-chat";

function OutputKindIcon({ kind }: { kind: SideChatRailItemKind }) {
  if (kind === "file") return <FileCode size={12} className="shrink-0 text-muted" />;
  if (kind === "experiment") return <FlaskConical size={12} className="shrink-0 text-muted" />;
  if (kind === "plan") return <ScrollText size={12} className="shrink-0 text-muted" />;
  if (kind === "subagent") return <Users size={12} className="shrink-0 text-muted" />;
  if (kind === "code") return <Folder size={12} className="shrink-0 text-muted" />;
  return null;
}

export function SideChatTabBar({
  items,
  groups,
  collapsed,
  onToggleRail,
  onSelectItem,
  onCloseItem,
  onNewSideChat,
  onCreateGroup,
  onToggleGroupCollapse,
  onRenameGroup,
  onUngroup,
  onAssignToGroup,
  onRemoveFromGroup,
  onGroupTabs,
}: {
  items: readonly SideChatRailItem[];
  groups: readonly ChatTabGroup[];
  collapsed: boolean;
  onToggleRail: () => void;
  onSelectItem: (item: SideChatRailItem) => void;
  onCloseItem: (item: SideChatRailItem) => void;
  onNewSideChat: (groupId?: string) => void;
  onCreateGroup: (tabKey?: string) => void;
  onToggleGroupCollapse: (groupId: string) => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onUngroup: (groupId: string) => void;
  onAssignToGroup: (tabKey: string, groupId: string) => void;
  onRemoveFromGroup: (tabKey: string) => void;
  onGroupTabs?: (sourceKey: string, targetKey: string) => void;
}) {
  const { portalContainer } = useContext(WorkspaceDomContext);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [groupMenu, setGroupMenu] = useState<{ group: ChatTabGroup; x: number; y: number } | null>(null);
  const [itemMenu, setItemMenu] = useState<{ item: SideChatRailItem; x: number; y: number } | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editingGroupId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [editingGroupId]);

  const isTabDrag = (dataTransfer: DataTransfer) => dataTransfer.types.includes(SIDE_CHAT_DRAG_MIME);

  const dropTab = (event: DragEvent, action: (tabKey: string) => void) => {
    setDragOverTarget(null);
    const tabKey = event.dataTransfer.getData(SIDE_CHAT_DRAG_MIME);
    if (!tabKey) return;
    event.preventDefault();
    action(tabKey);
  };

  const commitRename = (group: ChatTabGroup) => {
    setEditingGroupId(null);
    const trimmed = draftName.trim();
    if (trimmed !== group.name) onRenameGroup(group.id, trimmed);
  };

  const startRename = (group: ChatTabGroup) => {
    setDraftName(group.name);
    setEditingGroupId(group.id);
  };

  const renderTab = (item: SideChatRailItem, palette?: TabGroupPalette, groupId?: string) => {
    const tabDropKey = `tab:${item.key}`;
    const isTabDropTarget = dragOverTarget === tabDropKey;
    return (
    <div
      key={item.key}
      role="tab"
      tabIndex={0}
      aria-selected={item.active}
      data-side-chat-tab={item.key}
      data-active={item.active ? "true" : undefined}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(SIDE_CHAT_DRAG_MIME, item.key);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(event) => {
        if (!isTabDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        if (dragOverTarget !== tabDropKey) setDragOverTarget(tabDropKey);
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        if (dragOverTarget === tabDropKey) setDragOverTarget(null);
      }}
      onDrop={(event) => {
        event.stopPropagation();
        dropTab(event, (sourceKey) => {
          if (sourceKey === item.key) return;
          if (groupId) {
            onAssignToGroup(sourceKey, groupId);
          } else if (onGroupTabs) {
            onGroupTabs(sourceKey, item.key);
          }
        });
      }}
      onDragEnd={() => setDragOverTarget(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setItemMenu({ item, x: event.clientX, y: event.clientY });
      }}
      onClick={() => onSelectItem(item)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelectItem(item);
      }}
      className={`group/side-tab relative flex h-7 max-w-40 shrink-0 cursor-pointer items-center gap-1 rounded-md border ps-1.5 pe-1 text-xs transition-colors select-none ${
        isTabDropTarget
          ? "border-focus bg-surface ring-1 ring-focus text-text"
          : item.active
            ? "border-border-strong bg-panel font-medium text-text"
            : "border-transparent text-subtext hover:bg-surface hover:text-text"
      }`}
    >
      {item.kind === "side" ? (
        <MessagesSquare size={12} className={`shrink-0 text-muted ${item.busy ? "tool-running-shimmer" : ""}`} />
      ) : (
        <OutputKindIcon kind={item.kind} />
      )}
      <span className={`min-w-0 truncate ${item.busy ? "tool-running-shimmer" : ""}`}>{item.title}</span>
      <button
        type="button"
        aria-label={m.sidebar_tab_groups()}
        onClick={(event) => {
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          setItemMenu({ item, x: rect.left, y: rect.bottom + 4 });
        }}
        className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-sm text-muted opacity-0 transition-opacity hover:bg-hover-strong hover:text-text group-hover/side-tab:opacity-100 group-focus-within/side-tab:opacity-100 focus-visible:opacity-100"
      >
        <FolderInput size={11} />
      </button>
      <button
        type="button"
        aria-label={m.closable_tab_close_tab()}
        onClick={(event) => {
          event.stopPropagation();
          onCloseItem(item);
        }}
        className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-sm text-muted opacity-0 transition-opacity hover:bg-hover-strong hover:text-text group-hover/side-tab:opacity-100 group-focus-within/side-tab:opacity-100 focus-visible:opacity-100"
      >
        <X size={11} />
      </button>
      {palette && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full"
          style={{ background: palette.accent }}
        />
      )}
    </div>
    );
  };

  if (collapsed) {
    const activeItem = items.find((item) => item.active);
    const activeGroup = activeItem ? findTabGroup(groups, activeItem.key) : undefined;
    const activePalette = activeGroup ? TAB_GROUP_PALETTES[activeGroup.color] : undefined;
    return (
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border-variant bg-background px-1.5">
        <Tooltip content={m.side_chat_open()}>
          <IconButton size="small" aria-label={m.side_chat_open()} onClick={onToggleRail}>
            <PanelLeftOpen size={14} />
          </IconButton>
        </Tooltip>
        <span className="shrink-0 truncate text-xs font-medium text-subtext">{m.side_chat_open()}</span>
        <Tooltip content={m.chat_panel_new_chat()}>
          <IconButton size="small" aria-label={m.chat_panel_new_chat()} onClick={() => onNewSideChat()}>
            <Plus size={14} />
          </IconButton>
        </Tooltip>
        <div
          role="tablist"
          aria-label={m.side_chat_open()}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:thin]"
        >
          {activeItem ? renderTab(activeItem, activePalette) : null}
        </div>
      </div>
    );
  }

  const itemByKey = new Map(items.map((item) => [item.key, item] as const));
  const groupedKeys = new Set<string>();
  const renderedGroups = groups.map((group) => {
    const members = group.tabKeys
      .map((key) => itemByKey.get(key))
      .filter((item): item is SideChatRailItem => Boolean(item));
    members.forEach((item) => groupedKeys.add(item.key));
    return { group, members };
  });
  const ungroupedItems = items.filter((item) => !groupedKeys.has(item.key));
  const menuItem = <MenuItem size="compact" className="data-highlighted:bg-surface" />;
  const menuActiveGroup = itemMenu ? findTabGroup(groups, itemMenu.item.key) : undefined;
  const otherGroups = itemMenu ? groups.filter((group) => group.id !== menuActiveGroup?.id) : [];

  return (
    <div className="flex min-h-9 shrink-0 items-center gap-1 border-b border-border-variant bg-background px-1.5 py-1 select-none">
      <span className="shrink-0 truncate pe-1 text-xs font-medium text-subtext">{m.side_chat_open()}</span>
      <div className="flex shrink-0 items-center gap-0.5 text-subtext">
        <Tooltip content={m.chat_panel_new_chat()}>
          <IconButton size="small" aria-label={m.chat_panel_new_chat()} onClick={() => onNewSideChat()}>
            <Plus size={14} />
          </IconButton>
        </Tooltip>
        <Tooltip content={m.sidebar_tab_group_new()}>
          <IconButton size="small" aria-label={m.sidebar_tab_group_new()} onClick={() => onCreateGroup()}>
            <FolderPlus size={14} />
          </IconButton>
        </Tooltip>
        <Tooltip content={m.app_close_panel()}>
          <IconButton size="small" aria-label={m.app_close_panel()} onClick={onToggleRail}>
            <PanelLeftClose size={14} />
          </IconButton>
        </Tooltip>
      </div>

      <div
        role="tablist"
        aria-label={m.side_chat_open()}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:thin]"
      >
        <div className="flex w-full min-w-max items-center gap-1">
          {renderedGroups.map(({ group, members }) => {
            const palette = TAB_GROUP_PALETTES[group.color];
            const isEditing = editingGroupId === group.id;
            const displayName = group.name.trim() || m.sidebar_tab_group_untitled();
            const isDragTarget = dragOverTarget === group.id;
            const expanded = !group.collapsed;

            return (
              <div
                key={group.id}
                data-side-chat-group={group.id}
                onDragOver={(event) => {
                  if (!isTabDrag(event.dataTransfer)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dragOverTarget !== group.id) setDragOverTarget(group.id);
                }}
                onDragLeave={(event) => {
                  const next = event.relatedTarget;
                  if (next instanceof Node && event.currentTarget.contains(next)) return;
                  if (dragOverTarget === group.id) setDragOverTarget(null);
                }}
                onDrop={(event) => dropTab(event, (tabKey) => onAssignToGroup(tabKey, group.id))}
                className="flex shrink-0 items-center gap-1"
              >
                <div
                  className={`group/group-chip flex h-7 shrink-0 items-center gap-0.5 rounded-md border px-1 text-xs transition-colors ${
                    isDragTarget ? "ring-1 ring-focus" : ""
                  }`}
                  style={{
                    background: isDragTarget ? palette.pillBorder : palette.pillBg,
                    color: palette.pillText,
                    borderColor: isDragTarget ? palette.accent : palette.pillBorder,
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setGroupMenu({ group, x: event.clientX, y: event.clientY });
                  }}
                >
                  {isEditing ? (
                    <input
                      ref={renameInputRef}
                      value={draftName}
                      onChange={(event) => setDraftName(event.target.value)}
                      onBlur={() => commitRename(group)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRename(group);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setEditingGroupId(null);
                        }
                      }}
                      className="h-6 w-24 min-w-0 rounded-sm border border-border bg-background px-1 text-xs font-medium text-text outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => onToggleGroupCollapse(group.id)}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        startRename(group);
                      }}
                      className="flex h-6 min-w-0 items-center gap-1 rounded-sm px-0.5 text-start text-xs font-medium"
                    >
                      {expanded ? (
                        <FolderOpen size={12} className="shrink-0" style={{ color: palette.accent }} />
                      ) : (
                        <Folder size={12} className="shrink-0" style={{ color: palette.accent }} />
                      )}
                      <span className="max-w-24 truncate">{displayName}</span>
                      <span className="shrink-0 tabular-nums opacity-70">{members.length}</span>
                      {expanded ? (
                        <ChevronDown size={12} className="shrink-0 opacity-60" />
                      ) : (
                        <ChevronRight size={12} className="shrink-0 opacity-60" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={displayName}
                    onClick={(event) => {
                      event.stopPropagation();
                      const rect = event.currentTarget.getBoundingClientRect();
                      setGroupMenu({ group, x: rect.left, y: rect.bottom + 4 });
                    }}
                    className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-sm opacity-0 transition-opacity hover:bg-hover-strong group-hover/group-chip:opacity-100 group-focus-within/group-chip:opacity-100 focus-visible:opacity-100"
                  >
                    <MoreHorizontal size={12} />
                  </button>
                </div>

                {members.length === 0 ? (
                  <span className="flex h-7 max-w-48 shrink-0 items-center rounded-md border border-dashed border-border-variant px-2 text-xs text-muted">
                    <span className="truncate">{m.sidebar_tab_group_empty()}</span>
                  </span>
                ) : (
                  expanded && members.map((item) => renderTab(item, palette, group.id))
                )}
              </div>
            );
          })}

          {renderedGroups.length > 0 && (
            <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border-variant" />
          )}

          <div
            data-side-chat-ungrouped
            onDragOver={(event) => {
              if (!isTabDrag(event.dataTransfer)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              if (dragOverTarget !== "ungrouped") setDragOverTarget("ungrouped");
            }}
            onDragLeave={(event) => {
              const next = event.relatedTarget;
              if (next instanceof Node && event.currentTarget.contains(next)) return;
              if (dragOverTarget === "ungrouped") setDragOverTarget(null);
            }}
            onDrop={(event) => dropTab(event, onRemoveFromGroup)}
            className={`flex h-7 min-w-8 flex-1 items-center gap-1 rounded-md px-1 transition-colors ${
              dragOverTarget === "ungrouped" ? "bg-surface outline outline-1 outline-focus" : ""
            }`}
          >
            {ungroupedItems.map((item) => renderTab(item))}
          </div>
        </div>
      </div>

      {groupMenu && (
        <DirectionProvider direction={typeof document !== "undefined" && document.documentElement.dir === "rtl" ? "rtl" : "ltr"}>
          <Menu.Root open modal={false} onOpenChange={(open) => { if (!open) setGroupMenu(null); }}>
            <Menu.Portal container={portalContainer}>
              <Menu.Positioner
                positionMethod="fixed"
                anchor={{ getBoundingClientRect: () => new DOMRect(groupMenu.x, groupMenu.y, 0, 0) }}
                side="bottom"
                align="start"
                collisionPadding={8}
                className="z-100"
              >
                <Menu.Popup
                  aria-label={groupMenu.group.name || m.sidebar_tab_group_untitled()}
                  className="option-menu min-w-44 rounded-md border border-border bg-background p-1 shadow-menu outline-none"
                  onClick={(event) => event.stopPropagation()}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  <Menu.Item nativeButton render={menuItem} onClick={() => startRename(groupMenu.group)}>
                    {m.sidebar_tab_group_rename()}
                  </Menu.Item>
                  <Menu.Item nativeButton render={menuItem} onClick={() => onNewSideChat(groupMenu.group.id)}>
                    {m.sidebar_tab_group_new_chat()}
                  </Menu.Item>
                  <Menu.Separator className="my-1 border-t border-border" />
                  <Menu.Item
                    nativeButton
                    render={<MenuItem size="compact" danger className="data-highlighted:bg-surface" />}
                    onClick={() => onUngroup(groupMenu.group.id)}
                  >
                    {m.sidebar_tab_group_ungroup()}
                  </Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </DirectionProvider>
      )}

      {itemMenu && (
        <DirectionProvider direction={typeof document !== "undefined" && document.documentElement.dir === "rtl" ? "rtl" : "ltr"}>
          <Menu.Root open modal={false} onOpenChange={(open) => { if (!open) setItemMenu(null); }}>
            <Menu.Portal container={portalContainer}>
              <Menu.Positioner
                positionMethod="fixed"
                anchor={{ getBoundingClientRect: () => new DOMRect(itemMenu.x, itemMenu.y, 0, 0) }}
                side="bottom"
                align="start"
                collisionPadding={8}
                className="z-100"
              >
                <Menu.Popup
                  aria-label={itemMenu.item.title}
                  className="option-menu min-w-44 rounded-md border border-border bg-background p-1 shadow-menu outline-none"
                  onClick={(event) => event.stopPropagation()}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  <Menu.Item nativeButton render={menuItem} onClick={() => onCreateGroup(itemMenu.item.key)}>
                    {m.sidebar_tab_group_add_to_new()}
                  </Menu.Item>
                  {otherGroups.map((group) => {
                    const name = group.name.trim() || m.sidebar_tab_group_untitled();
                    return (
                      <Menu.Item
                        key={group.id}
                        nativeButton
                        render={menuItem}
                        onClick={() => onAssignToGroup(itemMenu.item.key, group.id)}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <Folder size={12} className="shrink-0 text-muted" />
                          <span className="truncate">{m.sidebar_tab_group_move_to({ name })}</span>
                        </span>
                      </Menu.Item>
                    );
                  })}
                  {menuActiveGroup && (
                    <Menu.Item nativeButton render={menuItem} onClick={() => onRemoveFromGroup(itemMenu.item.key)}>
                      {m.sidebar_tab_group_remove()}
                    </Menu.Item>
                  )}
                  <Menu.Separator className="my-1 border-t border-border" />
                  <Menu.Item
                    nativeButton
                    render={<MenuItem size="compact" danger className="data-highlighted:bg-surface" />}
                    onClick={() => onCloseItem(itemMenu.item)}
                  >
                    {m.closable_tab_close_tab()}
                  </Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </DirectionProvider>
      )}
    </div>
  );
}
