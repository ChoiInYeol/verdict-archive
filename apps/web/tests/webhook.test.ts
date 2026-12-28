import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { createRequire, registerHooks } from "node:module"
import { mock, test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import ts from "typescript"

import { sessionAfter } from "../lib/prices/session.ts"
import type { Board, BoardStrategy, Share } from "../lib/schemas.ts"
import { findShares, indexOf } from "../lib/search.ts"
import { STRATEGIES, type StrategyKey } from "../lib/strategies.ts"
import { leagueCard, regimeCard, strategyCard } from "../lib/telegram/board.ts"
import { nameOf } from "../lib/telegram/words.ts"

/** The webhook as Telegram calls it, down to the pictures it draws, with stand-ins for Telegram, for the source of prices and for what only Next has. */
const WEB = new URL("../", import.meta.url), OG = pathToFileURL(createRequire(import.meta.url).resolve("next/og")).href
const STUBS: Record<string, string> = {
  "server-only": "export {}",
  "next/server": "export const NextResponse = { json: (body, init) => Response.json(body, init) }",
}
registerHooks({
  resolve(name, context, next) {
    if (STUBS[name]) return { url: `stub:${name}`, format: "module", shortCircuit: true }
    if (name === "next/og") return { url: OG, format: "commonjs", shortCircuit: true }
    if (!name.startsWith("@/")) return next(name, context)
    const url = ["", ".ts", ".tsx"].map((end) => new URL(name.slice(2) + end, WEB)).find((file) => existsSync(file))!
    return { url: url.href, format: url.href.endsWith(".ts") ? "module-typescript" : "module", shortCircuit: true }
  },
  load(url, context, next) {
    if (url.startsWith("stub:")) return { format: "module", source: STUBS[url.slice(5)]!, shortCircuit: true }
    if (!url.startsWith(WEB.href) || !/\.(json|tsx)$/.test(url)) return next(url, context)
    const text = readFileSync(fileURLToPath(url), "utf8")
    return { format: "module", shortCircuit: true, source: url.endsWith(".json") ? `export default ${text}` : ts.transpileModule(text, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } }).outputText }
  },
})
Object.assign(process.env, { TELEGRAM_WEBHOOK_SECRET: "s", TELEGRAM_CHAT_ID: "1", TELEGRAM_ALLOWED_USER_ID: "1", TELEGRAM_BOT_TOKEN: "x", TELEGRAM_ALLOWED_CHAT_IDS: "-5", CRON_SECRET: "c" })
const { POST } = await import("../app/api/telegram/webhook/route.ts"), { GET } = await import("../app/api/cron/[job]/route.ts"), { drawCard } = await import("../lib/telegram/image.tsx")

// The evening of the data itself, whenever the test runs: a week later there would be no counts any more.
const data = <T>(name: string) => JSON.parse(readFileSync(new URL(`data/${name}.json`, WEB), "utf8")) as T
const { as_of, strategies } = data<{ as_of: string; strategies: Record<string, { as_of: string; items: { ticker: string }[] }> }>("ideas"), board = data<Board>("strategies"), universe = data<{ shares: Share[] }>("universe").shares
const now = Date.parse(`${as_of}T19:10:00+09:00`), DAY = 86_400
mock.timers.enable({ apis: ["Date"], now })
const errors = mock.method(console, "error", () => {}) // a refusal that a test asks for is no news
const load = globalThis.fetch // the drawing engine reads a part of itself this way

