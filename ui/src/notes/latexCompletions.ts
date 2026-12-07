export interface LatexCompletionItem {
  command: string;
  label: string;
  /** Snippet text where `$0` marks the desired cursor offset after insertion. */
  snippet: string;
  preview: string;
}

export const LATEX_COMPLETIONS: readonly LatexCompletionItem[] = [
  { command: "\\frac", label: "分式", snippet: "\\frac{$0}{}", preview: "a/b" },
  { command: "\\mathcal", label: "花体", snippet: "\\mathcal{$0}", preview: "𝓛" },
  { command: "\\mathbb", label: "黑板粗体", snippet: "\\mathbb{$0}", preview: "𝔼, ℝ" },
  { command: "\\mathbf", label: "粗体向量", snippet: "\\mathbf{$0}", preview: "x" },
  { command: "\\text", label: "正体文本", snippet: "\\text{$0}", preview: "abc" },
  { command: "\\sum", label: "求和", snippet: "\\sum_{$0}^{}", preview: "∑" },
  { command: "\\prod", label: "连乘", snippet: "\\prod_{$0}^{}", preview: "∏" },
  { command: "\\int", label: "积分", snippet: "\\int_{$0}^{}", preview: "∫" },
  { command: "\\lim", label: "极限", snippet: "\\lim_{$0}", preview: "lim" },
  { command: "\\sqrt", label: "开方", snippet: "\\sqrt{$0}", preview: "√" },
  { command: "\\norm", label: "L2 范数", snippet: "\\left\\| $0 \\right\\|_2^2", preview: "‖·‖₂²" },
  { command: "\\left", label: "自适应括号", snippet: "\\left( $0 \\right)", preview: "( )" },
  { command: "\\expect", label: "期望", snippet: "\\mathbb{E}_{$0}\\left[  \\right]", preview: "𝔼[·]" },
  { command: "\\loss", label: "损失函数", snippet: "\\mathcal{L}_{$0}(\\theta)", preview: "𝓛(θ)" },
  { command: "\\argmin", label: "极小化自变量", snippet: "\\operatorname*{arg\\,min}_{$0}", preview: "argmin" },
  { command: "\\argmax", label: "极大化自变量", snippet: "\\operatorname*{arg\\,max}_{$0}", preview: "argmax" },
  { command: "\\softmax", label: "Softmax", snippet: "\\operatorname{softmax}\\left($0\\right)", preview: "softmax" },
  { command: "\\alpha", label: "alpha", snippet: "\\alpha$0", preview: "α" },
  { command: "\\beta", label: "beta", snippet: "\\beta$0", preview: "β" },
  { command: "\\gamma", label: "gamma", snippet: "\\gamma$0", preview: "γ" },
  { command: "\\delta", label: "delta", snippet: "\\delta$0", preview: "δ" },
  { command: "\\epsilon", label: "epsilon", snippet: "\\epsilon$0", preview: "ϵ" },
  { command: "\\varepsilon", label: "varepsilon", snippet: "\\varepsilon$0", preview: "ε" },
  { command: "\\theta", label: "theta", snippet: "\\theta$0", preview: "θ" },
  { command: "\\lambda", label: "lambda", snippet: "\\lambda$0", preview: "λ" },
  { command: "\\mu", label: "mu", snippet: "\\mu$0", preview: "μ" },
  { command: "\\sigma", label: "sigma", snippet: "\\sigma$0", preview: "σ" },
  { command: "\\tau", label: "tau", snippet: "\\tau$0", preview: "τ" },
  { command: "\\phi", label: "phi", snippet: "\\phi$0", preview: "ϕ" },
  { command: "\\pi", label: "pi", snippet: "\\pi$0", preview: "π" },
  { command: "\\omega", label: "omega", snippet: "\\omega$0", preview: "ω" },
  { command: "\\Delta", label: "Delta", snippet: "\\Delta$0", preview: "Δ" },
  { command: "\\Sigma", label: "Sigma", snippet: "\\Sigma$0", preview: "Σ" },
  { command: "\\Omega", label: "Omega", snippet: "\\Omega$0", preview: "Ω" },
  { command: "\\nabla", label: "梯度算子", snippet: "\\nabla_{$0}", preview: "∇" },
  { command: "\\partial", label: "偏导", snippet: "\\partial $0", preview: "∂" },
  { command: "\\infty", label: "无穷", snippet: "\\infty$0", preview: "∞" },
  { command: "\\cdot", label: "点乘", snippet: "\\cdot $0", preview: "·" },
  { command: "\\times", label: "叉乘", snippet: "\\times $0", preview: "×" },
  { command: "\\top", label: "转置", snippet: "^\\top$0", preview: "ᵀ" },
  { command: "\\approx", label: "约等于", snippet: "\\approx $0", preview: "≈" },
  { command: "\\sim", label: "服从分布", snippet: "\\sim $0", preview: "∼" },
  { command: "\\le", label: "小于等于", snippet: "\\le $0", preview: "≤" },
  { command: "\\ge", label: "大于等于", snippet: "\\ge $0", preview: "≥" },
  { command: "\\neq", label: "不等于", snippet: "\\neq $0", preview: "≠" },
  { command: "\\in", label: "属于", snippet: "\\in $0", preview: "∈" },
  { command: "\\forall", label: "任意", snippet: "\\forall $0", preview: "∀" },
  { command: "\\exists", label: "存在", snippet: "\\exists $0", preview: "∃" },
  { command: "\\rightarrow", label: "右箭头", snippet: "\\rightarrow $0", preview: "→" },
  { command: "\\Rightarrow", label: "推导箭头", snippet: "\\Rightarrow $0", preview: "⇒" },
  { command: "\\hat", label: "上尖帽", snippet: "\\hat{$0}", preview: "x̂" },
  { command: "\\tilde", label: "波浪帽", snippet: "\\tilde{$0}", preview: "x̃" },
  { command: "\\bar", label: "均值横线", snippet: "\\bar{$0}", preview: "x̄" },
  { command: "\\vec", label: "向量箭头", snippet: "\\vec{$0}", preview: "x⃗" },
  { command: "\\bmatrix", label: "方括号矩阵", snippet: "\\begin{bmatrix}\n  $0 &  \\\\\n   & \n\\end{bmatrix}", preview: "[M]" },
  { command: "\\aligned", label: "多行对齐公式", snippet: "\\begin{aligned}\n  $0 &=  \\\\\n   &= \n\\end{aligned}", preview: "aligned" },
];

