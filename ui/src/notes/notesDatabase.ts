import type { KnowledgeNote } from "./notesStore.ts";

export type NoteDatabasePropertyType =
  | "title"
  | "text"
  | "number"
  | "select"
  | "multi_select"
  | "status"
  | "checkbox"
  | "date"
  | "url"
  | "formula";

export interface NoteDatabaseOption {
  id: string;
  name: string;
  color?: string;
}

export interface NoteDatabaseProperty {
  id: string;
  name: string;
  type: NoteDatabasePropertyType;
  options?: NoteDatabaseOption[];
  formula?: string;
  width?: number;
}

export type NoteDatabaseFilterOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "isEmpty"
  | "isNotEmpty";

export type NoteDatabaseFilterExpr =
  | { op: "and" | "or"; items: NoteDatabaseFilterExpr[] }
  | { op: NoteDatabaseFilterOp; propertyId: string; value?: unknown };

export interface NoteDatabaseSort {
  propertyId: string;
  direction: "ASC" | "DESC";
}

export interface NoteDatabaseView {
  id: string;
  name: string;
  type: "table" | "board" | "debug";
  filters?: NoteDatabaseFilterExpr | null;
  sorts?: NoteDatabaseSort[];
  groupByPropertyId?: string | null;
  hiddenPropertyIds?: string[];
}

export interface NoteDatabaseConfig {
  version: 1;
  properties: NoteDatabaseProperty[];
  views: NoteDatabaseView[];
  defaultViewId: string;
}

export type NoteDatabasePresetId = "experiments" | "papers" | "bugs" | "debug";

export const NOTE_DATABASE_PRESETS: Record<
  NoteDatabasePresetId,
  { label: string; icon: string; config: () => NoteDatabaseConfig }
> = {
  experiments: {
    label: "消融实验表",
    icon: "🧪",
    config: () => ({
      version: 1,
      defaultViewId: "view_table",
      properties: [
        { id: "title", name: "实验名称", type: "title", width: 210 },
        {
          id: "status",
          name: "状态",
          type: "status",
          width: 110,
          options: [
            { id: "todo", name: "待跑", color: "gray" },
            { id: "running", name: "运行中", color: "blue" },
            { id: "done", name: "已完成", color: "green" },
            { id: "dropped", name: "放弃", color: "red" },
          ],
        },
        { id: "baseline", name: "Baseline", type: "number", width: 100 },
        { id: "metric", name: "主指标", type: "number", width: 100 },
        { id: "gain", name: "增益 (公式)", type: "formula", formula: 'round(prop("主指标") - prop("Baseline"), 3)', width: 110 },
        { id: "gpu", name: "卡型/显存", type: "text", width: 130 },
        { id: "date", name: "日期", type: "date", width: 115 },
      ],
      views: [
        { id: "view_table", name: "表格", type: "table", sorts: [{ propertyId: "metric", direction: "DESC" }] },
        { id: "view_board", name: "看板", type: "board", groupByPropertyId: "status" },
      ],
    }),
  },
  papers: {
    label: "论文精读表",
    icon: "📚",
    config: () => ({
      version: 1,
      defaultViewId: "view_table",
      properties: [
        { id: "title", name: "论文标题", type: "title", width: 230 },
        {
          id: "status",
          name: "阅读进度",
          type: "status",
          width: 110,
          options: [
            { id: "inbox", name: "待读", color: "gray" },
            { id: "reading", name: "精读中", color: "amber" },
            { id: "done", name: "已归档", color: "green" },
          ],
        },
        { id: "venue", name: "会议/年份", type: "text", width: 120 },
        { id: "score", name: "启发度", type: "number", width: 90 },
        { id: "repro", name: "已复现", type: "checkbox", width: 80 },
        { id: "url", name: "链接", type: "url", width: 160 },
      ],
      views: [
        { id: "view_table", name: "文献表格", type: "table", sorts: [{ propertyId: "score", direction: "DESC" }] },
        { id: "view_board", name: "阅读看板", type: "board", groupByPropertyId: "status" },
      ],
    }),
  },
  debug: {
    label: "Debug 日志",
    icon: "🛠️",
    config: () => ({
      version: 1,
      defaultViewId: "view_debug",
      properties: [
        { id: "title", name: "问题", type: "title" },
        {
          id: "status",
          name: "状态",
          type: "status",
          options: [
            { id: "open", name: "待排查", color: "gray" },
            { id: "doing", name: "排查中", color: "amber" },
            { id: "fixed", name: "已修复", color: "green" },
          ],
        },
        { id: "module", name: "模块", type: "text" },
        { id: "symptom", name: "现象", type: "text" },
        { id: "cause", name: "根因", type: "text" },
        { id: "resolution", name: "修复", type: "text" },
        { id: "verification", name: "验证", type: "text" },
      ],
      views: [{ id: "view_debug", name: "排查记录", type: "debug" }],
    }),
  },
  bugs: {
    label: "Bug 追踪板",
    icon: "🐞",
    config: () => ({
      version: 1,
      defaultViewId: "view_board",
      properties: [
        { id: "title", name: "问题描述", type: "title", width: 240 },
        {
          id: "status",
          name: "状态",
          type: "status",
          width: 110,
          options: [
            { id: "open", name: "待修复", color: "red" },
            { id: "doing", name: "处理中", color: "amber" },
            { id: "fixed", name: "已修复", color: "green" },
          ],
        },
        {
          id: "priority",
          name: "优先级",
          type: "select",
          width: 95,
          options: [
            { id: "p0", name: "P0", color: "red" },
            { id: "p1", name: "P1", color: "amber" },
            { id: "p2", name: "P2", color: "gray" },
          ],
        },
        { id: "verified", name: "已验收", type: "checkbox", width: 80 },
        { id: "module", name: "模块", type: "text", width: 130 },
      ],
      views: [
        { id: "view_board", name: "状态看板", type: "board", groupByPropertyId: "status" },
        { id: "view_table", name: "清单表", type: "table" },
      ],
    }),
  },
};

