import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SITE } from "../links.ts";

const PersonSchema = z.object({ id: z.number().int(), is_bot: z.boolean() });
const MessageSchema = z.object({
  message_id: z.number().int(), date: z.number().int(), text: z.string().optional(),
  chat: z.object({ id: z.number().int(), type: z.string() }),
  from: PersonSchema.optional(),
  forward_origin: z.unknown().optional(),
  photo: z.unknown().optional(),
});
/** A button under a message of the bot was pressed: `message` is the one it stands under. */
const PressSchema = z.object({ id: z.string(), from: PersonSchema, message: MessageSchema.optional(), data: z.string().optional() });
export const TelegramUpdateSchema = z.object({ update_id: z.number().int().nonnegative(), message: MessageSchema.optional(), callback_query: PressSchema.optional() });
export type TelegramUpdate = z.infer<typeof TelegramUpdateSchema>;
export type TelegramMessage = z.infer<typeof MessageSchema>;
export type BotConfig = { secret: string; chatId: string; userId: string; allowedChatIds?: string[]; githubToken?: string; repository: string };
type GithubFetch = typeof fetch;

export function secretMatches(actual: string, supplied: string | null): boolean {
  if (!actual || !supplied) return false;
  const a = Buffer.from(actual), b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** What a button may ask: everything that only reads. What comes with a press can be forged. */
const PRESSED = /^(~?)(\/(?:today|orders|portfolio|trades|asset|return|rank|regime|strategy|cap|volume|gainers|market|stock|odds)(?: .*)?)$/;
/** What was asked. A pressed button asks as if its words had been typed by the one who pressed it. `edits`: the picture above it whose place the answer takes. */
export function messageOf({ message, callback_query: press }: TelegramUpdate): (TelegramMessage & { edits?: number }) | undefined {
  if (!press) return message;
  const [, same, text] = PRESSED.exec(press.data ?? "") ?? [];
  return press.message && text ? { ...press.message, from: press.from, text, ...(same && press.message.photo ? { edits: press.message.message_id } : {}) } : undefined;
}

export function roleFor(m: TelegramMessage, config: BotConfig): "admin" | "member" | null {
  if (!m.from || m.from.is_bot || m.forward_origin) return null;
  const owner = config.userId || (m.chat.type === "private" ? config.chatId : "");
  const allowed = new Set([config.chatId, ...(config.allowedChatIds ?? []), owner]);
  if (!allowed.has(String(m.chat.id))) return null;
  if (owner !== "" && String(m.from.id) === owner) return "admin";
  return ["group", "supergroup"].includes(m.chat.type) ? "member" : null;
}

const ASKS: [string, string][] = [
  ["/today", "오늘 매매"], ["/orders", "다음 시가, 종가 주문"], ["/portfolio", "보유 종목, 수익률"], ["/buy 3000만", "매수 수량"], ["/trades", "매매 내역"], ["/asset 3000만", "자산 변화"], ["/return", "수익률 비교"],
  ["/rank", "전략 순위"], ["/regime", "지금 시장, 이럴 때 잘된 전략"], ["/strategy 한국 모멘텀", "전략의 수익률, 보유 종목"],
  ["/cap", "시가총액 순위"], ["/volume", "거래대금 순위"], ["/gainers", "상승률, 하락률 순위"], ["/market", "시장 시가총액 변화"], ["/stock 삼성전자", "종목 차트, 분석"], ["/odds 3000만 월 200만 10억 10년", "목표 확률"],
];
/** `personal`: in a chat of two, where words without a command are read as well. */
export function help(role: "admin" | "member", personal: boolean): string {
  return [...ASKS, ...(role === "admin" ? [["/refresh", "새로 받기"]] : [])].map(([ask, what]) => `${ask}\n   ${what}`).join("\n")
    + `\n\n${personal ? "삼성전자 / NVDA / 3000만\n" : ""}${SITE}`;
}

export function splitTelegram(text: string): string[] {
  const chunks: string[] = [];
  let remaining = text;
  while (remaining) {
    const limit = 3500;
    if (remaining.length <= limit) { chunks.push(remaining); break; }
    // Keep complete rows together when possible.
    let end = remaining.lastIndexOf("\n\n", limit - 2);
    end = end > 0 ? end + 2 : remaining.lastIndexOf("\n", limit - 1) + 1;
    if (end <= 0) end = limit;
    // Telegram counts UTF-16 units; never split a surrogate pair.
    if (/[\uD800-\uDBFF]/.test(remaining[end - 1] ?? "")) end--;
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end);
  }
  return chunks;
}

const RunsSchema = z.object({ workflow_runs: z.array(z.object({
  id: z.number().int(), display_title: z.string(), status: z.string(), html_url: z.url(),
})) });

// The scheduler's own trigger (Vercel Cron): GitHub's schedule starts hours late. Never queues behind a live run.
export async function dispatchScheduled(workflow: string, config: Pick<BotConfig, "githubToken" | "repository">,
  request: GithubFetch = fetch): Promise<"dispatched" | "active" | "unconfigured"> {
  if (!config.githubToken) return "unconfigured";
  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repository)) throw new Error("Invalid repository");
  const base = `https://api.github.com/repos/${config.repository}/actions/workflows/${workflow}`;
  const headers = { Authorization: `Bearer ${config.githubToken}`, Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" };
  const existing = await request(`${base}/runs?per_page=30`, { headers, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!existing.ok) throw new Error("GitHub workflow lookup failed");
  if (RunsSchema.parse(await existing.json()).workflow_runs.some((r) => r.status !== "completed")) return "active";
  const response = await request(`${base}/dispatches`, { method: "POST", headers,
    body: JSON.stringify({ ref: "main" }), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("GitHub workflow dispatch failed");
  return "dispatched";
}

export async function requestRefresh({ update_id }: TelegramUpdate, config: BotConfig, request: GithubFetch = fetch): Promise<string> {
  if (!config.githubToken) return "갱신을 실행할 GitHub 토큰이 설정되어 있지 않습니다.";
  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repository)) throw new Error("Invalid repository");
  const base = `https://api.github.com/repos/${config.repository}/actions/workflows/refresh-daily.yml`;
  const headers = { Authorization: `Bearer ${config.githubToken}`, Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" };
  const existing = await request(`${base}/runs?per_page=100`, { headers, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!existing.ok) throw new Error("GitHub workflow lookup failed");
  const runs = RunsSchema.parse(await existing.json()).workflow_runs;
  const prior = runs.find((r) => r.display_title === `refresh-daily · Telegram ${update_id}`);
  if (prior) return `이미 받은 요청입니다.\n${prior.html_url}`;
  const active = runs.find((r) => r.status !== "completed");
  if (active) return `이미 갱신하고 있습니다.\n${active.html_url}`;
  const response = await request(`${base}/dispatches`, { method: "POST", headers,
    body: JSON.stringify({ ref: "main", inputs: { telegram_request_id: String(update_id) } }), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("GitHub workflow dispatch failed");
  return `갱신을 시작했습니다. 끝나면 알려 드립니다.\nhttps://github.com/${config.repository}/actions/workflows/refresh-daily.yml`;
}