/** Prices as Yahoo sends them, rising by one a day up to the evening of the data. It knows no shares of the KOSPI by the code 999999. */
function yahoo(url: URL): Response {
  const at = Math.floor(now / 1000) - 4 * 3600, series = (symbol: string, days: number) => {
    const timestamp = Array.from({ length: days }, (_, i) => at - (days - 1 - i) * DAY), close = timestamp.map((_, i) => 1000 - days + i)
    return { meta: { symbol, longName: `${symbol} Inc.`, currency: "USD", gmtoffset: 0, regularMarketPrice: 999, regularMarketTime: at, regularMarketVolume: 1000, previousClose: 900 }, timestamp, indicators: { quote: [{ open: close, high: close, low: close, close, volume: close }] } }
  }
  if (url.pathname.endsWith("/saved")) return Response.json({ finance: { result: [{ quotes: ["AAPL", "NVDA"].map((symbol, i) => ({ symbol, longName: symbol, marketCap: 5e12 - i * 1e12, regularMarketPrice: 100, regularMarketChangePercent: 1, regularMarketTime: at })) }] } })
  if (url.pathname.endsWith("/spark")) return Response.json({ spark: { result: url.searchParams.get("symbols")!.split(",").map((symbol) => ({ symbol, response: [series(symbol, 1)] })) } })
  const symbol = decodeURIComponent(url.pathname.split("/").at(-1)!)
  return symbol.startsWith("999999") ? Response.json({}, { status: 404 }) : Response.json({ chart: { result: [series(symbol, url.searchParams.has("range") ? 5 : 600)] } })
}

const sizeOf = (png: ArrayBuffer) => { const view = new DataView(png); return [view.getUint32(16), view.getUint32(20)] }

type Button = { text: string; callback_data?: string; url?: string }
type Sent = { method: string; chat: string; text: string; /** The picture whose place it takes. */ edits?: number; keys: string[] | null; buttons: Button[]; size: number[] | null }
type Asked = { room?: boolean; /** What Telegram does not take: a method, or a field of it. */ refused?: string[]; /** Whether the source of prices answers. */ priced?: boolean; /** The words are behind a button that was pressed, under a picture. */ pressed?: boolean }
/** Stands in for Telegram and for the source of prices: what the bot sends, and the small courtesies apart. */
function listen({ refused = [], priced = true }: Asked): { sent: Sent[]; also: string[] } {
  const sent: Sent[] = [], also: string[] = []
  globalThis.fetch = (async (address: string, init: { body: string | FormData }) => {
    const url = new URL(address)
    if (url.protocol === "data:") return load(address)
    if (url.host !== "api.telegram.org") return priced ? yahoo(url) : Response.json({}, { status: 500 })
    const method = url.pathname.split("/").at(-1)!, body = typeof init.body === "string" ? JSON.parse(init.body) : Object.fromEntries(init.body), markup = typeof body.reply_markup === "string" ? JSON.parse(body.reply_markup) : body.reply_markup
    if (refused.some((name) => name === method || name in body)) return Response.json({ ok: false, description: "no" }, { status: 400 })
    if (!/^(send|editMessageMedia)/.test(method) || method === "sendChatAction") { also.push(method); return Response.json({ ok: true }) }
    const photo = body.photo ?? body.answer, png = photo && await (photo as Blob).arrayBuffer(), media = body.media && JSON.parse(body.media)
    assert.ok(!media || (media.type === "photo" && media.media === "attach://answer"))
    sent.push({ method, chat: String(body.chat_id), text: media?.caption ?? body.caption ?? body.text, ...(body.message_id ? { edits: Number(body.message_id) } : {}), keys: markup?.keyboard?.flat().map((b: Button) => b.text) ?? null, buttons: markup?.inline_keyboard?.flat() ?? [], size: png ? sizeOf(png) : null })
    return Response.json({ ok: true })
  }) as unknown as typeof fetch
  return { sent, also }
}
/** What the bot sends back. */
async function ask(text: string, { room = false, pressed = false, ...rest }: Asked = {}): Promise<{ status: number; sent: Sent[]; also: string[] }> {
  mock.timers.tick(30_000) // a price is held for some seconds: the next question asks for it again
  const { sent, also } = listen(rest)
  const chat = room ? { id: -5, type: "supergroup" } : { id: 1, type: "private" }, from = { id: room ? 77 : 1, is_bot: false }, message = { message_id: 1, date: Math.floor(now / 1000), chat }
  const update = pressed ? { update_id: 1, callback_query: { id: "q", from, data: text, message: { ...message, photo: [{}] } } } : { update_id: 1, message: { ...message, text, from } }
  const response = await POST(new Request("http://bot", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "s" }, body: JSON.stringify(update) }))
  return { status: response.status, sent, also }
}
const names = (buttons: Button[]) => buttons.map((b) => b.text)
const kinds = (sent: Sent[]) => sent.map((m) => m.method)

