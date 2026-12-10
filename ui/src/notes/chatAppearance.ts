export const CHAT_COMPOSER_DENSITIES = ["standard", "compact"] as const;
export const CHAT_THEMES = ["inherit", "paper", "warm", "dark"] as const;

type ChatComposerDensity = typeof CHAT_COMPOSER_DENSITIES[number];
type ChatTheme = typeof CHAT_THEMES[number];

export interface ChatAppearance {
  composerDensity: ChatComposerDensity;
  chatTheme: ChatTheme;
}

export function resolveChatAppearance(props?: Record<string, unknown>): ChatAppearance {
  const theme = props?.chatTheme;
  return {
    composerDensity: props?.composerDensity === "compact" ? "compact" : "standard",
    chatTheme: theme === "paper" || theme === "warm" || theme === "dark" ? theme : "inherit",
  };
}

const STORAGE_KEY = "openresearch-notes-chat-appearance";

export function loadChatAppearance(): ChatAppearance {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return resolveChatAppearance(stored ? JSON.parse(stored) : undefined);
  } catch {
    return resolveChatAppearance();
  }
}

export function saveChatAppearance(props: ChatAppearance): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(props));
}