export function buildPresetDatabaseConfig(preset: NoteDatabasePresetId = "experiments"): NoteDatabaseConfig {
  return (NOTE_DATABASE_PRESETS[preset] ?? NOTE_DATABASE_PRESETS.experiments).config();
}

// ---------------------------------------------------------------------------
// Safe Zero-`eval` Recursive-Descent Formula Evaluator (Notion N2 subset)
// Supports: + - * / % == != > >= < <= && || ! ( ) prop("Name") & safe builtins
// ---------------------------------------------------------------------------

type Token =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "id"; v: string }
  | { k: "op"; v: string }
  | { k: "eof" };

function tokenizeFormula(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let s = "";
      while (i < src.length && src[i] !== q) {
        if (src[i] === "\\" && i + 1 < src.length) {
          i += 1;
          s += src[i];
        } else {
          s += src[i];
        }
        i += 1;
      }
      if (i < src.length) i += 1;
      out.push({ k: "str", v: s });
      continue;
    }
    if (/\d/.test(ch) || (ch === "." && /\d/.test(src[i + 1] ?? ""))) {
      let num = "";
      while (i < src.length && /[\d.]/.test(src[i])) {
        num += src[i];
        i += 1;
      }
      out.push({ k: "num", v: Number(num) });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", ">=", "<=", "&&", "||"].includes(two)) {
      out.push({ k: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%()!,<>".includes(ch)) {
      out.push({ k: "op", v: ch });
      i += 1;
      continue;
    }
    if (/[a-zA-Z_\u4e00-\u9fff]/.test(ch)) {
      let id = "";
      while (i < src.length && /[a-zA-Z0-9_\u4e00-\u9fff]/.test(src[i])) {
        id += src[i];
        i += 1;
      }
      out.push({ k: "id", v: id });
      continue;
    }
    throw new Error(`Unexpected token: ${ch}`);
  }
  out.push({ k: "eof" });
  return out;
}

function toNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function evaluateDatabaseFormula(
  expression: string,
  lookupProp: (nameOrId: string) => unknown,
): { value: unknown; error?: string } {
  const trimmed = String(expression ?? "").trim();
  if (!trimmed) return { value: null };
  try {
    const tokens = tokenizeFormula(trimmed);
    let pos = 0;
    let steps = 0;
    const guard = () => {
      steps += 1;
      if (steps > 400) throw new Error("Formula step limit exceeded");
    };
    const peek = () => tokens[pos] ?? { k: "eof" as const };
    const next = () => tokens[pos++] ?? { k: "eof" as const };
    const matchOp = (op: string) => {
      const t = peek();
      if (t.k === "op" && t.v === op) {
        pos += 1;
        return true;
      }
      return false;
    };

    const parseOr = (): unknown => {
      guard();
      let left = parseAnd();
      while (matchOp("||")) {
        const right = parseAnd();
        left = Boolean(left) || Boolean(right);
      }
      return left;
    };

    const parseAnd = (): unknown => {
      guard();
      let left = parseCmp();
      while (matchOp("&&")) {
        const right = parseCmp();
        left = Boolean(left) && Boolean(right);
      }
      return left;
    };

    const parseCmp = (): unknown => {
      guard();
      let left = parseAdd();
      const t = peek();
      if (t.k === "op" && ["==", "!=", ">", ">=", "<", "<="].includes(t.v)) {
        next();
        const right = parseAdd();
        switch (t.v) {
          case "==":
            return left === right || String(left ?? "") === String(right ?? "");
          case "!=":
            return !(left === right || String(left ?? "") === String(right ?? ""));
          case ">":
            return toNum(left) > toNum(right);
          case ">=":
            return toNum(left) >= toNum(right);
          case "<":
            return toNum(left) < toNum(right);
          case "<=":
            return toNum(left) <= toNum(right);
        }
      }
      return left;
    };

    const parseAdd = (): unknown => {
      guard();
      let left = parseMul();
      while (true) {
        if (matchOp("+")) {
          const right = parseMul();
          left =
            typeof left === "string" || typeof right === "string"
              ? `${left ?? ""}${right ?? ""}`
              : toNum(left) + toNum(right);
        } else if (matchOp("-")) {
          left = toNum(left) - toNum(parseMul());
        } else break;
      }
      return left;
    };

    const parseMul = (): unknown => {
      guard();
      let left = parseUnary();
      while (true) {
        if (matchOp("*")) left = toNum(left) * toNum(parseUnary());
        else if (matchOp("/")) {
          const d = toNum(parseUnary());
          left = d === 0 ? null : toNum(left) / d;
        } else if (matchOp("%")) {
          const d = toNum(parseUnary());
          left = d === 0 ? null : toNum(left) % d;
        } else break;
      }
      return left;
    };

    const parseUnary = (): unknown => {
      guard();
      if (matchOp("!")) return !parseUnary();
      if (matchOp("-")) return -toNum(parseUnary());
      if (matchOp("+")) return toNum(parseUnary());
      return parsePrimary();
    };

    const callFn = (fn: string, args: unknown[]): unknown => {
      switch (fn.toLowerCase()) {
        case "prop":
          return lookupProp(String(args[0] ?? ""));
        case "if":
          return args[0] ? (args[1] ?? null) : (args[2] ?? null);
        case "round": {
          const n = toNum(args[0]);
          const digits = args.length > 1 ? Math.max(0, Math.min(8, Math.round(toNum(args[1])))) : 0;
          const factor = 10 ** digits;
          return Math.round(n * factor) / factor;
        }
        case "floor":
          return Math.floor(toNum(args[0]));
        case "ceil":
          return Math.ceil(toNum(args[0]));
        case "abs":
          return Math.abs(toNum(args[0]));
        case "min":
          return args.length ? Math.min(...args.map(toNum)) : 0;
        case "max":
          return args.length ? Math.max(...args.map(toNum)) : 0;
        case "sum":
          return args.reduce<number>((s, x) => s + toNum(x), 0);
        case "len":
        case "length":
          return Array.isArray(args[0]) ? args[0].length : String(args[0] ?? "").length;
        case "concat":
          return args.map((x) => String(x ?? "")).join("");
        case "contains":
          return String(args[0] ?? "").toLowerCase().includes(String(args[1] ?? "").toLowerCase());
        case "empty":
          return args[0] === null || args[0] === undefined || String(args[0]).trim() === "";
        case "lower":
          return String(args[0] ?? "").toLowerCase();
        case "upper":
          return String(args[0] ?? "").toUpperCase();
        case "today":
          return new Date().toISOString().slice(0, 10);
        default:
          throw new Error(`Unknown function: ${fn}`);
      }
    };

    const parsePrimary = (): unknown => {
      guard();
      const t = next();
      if (t.k === "num" || t.k === "str") return t.v;
      if (t.k === "op" && t.v === "(") {
        const val = parseOr();
        if (!matchOp(")")) throw new Error("Missing closing ')'");
        return val;
      }
      if (t.k === "id") {
        if (t.v === "true") return true;
        if (t.v === "false") return false;
        if (t.v === "null") return null;
        if (matchOp("(")) {
          const args: unknown[] = [];
          if (!matchOp(")")) {
            do {
              args.push(parseOr());
            } while (matchOp(","));
            if (!matchOp(")")) throw new Error(`Missing ')' in ${t.v}()`);
          }
          return callFn(t.v, args);
        }
        return lookupProp(t.v);
      }
      throw new Error("Unexpected end of formula");
    };

    const value = parseOr();
    return { value };
  } catch (err) {
    return { value: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface EvaluatedDatabaseRow {
  note: KnowledgeNote;
  values: Record<string, unknown>;
  formulaErrors: Record<string, string>;
}

export function evaluateRowValues(
  note: KnowledgeNote,
  config: NoteDatabaseConfig,
): EvaluatedDatabaseRow {
  const rawProps = note.props ?? {};
  const values: Record<string, unknown> = {};
  const formulaErrors: Record<string, string> = {};
  const byName = new Map<string, string>();

  for (const prop of config.properties) {
    byName.set(prop.name.toLowerCase(), prop.id);
    if (prop.type === "title") {
      values[prop.id] = note.title || "未命名记录";
    } else if (prop.type !== "formula") {
      values[prop.id] = rawProps[prop.id] ?? null;
    }
  }

  for (const prop of config.properties) {
    if (prop.type !== "formula") continue;
    const res = evaluateDatabaseFormula(prop.formula ?? "", (key) => {
      if (key in values) return values[key];
      const mapped = byName.get(key.toLowerCase());
      return mapped ? values[mapped] : rawProps[key] ?? null;
    });
    values[prop.id] = res.value;
    if (res.error) formulaErrors[prop.id] = res.error;
  }

  return { note, values, formulaErrors };
}

function isEmptyVal(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

export function matchesDatabaseFilter(
  row: EvaluatedDatabaseRow,
  expr: NoteDatabaseFilterExpr | null | undefined,
): boolean {
  if (!expr) return true;
  if ("items" in expr) {
    return expr.op === "and"
      ? expr.items.every((item) => matchesDatabaseFilter(row, item))
      : expr.items.some((item) => matchesDatabaseFilter(row, item));
  }
  const v = row.values[expr.propertyId];
  const target = expr.value;
  switch (expr.op) {
    case "isEmpty":
      return isEmptyVal(v);
    case "isNotEmpty":
      return !isEmptyVal(v);
    case "eq":
      return String(v ?? "").toLowerCase() === String(target ?? "").toLowerCase();
    case "neq":
      return String(v ?? "").toLowerCase() !== String(target ?? "").toLowerCase();
    case "contains":
      return String(v ?? "").toLowerCase().includes(String(target ?? "").toLowerCase());
    case "not_contains":
      return !String(v ?? "").toLowerCase().includes(String(target ?? "").toLowerCase());
    case "gt":
      return toNum(v) > toNum(target);
    case "gte":
      return toNum(v) >= toNum(target);
    case "lt":
      return toNum(v) < toNum(target);
    case "lte":
      return toNum(v) <= toNum(target);
    default:
      return true;
  }
}

export function queryDatabaseRows(
  databaseNote: KnowledgeNote,
  allNotes: readonly KnowledgeNote[],
  opts?: {
    viewId?: string | null;
    filter?: NoteDatabaseFilterExpr | null;
    sorts?: readonly NoteDatabaseSort[] | null;
    searchQuery?: string;
    limit?: number;
  },
): EvaluatedDatabaseRow[] {
  const config = databaseNote.database;
  if (!config) return [];
  const activeView =
    (opts?.viewId ? config.views.find((v) => v.id === opts.viewId) : null) ??
    config.views.find((v) => v.id === config.defaultViewId) ??
    config.views[0] ??
    null;

  const filterExpr = opts?.filter !== undefined ? opts.filter : activeView?.filters ?? null;
  const sorts = opts?.sorts !== undefined ? opts.sorts ?? [] : activeView?.sorts ?? [];
  const q = (opts?.searchQuery ?? "").trim().toLowerCase();

  let rows = allNotes
    .filter((n) => !n.deletedAt && n.databaseId === databaseNote.id)
    .map((n) => evaluateRowValues(n, config))
    .filter((r) => matchesDatabaseFilter(r, filterExpr));

  if (q) {
    rows = rows.filter((r) =>
      Object.values(r.values).some((v) => String(v ?? "").toLowerCase().includes(q)),
    );
  }

  if (sorts.length > 0) {
    rows.sort((a, b) => {
      for (const s of sorts) {
        const av = a.values[s.propertyId];
        const bv = b.values[s.propertyId];
        const dir = s.direction === "DESC" ? -1 : 1;
        if (av === bv) continue;
        if (isEmptyVal(av)) return 1;
        if (isEmptyVal(bv)) return -1;
        if (typeof av === "number" && typeof bv === "number") {
          return (av - bv) * dir;
        }
        const cmp = String(av).localeCompare(String(bv), "zh-CN", { numeric: true });
        if (cmp !== 0) return cmp * dir;
      }
      return b.note.updatedAt - a.note.updatedAt;
    });
  } else {
    rows.sort((a, b) => b.note.updatedAt - a.note.updatedAt);
  }

  return opts?.limit && opts.limit > 0 ? rows.slice(0, opts.limit) : rows;
}
