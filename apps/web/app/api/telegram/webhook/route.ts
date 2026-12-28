import { NextResponse } from "next/server"

import { REPOSITORY, workflowUrl } from "@/lib/repository"
import { answer, type Answer } from "@/lib/telegram/answer"
import { help, messageOf, requestRefresh, roleFor, secretMatches, TelegramUpdateSchema } from "@/lib/telegram/bot"
import { KEYBOARD, readMessage } from "@/lib/telegram/read"
import { call, send } from "@/lib/telegram/send"

export const maxDuration = 60
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } })

export async function POST(request: Request) {
  const config = {
    secret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "", chatId: process.env.TELEGRAM_CHAT_ID ?? "", userId: process.env.TELEGRAM_ALLOWED_USER_ID ?? "",
    allowedChatIds: (process.env.TELEGRAM_ALLOWED_CHAT_IDS ?? "").split(",").map((id) => id.trim()).filter((id) => /^-?\d+$/.test(id)),
    githubToken: process.env.TELEGRAM_REFRESH_ENABLED === "true" ? process.env.TELEGRAM_ACTIONS_TOKEN : undefined, repository: REPOSITORY,
  }
  if (!config.secret || !config.chatId || !process.env.TELEGRAM_BOT_TOKEN) return reply({ error: "Bot unavailable" }, 503)
  if (!secretMatches(config.secret, request.headers.get("x-telegram-bot-api-secret-token"))) return reply({ error: "Unauthorized" }, 401)
  // Telegram text updates are small. Reject oversized/untrusted payloads before parsing them.
  const body = await request.text()
  if (body.length > 32_000) return reply({ error: "Payload too large" }, 413)
  let raw: unknown
  try { raw = JSON.parse(body) } catch { return reply({ error: "Invalid JSON" }, 400) }
  const parsed = TelegramUpdateSchema.safeParse(raw), message = parsed.data && messageOf(parsed.data)
  if (!parsed.success || !message?.text) return reply({ ok: true })
  const personal = message.chat.type === "private", intent = readMessage(message.text, personal), role = roleFor(message, config)
  if (!intent) return reply({ ok: true })
  const { command, textOnly } = intent
  // An administrator can discover a new group's id before explicitly adding it to the allowlist.
  const discoveringRoom = command === "/chatid" && config.userId !== "" && String(message.from?.id) === config.userId && !message.from?.is_bot && !message.forward_origin
  if (!role && !discoveringRoom) return reply({ ok: true })

  const chat = String(message.chat.id)
  // While the answer is made the chat shows that it is coming, and a pressed button stops waiting. Neither matters enough to fail for.
  const courtesy = Promise.allSettled([
    ...(parsed.data.callback_query ? [call("answerCallbackQuery", { callback_query_id: parsed.data.callback_query.id })] : []),
    ...(textOnly ? [] : [call("sendChatAction", { chat_id: chat, action: "upload_photo" })]),
  ])
  let found: Answer
  try {
    if (discoveringRoom) {
      found = { text: `🔐 공유 방 연결 정보\n\n현재 방 ID\n${chat}\n\n관리자 사용자 ID\n${message.from?.id}\n\n이 방 ID를 TELEGRAM_ALLOWED_CHAT_IDS에 등록한 뒤 webhook setup을 다시 실행하세요.\n참여자는 조회만 할 수 있습니다.` }
    } else if (command === "/refresh") {
      const age = Date.now() / 1000 - message.date
      found = { text: role !== "admin" ? "관리자만 갱신할 수 있습니다." : age > 600 || age < -60 ? "오래된 갱신 요청입니다. /refresh를 다시 보내 주세요." : await requestRefresh(parsed.data, config) }
    } else found = (await answer(intent, new Date())) ?? { text: help(role ?? "admin", personal) }
  } catch (error) {
    console.error(`telegram ${command}:`, error)
    // A dispatch timeout is ambiguous: it may have reached GitHub. Do not automatically dispatch again.
    found = { text: command === "/refresh" ? `⚠️ 처리 여부를 확인하지 못했습니다. 실행 목록을 확인해 주세요.\n${workflowUrl("refresh-daily.yml")}` : "⚠️ 답을 만들지 못했습니다. 잠시 뒤에 다시 보내 주세요." }
  }
  try {
    await courtesy
    // The first answer of a chat of two, /start, brings the buttons under the input box.
    await send(chat, found, { textOnly, edits: message.edits, ...(!found.press?.length && personal && ["/start", "/help"].includes(command) ? { markup: KEYBOARD } : {}) })
    return reply({ ok: true })
  } catch (error) {
    console.error(`telegram ${command}: ${error}`)
    // Telegram can retry delivery; /refresh is deduped above.
    return reply({ error: "Reply unavailable" }, 503)
  }
}
