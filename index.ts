import { TelegramClient } from "./telegram";
import { createBot } from "./bot";

// ─── Env Validation ─────────────────────────────────────────────────

const token = process.env.TELEGRAM_BOT_TOKEN;
const allowedUserId = Number(process.env.ALLOWED_USER_ID);

if (!token) {
  console.error("TELEGRAM_BOT_TOKEN is required in .env");
  process.exit(1);
}

if (!allowedUserId || isNaN(allowedUserId)) {
  console.error(
    "ALLOWED_USER_ID is required in .env (your Telegram user ID as a number)",
  );
  process.exit(1);
}

// ─── Boot ───────────────────────────────────────────────────────────

const tg = new TelegramClient(token);
const handleUpdate = createBot(tg, allowedUserId);

console.log("Bot starting...");
tg.pollLoop(handleUpdate);

// ─── Graceful Shutdown ──────────────────────────────────────────────

process.on("SIGINT", () => {
  console.log("\nShutting down...");
  process.exit(0);
});

process.on("SIGTERM", () => {
  process.exit(0);
});
