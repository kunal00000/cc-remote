// ─── Telegram Bot API Types ─────────────────────────────────────────

export interface TGUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TGChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  first_name?: string;
  username?: string;
}

export interface TGMessage {
  message_id: number;
  from?: TGUser;
  chat: TGChat;
  date: number;
  text?: string;
}

export interface TGUpdate {
  update_id: number;
  message?: TGMessage;
}

export interface TGApiResponse<T> {
  ok: boolean;
  result: T;
  description?: string;
}

// ─── Session Types ──────────────────────────────────────────────────

export interface SessionInfo {
  sessionId: string;
  chatId: number;
  createdAt: string;
  lastUsedAt: string;
  messageCount: number;
}

export interface SessionStore {
  sessions: Record<number, SessionInfo>;
}

// ─── Claude CLI Types ───────────────────────────────────────────────

export type OnTextChunk = (accumulatedText: string) => void;
export type OnComplete = (fullText: string) => void;
export type OnError = (error: Error) => void;

export interface ClaudeRunOptions {
  prompt: string;
  sessionId: string;
  resume: boolean;
  onTextChunk: OnTextChunk;
  onComplete: OnComplete;
  onError: OnError;
  maxBudgetUsd?: number;
  model?: string;
}
