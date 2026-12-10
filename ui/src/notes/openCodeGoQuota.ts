export interface OpenCodeGoQuotaWindow {
  id: "rolling" | "weekly" | "monthly";
  remainingPercent: number;
  resetTime: string | null;
}

export function isOpenCodeGoModel(harness?: string, model?: string | null): boolean {
  return (harness === "opencode" || harness?.startsWith("acp:") === true) &&
    /^opencode-go[/\\].+/i.test(model ?? "");
}

export function readOpenCodeGoWindows(snapshot: unknown): OpenCodeGoQuotaWindow[] {
  if (!Array.isArray(snapshot)) return [];
  const quota = snapshot.find((entry) => entry?.id === "opencode" && entry.plan === "Go");
  if (quota?.status !== "ok" || !Array.isArray(quota.windows)) return [];

  const result: OpenCodeGoQuotaWindow[] = [];
  for (const id of ["rolling", "weekly", "monthly"] as const) {
    const window = quota.windows.find((entry: { id?: string } | null) => entry?.id === id);
    const percent = window?.percentRemaining;
    if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) continue;
    const reset = window.resetsAt;
    result.push({
      id,
      remainingPercent: percent,
      resetTime: typeof reset === "string" && Number.isFinite(Date.parse(reset)) ? reset : null,
    });
  }
  return result;
}