const PICTURES = ["/today", "/today 3000만", "/orders", "/orders kr", "/orders us", "/portfolio", "/portfolio dual", "/portfolio 3000만", "/buy", "/top3", "/dual 3000만", "/trades", "/trades dual p2", "/asset", "/asset 3000만 dual", "/return", "/return 5Y", "/cap", "/cap us", "/volume", "/gainers", "/gainers us 1m down",
  "/rank", "/rank us 2020", "/regime", "/regime us", ...board.strategies.map((s) => `/strategy ${s.key}`), "/market", "/market us all", "/odds", "/stock 삼성전자 5년", "/stock NVDA", "/stock 모더나 3000만", "/stock 코스피", "/stock ZZZZ"]

test("every answer is one picture that fits a phone, and every button under it is answered by one", async () => {
  const pressed = new Set<string>()
  for (const text of PICTURES) {
    const { status, sent, also } = await ask(text), [one] = sent
    assert.ok(status === 200 && sent.length === 1 && also.includes("sendChatAction"), `${text}: ${sent.length}`)
    // Telegram makes a picture smaller until its longer side is 1,280: a higher one could not be read.
    assert.ok(one!.method === "sendPhoto" && one!.size![0] === 1080 && one!.size![1]! > 250 && one!.size![1]! < 1900 && one!.text.length > 3 && one!.text.length <= 1000 && !/undefined|NaN|null/.test(one!.text), `${text}: ${one!.method} ${one!.size} ${one!.text}`)
    assert.ok(one!.buttons.length && one!.buttons.every((b) => b.url || Buffer.byteLength(b.callback_data!) <= 64), `${text}: ${JSON.stringify(one!.buttons)}`)
    for (const b of one!.buttons) if (b.callback_data && !b.callback_data.startsWith("/stock ")) pressed.add(b.callback_data)
  }
  // The text of each, so that not all of them have to be drawn.
  for (const data of pressed) {
    const { sent } = await ask(`${data} 텍스트`, { pressed: true })
    assert.ok(sent.length === 1 && sent[0]!.method === "sendMessage" && sent[0]!.text.length > 20 && !/\?|undefined|NaN/.test(sent[0]!.text), `${data}: ${sent[0]?.text}`)
  }
  assert.equal(errors.mock.callCount(), 0, JSON.stringify(errors.mock.calls.map((c) => String(c.arguments))))
})

test("every strategy is told by its name alone, and no share is lost to one that sounds like it", async () => {
  const told = async (text: string) => (await ask(`${text} 텍스트`)).sent[0]!, index = indexOf(universe, { model: [], large: [] })
  for (const s of board.strategies) {
    const title = s.kind === "followed" ? STRATEGIES[s.key as StrategyKey].short : s.title
    for (const words of [s.title, `/strategy ${s.key}`]) { const { text, buttons } = await told(words); assert.ok(text.startsWith(title) && buttons.some((b) => b.url?.endsWith(`/strategy/${s.key}`)), `${words}: ${text}`) }
    // The shares that its name only resembles are offered under it, and found by their own.
    for (const share of findShares(index, s.name).shares.slice(0, 6)) {
      assert.ok(names((await told(s.name)).buttons).includes(nameOf(share)), s.name)
      assert.ok((await told(share.name)).text.startsWith(nameOf(share)), share.name)
    }
  }
  // Those of a family come as buttons, and what is no strategy says so.
  const several = await told("/strategy 팩터"), none = await told("/strategy 삼성전자")
  assert.ok(several.text === "팩터?" && several.buttons.length > 1 && several.buttons.every((b) => b.callback_data!.startsWith("/strategy ")), JSON.stringify(several))
  assert.ok(none.text.startsWith("? 삼성전자") && names(none.buttons).includes("RANK"), none.text)
  assert.ok((await told("/strategy dual 3000만")).text.includes("₩30,000,000"))
})

