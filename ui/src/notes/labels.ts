import { getLocale } from "../paraglide/runtime.js";

const ZH = {
  appNotes: "笔记",
  allBugTags: "全部标签",
  filterBugs: "筛选 Bug",
  newBug: "新建 Bug",
  newNote: "新建笔记",
  newFolder: "新建文件夹",
  untitled: "未命名笔记",
  untitledFolder: "新建文件夹",
  copyMarkdown: "复制 Markdown",
  deleteNote: "删除笔记",
  deleteFolder: "删除文件夹",
  emptyHint: "选择或新建一篇笔记，使用 Notion 风格折叠块记录知识点。",
} as const;

const EN = {
  appNotes: "Notes",
  allBugTags: "All tags",
  filterBugs: "Filter bugs",
  newBug: "New bug",
  newNote: "New note",
  newFolder: "New folder",
  untitled: "Untitled note",
  untitledFolder: "Folder",
  copyMarkdown: "Copy Markdown",
  deleteNote: "Delete note",
  deleteFolder: "Delete folder",
  emptyHint: "Select or create a note to capture knowledge with Notion-style toggle blocks.",
} as const;

export function notesLabels() {
  try {
    return getLocale().toLowerCase().startsWith("zh") ? ZH : EN;
  } catch {
    return ZH;
  }
}
