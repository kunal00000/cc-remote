import type { ClaudeRunOptions, SessionInfo, SessionStore } from "./types";

const SESSIONS_FILE = "sessions.json";

// ─── Session Manager ────────────────────────────────────────────────

export class SessionManager {
  private sessions: Map<number, SessionInfo> = new Map();

  async load(): Promise<void> {
    try {
      const file = Bun.file(SESSIONS_FILE);
      if (await file.exists()) {
        const data: SessionStore = await file.json();
        for (const [key, session] of Object.entries(data.sessions)) {
          this.sessions.set(Number(key), session);
        }
        console.log(`Loaded ${this.sessions.size} session(s) from disk.`);
      }
    } catch {
      // First run or corrupt file — start fresh
    }
  }

  async save(): Promise<void> {
    const store: SessionStore = {
      sessions: Object.fromEntries(this.sessions),
    };
    await Bun.write(SESSIONS_FILE, JSON.stringify(store, null, 2));
  }

  getSession(chatId: number): SessionInfo {
    const existing = this.sessions.get(chatId);
    if (existing) return existing;

    const session: SessionInfo = {
      sessionId: crypto.randomUUID(),
      chatId,
      createdAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString(),
      messageCount: 0,
    };
    this.sessions.set(chatId, session);
    return session;
  }

  newSession(chatId: number): SessionInfo {
    const session: SessionInfo = {
      sessionId: crypto.randomUUID(),
      chatId,
      createdAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString(),
      messageCount: 0,
    };
    this.sessions.set(chatId, session);
    this.save();
    return session;
  }

  peekSession(chatId: number): SessionInfo | null {
    return this.sessions.get(chatId) ?? null;
  }
}

// ─── NDJSON Text Extraction ─────────────────────────────────────────

function extractText(event: any): string | null {
  // Handle assistant message content blocks with text deltas
  if (event.type === "assistant") {
    if (event.message?.content) {
      let text = "";
      for (const block of event.message.content) {
        if (block.type === "text") {
          text += block.text;
        }
      }
      return text || null;
    }
  }

  // Handle result type — final complete response
  if (event.type === "result" && event.result) {
    let text = "";
    for (const block of event.result) {
      if (block.type === "text") {
        text += block.text;
      }
    }
    return text || null;
  }

  return null;
}

// ─── Claude CLI Runner ──────────────────────────────────────────────

export function runClaude(options: ClaudeRunOptions): AbortController {
  const controller = new AbortController();

  const args: string[] = [
    "-p",
    options.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--session-id",
    options.sessionId,
    "--dangerously-skip-permissions",
  ];

  if (options.resume) {
    args.push("-r", options.sessionId);
  }

  if (options.maxBudgetUsd) {
    args.push("--max-budget-usd", String(options.maxBudgetUsd));
  }

  if (options.model) {
    args.push("--model", options.model);
  }

  // Run async so we can return the abort controller immediately
  (async () => {
    try {
      const proc = Bun.spawn(["claude", ...args], {
        stdout: "pipe",
        stderr: "pipe",
        cwd: "/",
        env: {
          ...process.env,
          CLAUDECODE: "", // Avoid nested session detection
        },
      });

      // Handle abort
      controller.signal.addEventListener("abort", () => {
        proc.kill();
      });

      const reader = proc.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let lastText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const event = JSON.parse(line);
            const text = extractText(event);
            if (text && text !== lastText) {
              lastText = text;
              options.onTextChunk(text);
            }
          } catch {
            // Skip malformed JSON lines
          }
        }
      }

      const exitCode = await proc.exited;

      if (controller.signal.aborted) return;

      if (exitCode !== 0) {
        const stderr = await new Response(proc.stderr).text();
        options.onError(
          new Error(`Claude exited with code ${exitCode}: ${stderr}`),
        );
      } else {
        options.onComplete(lastText || "(empty response)");
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        options.onError(err instanceof Error ? err : new Error(String(err)));
      }
    }
  })();

  return controller;
}