test("strategies longer than any there is, and all of them long after the updates have ended, still fit a phone", async () => {
  const s = board.strategies.find((own) => own.holding && own.fund && own.beside === "KR")!, evening = new Date(now), late = new Date(now + 60 * DAY * 1000), long = [...universe].filter((own) => own.market === "KR").sort((a, b) => b.name.length - a.name.length).slice(0, 60).map(({ market, ticker, name }) => ({ market, ticker, name, since: as_of }))
  const many: BoardStrategy = { ...s, key: "new", name: "이름이 아주 긴 새 전략 (최근 1년)", title: "한국 이름이 아주 긴 새 전략 (최근 1년)", holding: { ...s.holding!, held: long, came: long, left: long, waiting: long.slice(0, 5) } }
  const wide: Board = { ...board, strategies: [...board.strategies, ...Array.from({ length: 40 }, (_, i) => ({ ...many, key: `new-${i}` }))] }
  const cards = [strategyCard(board, many, evening), strategyCard(board, many, late), leagueCard(wide, "KR", "1Y", late), regimeCard(wide, "KR", late), ...board.strategies.filter((own) => own.kind !== "followed").map((own) => strategyCard(board, own, late))]
  for (const card of cards) {
    const [width, height] = sizeOf(new Uint8Array(await drawCard(card)).buffer)
    assert.ok(width === 1080 && height! < 1900, `${card.title}: ${height}`)
  }
})

test("the menu that is registered with Telegram, the help and what the bot answers are the same commands", async () => {
  const menu = [...readFileSync(new URL("../../verdict/telegram/webhook.py", WEB), "utf8").matchAll(/\{"command": "(\w+)", "description": "([^"]+)"\}/g)].filter(([, command]) => command !== "help"), help = (await ask("/help")).sent[0]!.text
  assert.deepEqual(menu.map(([, command]) => command), [...help.matchAll(/^\/(\w+)/gm)].map(([, command]) => command))
  for (const [, command, description] of menu) {
    const example = /예: ([^)]+)/.exec(description!)?.[1] ?? `/${command}`
    if (command !== "refresh") assert.ok((await ask(`${example} 텍스트`)).sent.every(({ text }) => text !== help && !text.includes("?")), example)
  }
})

test("a choice changes the picture in its place, and a way on brings a new one", async () => {
  const { buttons } = (await ask("/cap")).sent[0]!, us = buttons.find((b) => b.text === "US")!, on = buttons.find((b) => b.text === "MARKET")!
  assert.equal(buttons[0]!.text, "✓ KR")
  const { sent: [there], also } = await ask(us.callback_data!, { pressed: true })
  assert.deepEqual([there!.method, there!.edits, there!.size![0], names(there!.buttons).slice(0, 2), also.sort()], ["editMessageMedia", 1, 1080, ["KR", "✓ US"], ["answerCallbackQuery", "sendChatAction"]])
  assert.ok(there!.text.startsWith("US MARKET CAP\n1. AAPL $5.00T"), there!.text)
  assert.equal((await ask(on.callback_data!, { pressed: true })).sent[0]!.method, "sendPhoto")
  // Where Telegram no longer lets the old one be changed, a new one says it.
  assert.deepEqual(kinds((await ask(us.callback_data!, { pressed: true, refused: ["editMessageMedia"] })).sent), ["sendPhoto"])
  assert.deepEqual((await ask("~/refresh", { pressed: true })).sent, [], "a button can start nothing")
})

