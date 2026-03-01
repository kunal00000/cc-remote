import type { TGUpdate } from "./types";
import type { TelegramClient } from "./telegram";
import { SessionManager, runClaude } from "./claude";

const TELEGRAM_MSG_LIMIT = 4096;
const EDIT_INTERVAL_MS = 1500;

// ─── Message Splitting ──────────────────────────────────────────────

function splitMessage(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= limit) {
      chunks.push(remaining);
      break;
    }

    // Try to break at a newline near the limit
    let breakPoint = remaining.lastIndexOf("\n", limit);
    if (breakPoint < limit * 0.5) {
      breakPoint = limit;
    }

    chunks.push(remaining.slice(0, breakPoint));
    remaining = remaining.slice(breakPoint);
  }

  return chunks;
}

function truncateForTelegram(text: string): string {
  if (text.length <= TELEGRAM_MSG_LIMIT) return text;
  return text.slice(0, TELEGRAM_MSG_LIMIT - 20) + "\n\n... (streaming)";
}

// ─── Bot Factory ────────────────────────────────────────────────────

export function createBot(tg: TelegramClient, allowedUserId: number) {
  const sessionManager = new SessionManager();
  const activeProcesses = new Map<number, AbortController>();

  // Load sessions from disk
  sessionManager.load();

  function abortActiveProcess(chatId: number): boolean {
    const controller = activeProcesses.get(chatId);
    if (controller) {
      controller.abort();
      activeProcesses.delete(chatId);
      return true;
    }
    return false;
  }

  async function sendFinalResponse(chatId: number, placeholderMsgId: number, fullText: string) {
    if (fullText.length <= TELEGRAM_MSG_LIMIT) {
      await tg.editMessageText(chatId, placeholderMsgId, fullText, "Markdown");
      return;
    }

    const chunks = splitMessage(fullText, TELEGRAM_MSG_LIMIT);

    // Edit placeholder with first chunk
    await tg.editMessageText(chatId, placeholderMsgId, chunks[0], "Markdown");

    // Send remaining chunks as new messages
    for (let i = 1; i < chunks.length; i++) {
      await tg.sendMessage(chatId, chunks[i], "Markdown");
    }
  }

  // ─── Command Handlers ───────────────────────────────────────────

  async function handleStart(chatId: number) {
    await tg.sendMessage(
      chatId,
      "Claude Code Remote Control\n\n" +
        "Send any message to chat with Claude Code.\n\n" +
        "Commands:\n" +
        "/new — Start a fresh session\n" +
        "/status — Show current session info\n" +
        "/cancel — Abort running request",
    );
  }

  async function handleNew(chatId: number) {
    abortActiveProcess(chatId);
    const session = sessionManager.newSession(chatId);
    await tg.sendMessage(chatId, `New session started.\n\nSession: ${session.sessionId}`);
  }

  async function handleStatus(chatId: number) {
    const session = sessionManager.peekSession(chatId);
    if (!session) {
      await tg.sendMessage(chatId, "No active session. Send a message to start one.");
      return;
    }
    await tg.sendMessage(
      chatId,
      `Session: ${session.sessionId}\n` +
        `Messages: ${session.messageCount}\n` +
        `Created: ${session.createdAt}\n` +
        `Last used: ${session.lastUsedAt}`,
    );
  }

  async function handleCancel(chatId: number) {
    const aborted = abortActiveProcess(chatId);
    await tg.sendMessage(chatId, aborted ? "Request cancelled." : "No active request.");
  }

  // ─── Message Handler ────────────────────────────────────────────

  async function handleMessage(chatId: number, prompt: string) {
    // Prevent concurrent requests in the same chat
    if (activeProcesses.has(chatId)) {
      await tg.sendMessage(chatId, "Please wait for the current response, or use /cancel.");
      return;
    }

    const session = sessionManager.getSession(chatId);
    const isResume = session.messageCount > 0;

    // Send placeholder
    const placeholder = await tg.sendMessage(chatId, "Thinking...");
    const msgId = placeholder.message_id;

    // Rate-limited editing state
    let lastEditTime = 0;
    let editTimer: ReturnType<typeof setTimeout> | null = null;
    let latestText = "";

    function scheduleEdit(text: string) {
      latestText = text;
      const now = Date.now();
      const displayText = truncateForTelegram(text);

      if (now - lastEditTime >= EDIT_INTERVAL_MS) {
        lastEditTime = now;
        tg.editMessageText(chatId, msgId, displayText, "Markdown").catch(() => {});
      } else if (!editTimer) {
        editTimer = setTimeout(() => {
          editTimer = null;
          scheduleEdit(latestText);
        }, EDIT_INTERVAL_MS - (now - lastEditTime));
      }
    }

    const abortController = runClaude({
      prompt,
      sessionId: session.sessionId,
      resume: isResume,
      maxBudgetUsd: Number(process.env.MAX_BUDGET_USD) || undefined,
      model: process.env.CLAUDE_MODEL || undefined,

      onTextChunk(accumulatedText) {
        scheduleEdit(accumulatedText);
      },

      onComplete(fullText) {
        activeProcesses.delete(chatId);
        if (editTimer) clearTimeout(editTimer);

        session.messageCount++;
        session.lastUsedAt = new Date().toISOString();
        sessionManager.save();

        sendFinalResponse(chatId, msgId, fullText);
      },

      onError(error) {
        activeProcesses.delete(chatId);
        if (editTimer) clearTimeout(editTimer);
        tg.editMessageText(chatId, msgId, `Error: ${error.message}`).catch(() => {});
      },
    });

    activeProcesses.set(chatId, abortController);
  }

  // ─── Update Router ──────────────────────────────────────────────

  return async function handleUpdate(update: TGUpdate) {
    const msg = update.message;
    if (!msg?.text || !msg.from) return;

    const chatId = msg.chat.id;
    const userId = msg.from.id;

    // Auth check
    if (userId !== allowedUserId) {
      await tg.sendMessage(chatId, "Unauthorized. This bot is private.");
      return;
    }

    const text = msg.text.trim();

    // Route commands
    if (text === "/start") return handleStart(chatId);
    if (text === "/new") return handleNew(chatId);
    if (text === "/status") return handleStatus(chatId);
    if (text === "/cancel") return handleCancel(chatId);
    if (text.startsWith("/")) return; // Ignore unknown commands

    // Regular message → send to Claude
    await handleMessage(chatId, text);
  };
}
