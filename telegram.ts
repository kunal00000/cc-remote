import type { TGApiResponse, TGMessage, TGUpdate } from "./types";

const BASE_URL = "https://api.telegram.org/bot";

export class TelegramClient {
  private url: string;

  constructor(token: string) {
    this.url = `${BASE_URL}${token}`;
  }

  private async call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.url}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as TGApiResponse<T>;

    if (!data.ok) {
      throw new Error(`Telegram API error [${method}]: ${data.description}`);
    }

    return data.result;
  }

  async getUpdates(offset: number, timeout = 30): Promise<TGUpdate[]> {
    return this.call<TGUpdate[]>("getUpdates", {
      offset,
      timeout,
      allowed_updates: ["message"],
    });
  }

  async sendMessage(chatId: number, text: string, parseMode?: string): Promise<TGMessage> {
    return this.call<TGMessage>("sendMessage", {
      chat_id: chatId,
      text,
      ...(parseMode && { parse_mode: parseMode }),
    });
  }

  async editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    parseMode?: string,
  ): Promise<void> {
    try {
      await this.call("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(parseMode && { parse_mode: parseMode }),
      });
    } catch (err) {
      // If markdown parsing fails, retry without parse_mode
      if (parseMode && String(err).includes("can't parse")) {
        await this.call("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text,
        });
      }
      // Silently ignore "message is not modified" errors
      else if (!String(err).includes("message is not modified")) {
        throw err;
      }
    }
  }

  async pollLoop(handler: (update: TGUpdate) => Promise<void>): Promise<never> {
    let offset = 0;
    console.log("Polling for updates...");

    while (true) {
      try {
        const updates = await this.getUpdates(offset);
        for (const update of updates) {
          offset = update.update_id + 1;
          try {
            await handler(update);
          } catch (err) {
            console.error("Error handling update:", err);
          }
        }
      } catch (err) {
        console.error("Polling error:", err);
        // Wait a bit before retrying on network errors
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
}