test("an amount asks for counts, and one that cannot be read is asked for again", async () => {
  const words = (await ask("3000만 텍스트")).sent[0]!.text
  assert.ok(words.includes("₩30,000,000") && words.includes("수량"), words)
  for (const text of ["/top3 5만", "/dual 2000억", "/buy 많이", "/asset 많이"]) {
    const { sent } = await ask(text)
    assert.ok(sent.length === 1 && sent[0]!.method === "sendMessage" && sent[0]!.text.startsWith("₩?") && sent[0]!.text.endsWith(`${text.split(" ")[0]} 3000만`), `${text}: ${sent[0]!.text}`)
  }
})

test("the portfolio stands at the latest price, or at the published close where there is none", async () => {
  const one = (await ask("현재 포트폴리오")).sent[0]!
  assert.ok(strategies.top3!.items.every((i) => one.buttons.some((b) => b.callback_data === `/stock ${i.ticker}`)))
  assert.ok((await ask("/portfolio 텍스트")).sent[0]!.text.includes("$999.00"))
  const silent = (await ask("/portfolio 텍스트", { priced: false })).sent[0]!.text
  assert.ok(silent.includes(`${strategies.top3!.as_of.slice(5).replace("-", ".")} 종가`) && !silent.includes("$999.00"), silent)
})

test("rankings stand without the source of prices too, by the published order", async () => {
  for (const text of ["/cap", "/volume", "/cap us", "/gainers 1m"]) assert.ok((await ask(`${text} 텍스트`, { priced: false })).sent[0]!.text.length > 100, text)
  assert.match((await ask("/gainers", { priced: false })).sent[0]!.text, /NO PRICE/)
})

test("a share is analysed, and its buttons bring other periods", async () => {
  const one = (await ask("삼성전자 3000만")).sent[0]!
  assert.match(one.text, /^삼성전자 ₩999, \+99 \(\+11\.00%\)/)
  const five = one.buttons.find((b) => b.text === "5Y")!
  assert.equal(five.callback_data, "~/stock 005930 5Y 3000만")
  assert.ok(names((await ask(five.callback_data!, { pressed: true })).sent[0]!.buttons).includes("✓ 5Y"))
  assert.match((await ask("/stock 005930 텍스트", { priced: false })).sent[0]!.text, /RS/)
})

test("what is asked for unclearly comes back as buttons, and what nobody knows brings the menu", async () => {
  const which = (await ask("종목 분석")).sent[0]!, several = (await ask("삼성")).sent[0]!
  assert.ok(["KOSPI", "S&P 500", "NASDAQ 100"].every((name) => names(which.buttons).includes(name)) && names(several.buttons).includes("삼성전자"))
  for (const { text, callback_data } of [...which.buttons, ...several.buttons]) {
    const [found] = (await ask(`${callback_data} 텍스트`, { pressed: true })).sent
    assert.ok(Buffer.byteLength(callback_data!) <= 64 && found!.text.startsWith({ KOSPI: "코스피", "NASDAQ 100": "나스닥 100" }[text] ?? text), `${callback_data}: ${found!.text.slice(0, 80)}`)
  }
  assert.match((await ask("/stock ZZZZ")).sent[0]!.text, /^ZZZZ \$999\.00/)
  for (const text of ["/stock 999999", "없는회사이름"]) assert.ok(names((await ask(text)).sent[0]!.buttons).includes("TODAY"), text)
  assert.match((await ask("/stock ZZZZ", { priced: false })).sent[0]!.text, /NO PRICE/)
})

test("a picture that is not taken comes as text, and only a text that is not taken asks Telegram to try again", async () => {
  const { status, sent } = await ask("/dual 3000만", { refused: ["sendPhoto", "sendChatAction"] })
  assert.ok(status === 200 && sent.every((m) => m.method === "sendMessage") && sent[0]!.text.includes("수량"), JSON.stringify(sent))
  assert.equal((await ask("/dual 3000만", { refused: ["sendPhoto", "sendMessage"] })).status, 503)
  assert.deepEqual(kinds((await ask("/dual 3000만 text")).sent), ["sendMessage"])
  assert.ok(errors.mock.calls.length && !errors.mock.calls.some((c) => /botx|api\.telegram/.test(String(c.arguments))), "the log never holds the bot's address")
})