export interface ActiveLatexTrigger {
  start: number;
  end: number;
  query: string;
  items: LatexCompletionItem[];
}

/**
 * Inspect text up to `cursorPos` for an active `\<letters>` command token and
 * return ranked completion candidates.
 */
export function findLatexCompletions(
  text: string,
  cursorPos: number,
  limit = 7,
): ActiveLatexTrigger | null {
  const before = text.slice(0, cursorPos);
  const match = before.match(/(\\[a-zA-Z]*)$/);
  if (!match) return null;
  const token = match[1];
  const start = cursorPos - token.length;
  const lower = token.toLowerCase();

  // Only show once at least 1 letter is typed after `\` (or bare `\` shows top common ones)
  const prefixMatches: LatexCompletionItem[] = [];
  const containsMatches: LatexCompletionItem[] = [];
  for (const item of LATEX_COMPLETIONS) {
    const cmdLower = item.command.toLowerCase();
    if (cmdLower.startsWith(lower)) {
      prefixMatches.push(item);
    } else if (lower.length > 1 && (cmdLower.includes(lower.slice(1)) || item.label.toLowerCase().includes(lower.slice(1)))) {
      containsMatches.push(item);
    }
  }
  const items = [...prefixMatches, ...containsMatches].slice(0, limit);
  if (items.length === 0) return null;
  // Once the user has finished typing a complete symbol with no brace/template expansion (e.g. `\beta`),
  // auto-hide the popup so Enter/Escape behave naturally instead of trapping the cursor.
  if (
    items.length === 1 &&
    items[0].command.toLowerCase() === lower &&
    items[0].snippet.replace("$0", "").trim() === items[0].command
  ) {
    return null;
  }
  return { start, end: cursorPos, query: token, items };
}

/**
 * Replace `[trigger.start, trigger.end)` with `item.snippet` and return the
 * updated string + exact new caret index (placed at `$0`).
 */
export function applyLatexCompletion(
  text: string,
  trigger: Pick<ActiveLatexTrigger, "start" | "end">,
  item: LatexCompletionItem,
): { text: string; cursor: number } {
  const markerIdx = item.snippet.indexOf("$0");
  const inserted = markerIdx === -1 ? item.snippet : item.snippet.replace("$0", "");
  const nextText = `${text.slice(0, trigger.start)}${inserted}${text.slice(trigger.end)}`;
  const cursor = trigger.start + (markerIdx === -1 ? inserted.length : markerIdx);
  return { text: nextText, cursor };
}

/**
 * When the user inserts a single unescaped `{`, append the matching `}` right
 * after the caret without interfering with native keydown/IME insertion.
 */
export function autoCloseMathBrace(
  prev: string,
  next: string,
  caret: number,
): { value: string; caret: number } | null {
  if (next.length !== prev.length + 1) return null;
  if (caret <= 0 || next[caret - 1] !== "{") return null;
  if (next[caret] === "}") return null;
  if (caret >= 2 && next[caret - 2] === "\\") return null;
  return {
    value: `${next.slice(0, caret)}}${next.slice(caret)}`,
    caret,
  };
}
