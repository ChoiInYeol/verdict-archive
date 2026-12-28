import type { Answer } from "./answer.ts"
import { splitTelegram } from "./bot.ts"
import { captionOf, wordsOf, type Card } from "./card.ts"

type Sending = { /** Buttons, in place of those of the answer. */ markup?: object | null; /** In words, though it has a picture. */ textOnly?: boolean; /** The picture whose place it takes. */ edits?: number | undefined }

/** One call to Telegram. What it throws holds no address: that would hold the bot's token. */
export async function call(method: string, body: FormData | Record<string, unknown>): Promise<void> {
  const form = body instanceof FormData
  const response = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", ...(form ? {} : { headers: { "Content-Type": "application/json" } }), signal: AbortSignal.timeout(15_000), body: form ? body : JSON.stringify(body),
  }).catch(() => null)
  const result = (await response?.json().catch(() => null)) as { ok?: unknown; description?: unknown } | null | undefined
  if (!response?.ok || result?.ok !== true) throw new Error(`${method} was not taken (${response ? `HTTP ${response.status}` : "no answer"}${typeof result?.description === "string" ? `, ${result.description}` : ""})`)
}

async function pictureOf(card: Card): Promise<Uint8Array | null> {
  try {
    const { drawCard } = await import("@/lib/telegram/image")
    return await drawCard(card)
  } catch (error) {
    console.error("telegram picture:", error)
    return null
  }
}

/** Sends an answer to a chat: its picture, or the same in text where none can be drawn or Telegram does not take it. Throws when it takes neither. */
export async function send(chat: string, found: Answer, { markup = found.press?.length ? { inline_keyboard: found.press } : null, textOnly = false, edits }: Sending = {}): Promise<void> {
  const png = "card" in found && !textOnly ? await pictureOf(found.card) : null
  if (png && "card" in found) {
    // The bytes go up directly: no public image endpoint, secret-bearing URL, or permanent image file.
    const caption = captionOf(found.card), form = (photo: string) => {
      const body = new FormData()
      body.set("chat_id", chat)
      body.set(photo, new Blob([new Uint8Array(png)], { type: "image/png" }), "answer.png")
      if (markup) body.set("reply_markup", JSON.stringify(markup))
      return body
    }
    if (edits !== undefined) {
      const body = form("answer")
      body.set("message_id", String(edits))
      body.set("media", JSON.stringify({ type: "photo", media: "attach://answer", caption }))
      try { return await call("editMessageMedia", body) } catch (error) { console.error(`telegram: ${error}`) } // too old to be changed: a new one says it
    }
    const body = form("photo")
    body.set("caption", caption)
    try { return await call("sendPhoto", body) } catch (error) { console.error(`telegram: ${error}`) }
  }
  const parts = splitTelegram(("card" in found ? wordsOf(found.card) : found.text).replace(/[—·]/g, " "))
  for (const [i, part] of parts.entries()) {
    await call("sendMessage", {
      chat_id: chat, text: parts.length > 1 ? `📄 ${i + 1}/${parts.length}\n\n${part.trim()}` : part, disable_web_page_preview: true,
      ...(markup && i === parts.length - 1 ? { reply_markup: markup } : {}),
    })
  }
}