test("a chat of two gets the buttons of the input box, a room answers to commands only, and none of its members can start an update", async () => {
  assert.ok((await ask("/start")).sent[0]!.keys!.includes("오늘 매매") && (await ask("명령어")).sent[0]!.keys)
  assert.deepEqual((await ask("3000만", { room: true })).sent, [])
  assert.equal((await ask("/buy 3000만", { room: true })).sent.length, 1)
  assert.equal((await ask("~/stock NVDA 6M", { room: true, pressed: true })).sent[0]!.method, "editMessageMedia")
  assert.match((await ask("/refresh", { room: true })).sent[0]!.text, /관리자만/)
  const help = (await ask("/help", { room: true })).sent[0]!
  assert.ok(!help.keys && !/refresh/.test(help.text))
})

/** What a schedule brings to the room, at an hour of Seoul. */
async function scheduled(moment: string, { secret = "c", job = "orders", ...rest }: Asked & { secret?: string; job?: string } = {}): Promise<{ status: number; result?: string; error?: string; sent: Sent[] }> {
  mock.timers.setTime(Date.parse(`${moment}:00+09:00`))
  const { sent } = listen(rest), response = await GET(new Request("http://bot", { headers: { authorization: `Bearer ${secret}` } }), { params: Promise.resolve({ job }) })
  return { status: response.status, ...(await response.json()), sent }
}
test("before an open and before a close the room is told what to order, once, and on no other day", async () => {
  const day = sessionAfter("KR", as_of), [, month, date] = day.split("-"), saturday = new Date(Date.parse(day) + ((6 - new Date(day).getUTCDay()) % 7) * DAY * 1000).toISOString().slice(0, 10)
  const morning = await scheduled(`${day}T08:40`), [one] = morning.sent
  assert.ok(morning.status === 200 && morning.result === "sent" && morning.sent.length === 1 && one!.method === "sendPhoto" && one!.chat === "1" && one!.size![0] === 1080, JSON.stringify(morning))
  assert.ok(one!.text.startsWith(`KR OPEN ${month}.${date} `) && names(one!.buttons).includes("REFRESH"), one!.text)
  assert.deepEqual([(await scheduled(`${day}T08:45`)).result, (await scheduled(`${saturday}T08:40`)).result, (await scheduled(`${saturday}T08:40`)).sent], ["told", "closed", []], "Vercel may deliver a run twice")
  const afternoon = await scheduled(`${day}T15:05`)
  assert.ok(afternoon.sent.length === 1 && afternoon.sent[0]!.text.startsWith(`KR CLOSE ${month}.${date} `), JSON.stringify(afternoon))
  // Without prices the conditions are in words, and a picture that is not taken comes as text.
  const silent = await scheduled(`${day}T15:20`, { priced: false }), plain = await scheduled(`${day}T15:29`)
  assert.ok(silent.status === 200 && silent.sent.length === 1 && plain.result === "told", JSON.stringify(silent))
  const text = await scheduled(`${day}T18:00`, { refused: ["sendPhoto"] })
  assert.ok(text.status === 200 && text.sent[0]!.method === "sendMessage" && text.sent[0]!.text.includes("시가 주문"), JSON.stringify(text))
})

test("what the room could not be told is not passed over, and nobody else can start it", async () => {
  const day = sessionAfter("KR", sessionAfter("KR", as_of)), failed = await scheduled(`${day}T08:40`, { refused: ["reply_markup"] })
  assert.deepEqual([failed.status, failed.sent.map((m) => m.text)], [502, ["주문 알림을 보내지 못했습니다. /orders kr"]])
  assert.deepEqual([(await scheduled(`${day}T15:05`, { secret: "x" })).status, (await scheduled(`${day}T15:05`, { job: "other" })).status], [401, 404])
  delete process.env.CRON_SECRET
  assert.equal((await scheduled(`${day}T15:05`, { secret: "" })).status, 503)
})
