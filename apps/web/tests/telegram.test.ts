import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import type { History } from "../lib/prices/contract.ts"
import { monthsOf, USUAL } from "../lib/odds.ts"
import { IdeasSchema, NavSchema, RankSchema, TradesSchema, UniverseSchema, type Earned, type IdeaItem, type Trade } from "../lib/schemas.ts"
import { indexOf } from "../lib/search.ts"
import type { SharePage } from "../lib/share-page.ts"
import { amountText, order, parseAmount } from "../lib/sizing.ts"
import { KEYS, STRATEGIES } from "../lib/strategies.ts"
import { bookCard } from "../lib/telegram/book.ts"
import { help, dispatchScheduled, messageOf, requestRefresh, roleFor, secretMatches, splitTelegram, type TelegramUpdate } from "../lib/telegram/bot.ts"
import { captionOf, wordsOf, type Card } from "../lib/telegram/card.ts"
import { marketCard, returnCard } from "../lib/telegram/compare.ts"
import { assetCard, tradePages, tradesCard } from "../lib/telegram/ledger.ts"
import { oddsAnswer, planWords, readPlan } from "../lib/telegram/odds.ts"
import { argsOf, KEYBOARD, readMessage } from "../lib/telegram/read.ts"
import { rankCard } from "../lib/telegram/rank.ts"
import { timeSteps } from "../lib/telegram/scale.ts"
import { rangeOf, seek, shareCard } from "../lib/telegram/share.ts"
import { todayCard } from "../lib/telegram/today.ts"
import { bigText, dayName, nameOf, sumText, won } from "../lib/telegram/words.ts"

const config = { secret: "s", chatId: "123", userId: "123", allowedChatIds: ["-1001"], githubToken: "t", repository: "owner/repo" }
const update = (text = "/status", user = 123, chat = 123, type = "private"): TelegramUpdate => ({
  update_id: 456,
  message: { message_id: 7, date: Math.floor(Date.now() / 1000), text, from: { id: user, is_bot: false }, chat: { id: chat, type } },
})
const role = (asked: TelegramUpdate) => { const message = messageOf(asked); return message ? roleFor(message, config) : null }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

test("only the owner administers; allowed groups read; strangers and forwards are ignored", () => {
  assert.ok(secretMatches("secret", "secret"))
  assert.ok(!secretMatches("secret", null) && !secretMatches("secret", "wrong"))
  assert.equal(role(update()), "admin")
  assert.equal(role(update("/status", 999, -1001, "supergroup")), "member")
  assert.equal(role(update("/status", 999, 999)), null)
  const forwarded = update()
  forwarded.message!.forward_origin = { type: "user" }
  assert.equal(role(forwarded), null)
  assert.ok(!help("member", true).includes("/refresh") && help("admin", true).includes("/refresh"))
  assert.ok(help("member", true).includes("NVDA") && !help("member", false).includes("NVDA"), "in a room only commands are read")
})

test("a pressed button asks for the one who pressed it, and only for something to read", () => {
  const press = (data: string, user = 123, chat = 123, type = "private"): TelegramUpdate => ({ update_id: 457, callback_query: { id: "9", from: { id: user, is_bot: false }, data, message: { message_id: 8, date: 1, chat: { id: chat, type }, from: { id: 5, is_bot: true }, photo: [{}] } } })
  assert.equal(messageOf(press("/stock NVDA 5년"))?.text, "/stock NVDA 5년")
  assert.deepEqual([role(press("/stock NVDA")), role(press("/stock NVDA", 999, -1001, "supergroup")), role(press("/stock NVDA", 999, 999))], ["admin", "member", null])
  for (const data of ["/refresh", "~/refresh", "/chatid", "3000만", "/stocks", "/start"]) assert.equal(messageOf(press(data)), undefined, data)
  // With a ~ the answer takes the place of the picture that was pressed.
  assert.deepEqual([messageOf(press("~/cap us"))?.text, messageOf(press("~/cap us"))?.edits, messageOf(press("/cap us"))?.edits], ["/cap us", 8, undefined])
  for (const data of ["/rank us 2020", "/regime kr", "/strategy momentum-kr"]) assert.equal(messageOf(press(data))?.text, data)
})

test("a long reply is cut into messages Telegram takes, and none is lost", () => {
  const long = "한글😀".repeat(2500)
  const chunks = splitTelegram(long)
  assert.equal(chunks.join(""), long)
  assert.ok(chunks.every((c) => c.length <= 3500))
})

test("refresh dispatches main once and never queues behind an active run", async () => {
  const calls: RequestInit[] = []
  const idle = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(init ?? {})
    return String(url).includes("/runs?") ? json({ workflow_runs: [] }) : new Response(null, { status: 204 })
  }
  assert.ok((await requestRefresh(update("/refresh"), config, idle as typeof fetch)).includes("시작"))
  assert.deepEqual(JSON.parse(String(calls[1]?.body)), { ref: "main", inputs: { telegram_request_id: "456" } })
  const busy = async () => json({ workflow_runs: [{ id: 1, display_title: "refresh-daily", status: "in_progress", html_url: "https://github.com/o/r/actions/runs/1" }] })
  assert.ok((await requestRefresh(update("/refresh"), config, busy as typeof fetch)).includes("이미"))
  assert.equal(await dispatchScheduled("refresh-daily.yml", config, busy as typeof fetch), "active")
  assert.equal(await dispatchScheduled("refresh-daily.yml", { repository: "owner/repo" }), "unconfigured")
})

test("each scheduled job starts its own workflow", async () => {
  const urls: string[] = []
  const idle = async (url: string | URL | Request) => {
    urls.push(String(url))
    return String(url).includes("/runs?") ? json({ workflow_runs: [] }) : new Response(null, { status: 204 })
  }
  assert.equal(await dispatchScheduled("refresh-market.yml", config, idle as typeof fetch), "dispatched")
  assert.ok(urls.length === 2 && urls.every((url) => url.includes("/workflows/refresh-market.yml/")))
})

const ideas = IdeasSchema.parse(JSON.parse(readFileSync(new URL("../data/ideas.json", import.meta.url), "utf8")))
const strategies = KEYS.map((key) => ({ key, ...STRATEGIES[key], ...ideas.strategies[key] })), [top3, dual] = [strategies[0]!, strategies[1]!]
const file = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"))
const nav = NavSchema.parse(file("nav")), trades = TradesSchema.parse(file("trades")), rank = RankSchema.parse(file("rank"))
const now = new Date(Date.parse(`${ideas.as_of}T10:00:00Z`)), long = new Date(now.getTime() + 60 * 86_400_000) // the evening of the data, and long after the updates have ended
const FLAWS = /[—·]|NaN|undefined|null|false|Infinity/
/** All that a reader sees of some cards: what they say in text, and what stands under their pictures. */
const allOf = (cards: Card[]) => cards.map((card) => `${wordsOf(card)}\n${captionOf(card)}`).join("\n")

test("amounts are read the way people write them, and read back", () => {
  const cases: [string, number | null][] = [["3000만", 3e7], ["3천만원", 3e7], ["1억 5천", 1.5e8], ["1.5억", 1.5e8], ["30,000,000원", 3e7], ["3000", 3e7],
    ["1억2천3백만", 1.23e8], ["500만", 5e6], ["천만원", 1e7], ["백만원", 1e6], ["1억 천만", 1.1e8], ["10만원", 1e5], ["1000억", 1e11],
    ["삼성전자", null], ["0", null], ["", null], ["-5만", null], ["9만", null], ["2000억", null], ["만원", null], ["1억 5천 10년", null]]
  for (const [text, won] of cases) assert.equal(parseAmount(text), won, text)
  for (const won of [1e5, 1e7, 3e7, 1e8, 1.5e8, 123_450_000, 1e11]) assert.equal(parseAmount(amountText(won)), won)
  assert.deepEqual([parseAmount("0", 0), parseAmount("0원", 0), parseAmount("5만", 0), amountText(0)], [0, 0, 5e4, "0원"], "a monthly sum may be nothing")
})

test("a message is a command, a button, an amount or a share", () => {
  const read = (text: string, plain = true) => { const i = readMessage(text, plain); return i && [i.command, i.capital, i.query, i.textOnly] }
  assert.deepEqual(read("/top3@bot 3천만원"), ["/top3", 3e7, "", false])
  assert.deepEqual(read("듀얼 모멘텀 3,000만원"), ["/dual", 3e7, "", false])
  assert.deepEqual(read("3000만"), ["/buy", 3e7, "", false]) // every strategy
  // Buttons and commands of earlier versions still answer.
  for (const old of ["보유 종목과 수량 3,000만원", "보유와 수량 3,000만원", "매수 후보 3,000만원", "살 종목 3,000만원", "/follow 3000만", "/picks", "/buy"]) assert.equal(read(old)?.[0], "/buy", old)
  for (const old of ["포폴", "포트폴리오", "내 보유", "모델 비중 3,000만원", "모델 보유", "현황", "/holdings", "/status"]) assert.equal(read(old)?.[0], "/portfolio", old)
  for (const old of ["매매 대기", "/signals"]) assert.equal(read(old)?.[0], "/today", old)
  // Plain words, for whoever knows no command. A share is none of them.
  const talk: [string, string, string?][] = [["오늘 뭐 사?", "/today"], ["오늘", "/today"], ["내 종목", "/portfolio"], ["매매 내역 보여줘", "/trades"], ["포트폴리오 좀 보여줘", "/portfolio"], ["수익률", "/return"], ["확률", "/odds"], ["명령어", "/help"], ["안녕", "/help"],
    ["시총 순위", "/cap"], ["미국 시총 순위", "/cap", "us"], ["거래량 순위 알려줘", "/volume"], ["수익률 순위", "/gainers"], ["급락주", "/gainers", "down"], ["시장별 시가총액 변화", "/market"], ["삼성전자", "/stock", "삼성전자"], ["오늘이엔엠", "/stock", "오늘이엔엠"], ["코스피", "/stock", "코스피"],
    ["전략", "/rank"], ["미국 전략 순위", "/rank", "us"], ["전략 순위 좀 보여줘!", "/rank"], ["전략 수익률", "/return"], ["지금 시장 어때?", "/regime"], ["미국 시장 상황", "/regime", "us"], ["시장", "/market"], ["한국 모멘텀", "/stock", "한국 모멘텀"]]
  for (const [text, command, query = ""] of talk) assert.deepEqual(read(text), [command, null, query, false], text)
  assert.deepEqual(read("/dual text"), ["/dual", null, "", true])
  assert.deepEqual(read("/odds 3000만 월 200만 10억 6년"), ["/odds", null, "3000만 월 200만 10억 6년", false])
  assert.deepEqual(read("SK 하이닉스 1억 5천"), ["/stock", 1.5e8, "SK 하이닉스", false])
  assert.deepEqual([read("/stock 005930"), read("005930"), read("삼성전자 텍스트")], [["/stock", null, "005930", false], ["/stock", null, "005930", false], ["/stock", null, "삼성전자", true]])
  assert.deepEqual(read("/top3 많이"), ["/top3", null, "많이", false]) // no amount: the words are left, and the bot says so
  assert.deepEqual([read("/rank us 2020"), read("/strategy 52주 신고가"), read("/strategy dual 3000만")], [["/rank", null, "us 2020", false], ["/strategy", null, "52주 신고가", false], ["/strategy", 3e7, "dual", false]]) // a year, a name, and an amount
  assert.equal(read("점심 뭐 먹지", false), null)
  assert.deepEqual([read("S&P 500"), read("/stock KODEX 200 3000만"), read("/stock 나스닥 100 5년")], [["/stock", null, "S&P 500", false], ["/stock", 3e7, "KODEX 200", false], ["/stock", null, "나스닥 100 5년", false]])
  assert.deepEqual([read("/stock 005930 5년 3,000만원"), read("종목 분석"), read("종목 분석 삼성전자")], [["/stock", 3e7, "005930 5년", false], ["/stock", null, "", false], ["/stock", null, "삼성전자", false]])
  const keys = KEYBOARD.keyboard.flat().map((button) => read(button.text)![0])
  assert.ok(new Set(keys).size === keys.length && !keys.includes("/help"), "each button has a command of its own")
  assert.deepEqual(argsOf("us 1m 하락 p2 dual 많이"), { key: "dual", market: "US", period: "1M", down: true, page: 2, rest: ["많이"] })
  assert.equal(argsOf("kr 2020년부터").period, "2020")
})

test("a picture speaks Korean, and the text under it is read by whoever is in the room", () => {
  assert.deepEqual([nameOf({ market: "US", ticker: "MRNA", name: "모더나" }), nameOf({ market: "KR", ticker: "005930", name: "삼성전자" })], ["MRNA", "삼성전자"])
  assert.deepEqual([won(-1234567.4), won(-0.2), dayName("2026-12-28")], ["-₩1,234,567", "₩0", "12.28 MON"])
  assert.deepEqual([bigText(1287.4e12, "KR"), bigText(0.42e12, "KR"), bigText(5.02e12, "US"), bigText(38.44e9, "US")], ["₩1,287T", "₩0.42T", "$5.02T", "$38.4B"])
  assert.deepEqual([sumText(1287.4e12, "KR"), sumText(0.42e12, "KR"), sumText(5.02e12, "US"), sumText(38.44e9, "US")], ["1,287조원", "4,200억원", "5.02조 달러", "384억 달러"])
  const cards = [todayCard(strategies, 3e7, 1400, now), bookCard(strategies, { quotes: {}, levels: ideas, now, capital: null }), returnCard(strategies, nav, "5Y"), marketCard(rank, "KR", "10Y"), ...strategies.flatMap((s) => [tradesCard(s, trades.strategies[s.key], 1, {}, ideas), assetCard(s, trades.strategies[s.key], nav, 1e8)])]
  for (const card of cards) {
    assert.doesNotMatch(wordsOf(card), /\b(TODAY|PORTFOLIO|TOP 3|DUAL|BUY|SELL|HOLD|WEIGHT|QTY|PRICE|RETURN|NEXT|SINCE|TRADE|ASSET|CLOSE|KOSPI|BACKTEST)\b/)
    assert.doesNotMatch(card.caption.join("\n").replaceAll(/: .*/g, ""), /[가-힣]/)
  }
})

test("share counts fit the money", () => {
  const kr = order({ market: "KR", price: 10_000 }, 10, 10_000_000, 1400)
  assert.deepEqual([kr.shares, kr.cost_krw], [99, 992_970])
  assert.equal(order({ market: "US", price: 5000 }, 5, 10_000_000, 1400).shares, 0)
  for (const s of strategies) for (const capital of [1e6, 3e7, 1e9]) {
    const text = allOf([bookCard([s], { quotes: {}, levels: ideas, now, capital, page: 1 })])
    assert.ok(s.items.every((i) => text.includes(nameOf(i))), text)
    assert.ok(Number(/합계[^₩]*₩([\d,]+)/.exec(text)![1]!.replaceAll(",", "")) <= capital)
    assert.doesNotMatch(text, FLAWS)
  }
})

const share: IdeaItem = { market: "US", ticker: "NVDA", name: "엔비디아", price: 100, quote_date: "2026-12-24", reason: "S&P 500, 나스닥 100", weight_pct: 25, rs: 99, rank: 1, gain_pct: 90, traded_krw: null, signal: null }
const named = (name: string, over: Partial<IdeaItem> = {}): IdeaItem => ({ ...share, ticker: name, name, ...over })
/** Asked for on a Friday and bought on the Monday, as was the index's ETF. */
const signal = { day: "2026-12-18", entry_date: "2026-12-21", price: 90, return_pct: 10, index: "NASDAQ100", index_pct: 1 } satisfies IdeaItem["signal"]
const earned: Earned = { day: "2026-08-21", entry_date: "2026-08-24", return_pct: 9.57, indexes: [{ key: "NASDAQ100", return_pct: -7.57 }, { key: "SP500", return_pct: -6.47 }] }
const evening = new Date("2026-12-28T19:10:00+09:00")

const deal = (over: Partial<Trade> = {}): Trade => ({ market: "US", day: "2026-12-28", lines: [], sell: [], less: [], buy: [], more: [], keep: [], funds: null, ...over })

test("today's card names both strategies, what each asks for and when, and counts for an amount", () => {
  const leaving = [{ ...share, ticker: "CRL", name: "찰스 리버", status: "held" as const, day: "2026-11-06", entry_date: "2026-11-09", price: 90, exit_date: null, last: 100, return_pct: 3, index: "NASDAQ100" as const, index_pct: 1 }]
  const both = [{ ...top3, as_of: "2026-12-24", next: "2026-12-31", items: [named("MRNA")], leaving, trades: [deal({ sell: ["CRL"], buy: ["MRNA"] })], signal: earned }, { ...dual, as_of: "2026-12-28", next: "2026-12-30", trades: [], signal: null }]
  const card = todayCard(both, null, 1400, evening), text = wordsOf(card)
  assert.deepEqual(card.caption, ["TOP 3: 12.28 MON 23:30 KST\nSELL CRL\nBUY MRNA", "DUAL: NO TRADE"])
  for (const said of ["[상위 3종목]", "12.28(월) 23:30 매매", "누적 수익률 +9.6% (26.08.24 이후, 백테스트)", "나스닥 100 -7.6%", "다음 알림 01.01(금)", "[듀얼 모멘텀]", "매매 없음", "코스피 100일선 대비"]) assert.ok(text.includes(said), `${said}: ${text}`)
  const counted = wordsOf(todayCard(both, 3e7, 1400, evening))
  assert.ok(/MRNA[^\n]*53/.test(counted) && /CRL[^\n]*0%[^\n]*0/.test(counted) && counted.includes("₩30,000,000"), counted)
  assert.doesNotMatch(allOf([card]) + counted, FLAWS)
  // Each market has its hour, and the funds their part before and after.
  const two = todayCard([{ ...dual, as_of: "2026-12-28", next: "2026-12-30", items: [named("MRNA"), share, named("SPYM", { rs: null })], trades: [deal({ buy: ["MRNA"], funds: [100, 90] }), deal({ market: "KR", day: "2026-12-29", sell: ["000880"] })] }], 3e7, 1400, evening)
  assert.ok(["미국 12.28(월) 23:30 매매", "국내 12.29(화) 09:00 매매", "올웨더 ETF 100% → 90%", "SPYM"].every((said) => wordsOf(two).includes(said)), wordsOf(two))
  // The open is behind us, and the session still runs.
  assert.equal(todayCard(both, null, 1400, new Date("2026-12-29T01:00:00+09:00")).caption[0]!.split("\n")[0], "TOP 3: UNTIL 06:00 KST")
})

test("an evening whose decision did not come is never one without a trade, and what has ended gives no counts", () => {
  const s = { ...top3, as_of: "2026-12-24", next: "2026-12-31", trades: [] }, on = (at: string, over = {}) => allOf([todayCard([{ ...s, ...over }], 3e7, 1400, new Date(`${at}:00+09:00`))])
  assert.match(on("2026-12-28T19:00"), /매매 없음[^]*NO TRADE|NO TRADE[^]*매매 없음/)
  const NONE = /NO TRADE|매매 없음/
  const overdue = on("2027-01-01T22:00"), lacking = on("2026-12-28T19:00", { next: "2026-12-24" })
  assert.ok(overdue.includes("갱신 지연") && overdue.includes("TRADES POSSIBLE") && !NONE.test(overdue), overdue)
  assert.ok(lacking.includes("POSTPONED") && lacking.includes("그대로 보유하세요") && !NONE.test(lacking), lacking)
  const ended = allOf([todayCard(strategies, 3e7, 1400, long)])
  assert.ok(ended.includes("매매하지 마세요") && ended.includes("DO NOT TRADE") && !NONE.test(ended), ended)
  assert.doesNotMatch(allOf(strategies.map((one) => bookCard([one], { quotes: {}, levels: ideas, now: long, capital: 3e7, page: 1 }))), /수량 \d|합계/)
})

const quote = (price: number, previous: number) => ({ price, previous, at: Date.parse("2026-12-28T21:00:00Z") / 1000, day: [] })

const levels = { usdkrw: 1400, indices: { ...ideas.indices, NASDAQ100: [{ day: "2026-12-23", close: 990 }, { day: "2026-12-24", close: 1000 }] as typeof ideas.indices.NASDAQ100 } }

test("the portfolio carries what each share has made since it came in on to the price now", () => {
  const s = { ...top3, as_of: "2026-12-24", next: "2026-12-31", trades: [], track: null, leaving: [], signal: earned, items: [{ ...share, weight_pct: 50, signal }, named("PANW", { weight_pct: 50, rank: 2, signal: { ...signal, day: "2026-12-24", entry_date: null, price: null, return_pct: null, index_pct: null } })] }
  const at = new Date("2026-12-29T08:00:00+09:00"), card = (quotes = {}) => wordsOf(bookCard([s], { quotes, levels, now: at, capital: null, page: 1 }))
  const text = card({ NVDA: quote(110, 100), NASDAQ100: quote(1020, 1000), USDKRW: quote(1400, 1400) })
  assert.ok(/NVDA[^\n]*50%[^\n]*26\.12\.21[^\n]*\$90\.00[^\n]*\$110\.00[^\n]*\+21\.0%/.test(text) && /PANW[^\n]*편입 예정/.test(text) && text.includes("누적 수익률 +9.6% (26.08.24 이후"), text)
  assert.ok(/NVDA[^\n]*\$100\.00[^\n]*\+10\.0%/.test(card()) && card().includes("12.24 종가"), card())
  for (const page of [1, 2]) assert.doesNotMatch(allOf([bookCard(strategies, { quotes: {}, levels: ideas, now, capital: null, page })]), FLAWS)
})

test("every purchase of a year stands in the sheet, and the sums of the account add up", () => {
  for (const s of strategies) {
    const traded = trades.strategies[s.key], cards = Array.from({ length: tradePages(traded) }, (_, i) => tradesCard(s, traded, i + 1, {}, ideas))
    const rows = cards.flatMap((card) => card.blocks.flatMap((b) => (b.kind === "sheet" ? b.rows : [])))
    assert.equal(rows.length, traded.picks.length)
    assert.doesNotMatch(allOf(cards), FLAWS)
    const asset = assetCard(s, traded, nav, 1e8), shares = asset.blocks.flatMap((b) => (b.kind === "shares" ? b.rows : [])), hero = asset.blocks.flatMap((b) => (b.kind === "hero" ? [b.figure.text] : []))[0]!
    const number = (text: string) => Number(text.replace(/[₩,+]/g, "")), chart = asset.blocks.flatMap((b) => (b.kind === "chart" ? [b.chart] : []))[0]!
    assert.ok(Math.abs(1e8 + shares.reduce((sum, row) => sum + number(row.figure.text), 0) - number(hero)) <= 1e5 + shares.length, `${s.key}: ${hero}`)
    // When it bought and sold stands in the picture, on flags or, where there are too many, as marks.
    assert.ok((chart.flags?.length ?? 0) + (chart.marks?.length ?? 0) > 0 && [...(chart.flags ?? []), ...(chart.marks ?? [])].every(({ at }) => at >= 0 && at < chart.dates.length))
    assert.doesNotMatch(allOf([asset]), FLAWS)
  }
})

test("the strategies stand beside the indexes they have to beat, and the account ends where the comparison does", () => {
  const card = returnCard(strategies, nav, "1Y"), [plot, table] = card.blocks
  assert.ok(plot!.kind === "chart" && table!.kind === "table")
  assert.deepEqual(plot.chart.lines.map((line) => line.name), ["상위 3종목", "듀얼 모멘텀", "나스닥 100", "코스피"])
  assert.ok(allOf([assetCard(strategies[0]!, trades.strategies.top3, nav, 1e8)]).includes(`(${table.rows[0]!.figures[1]!.text})`), "a year is the same year in both")
  assert.doesNotMatch(allOf([card, returnCard(strategies, nav, "ALL"), ...(["KR", "US"] as const).flatMap((m) => (["1Y", "ALL"] as const).map((r) => marketCard(rank, m, r)))]), FLAWS)
})

test("a ranking says of when it is, and holds twenty", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ market: "US" as const, ticker: `T${i}`, name: `이름${i}`, value: 3e12 - i * 1e10, price: 100, day: 1, at: Date.parse("2026-12-24T18:00:00Z") / 1000 }))
  const live = wordsOf(rankCard("cap", "US", rows, { period: "1D", now: evening })), silent = wordsOf(rankCard("cap", "US", rows.map((r) => ({ ...r, value: null, price: null, day: null, at: null })), { period: "1D", now: evening, asOf: "2026-12-24" }))
  assert.ok(live.includes("미국 12.24 종가") && live.includes("3.00조 달러") && live.includes("T19") && !live.includes("T20"), live)
  assert.ok(silent.includes("12.24 종가") && silent.includes("T19"), silent)
  assert.doesNotMatch(live + silent, FLAWS)
})

test("a share is found by name, code or index, and an unclear name offers those it may be", () => {
  const { shares } = UniverseSchema.parse(JSON.parse(readFileSync(new URL("../data/universe.json", import.meta.url), "utf8"))), index = indexOf(shares, { model: [], large: ["005930"] }), find = (text: string) => seek(index, text)
  for (const text of ["삼성전자", "005930"]) assert.deepEqual(find(text), { kind: "share", ticker: "005930" })
  assert.deepEqual([find("nvda"), find("엔비디아")], [{ kind: "share", ticker: "NVDA" }, { kind: "share", ticker: "NVDA" }])
  assert.deepEqual(["코스피", "나스닥 100", "나스닥", "s&p500", "환율", "코스피200"].map(find), ["KOSPI", "NASDAQ100", "NASDAQ100", "SP500", "USDKRW", "KODEX200"].map((key) => ({ kind: "index", key })))
  const several = find("삼성")!
  assert.ok(several.kind === "choices" && several.shares[0]!.ticker === "005930" && several.shares.length === 8 && several.more > 0)
  assert.deepEqual([find("ZZZZ"), find("999999"), find("없는회사이름")], [{ kind: "code", code: "ZZZZ" }, { kind: "code", code: "999999" }, null])
  assert.deepEqual([rangeOf("삼성전자 5년"), rangeOf("삼성전자"), rangeOf("NVDA 6개월")], [{ words: "삼성전자", range: "5Y" }, { words: "삼성전자", range: "1Y" }, { words: "NVDA", range: "6M" }])
  assert.deepEqual([rangeOf("삼성전자 5년 차트 보여줘"), rangeOf("현대 로템 어때?"), rangeOf("차트")], [{ words: "삼성전자", range: "5Y" }, { words: "현대 로템", range: "1Y" }, { words: "차트", range: "1Y" }])
})

// 300 sessions up to 2026-12-24 that rise by one a day, or fall.
const days = Array.from({ length: 300 }, (_, i) => Date.parse("2026-12-24") / 86_400_000 - 299 + i)
const past = (price: (i: number) => number): History => { const close = days.map((_, i) => price(i)); return { ticker: "NVDA", name: null, currency: "USD", price: close.at(-1)!, previous: close.at(-2)!, at: Date.parse("2026-12-24T18:00:00Z") / 1000, day: days, open: close, high: close, low: close, close, volume: close } }

test("the analysis of a share shows its price, its rank and what the strategies did with it", () => {
  const page = { share: { market: "US", ticker: "NVDA", name: "엔비디아", symbol: "NVDA", industry: "반도체", reports: 0, rs: 99 }, title: "엔비디아", venue: "미국", reports: [], places: [], fund: null, close: null } as unknown as SharePage
  const none = { since: "2025-12-24", picks: [] }, picks = [{ market: "US" as const, ticker: "NVDA", name: "엔비디아", entry_date: "2026-12-21", price: 90, exit_date: null, last: 100, return_pct: 10, made_pct: 3 }]
  const ask = (own: Parameters<typeof shareCard>[2]["strategies"], over = {}) => { const card = shareCard(page, past((i) => 100 + i), { range: "1Y", capital: 3e7, strategies: own, trades: { ...trades, strategies: { top3: none, dual: none } }, levels, quotes: {}, now: evening, ...over }); return { card, text: wordsOf(card) } }
  const alone = ask([])
  assert.ok(alone.text.startsWith("NVDA\n엔비디아, 반도체, 미국") && alone.text.includes("$399.00") && alone.text.includes("+1.00 (+0.25%)"), alone.text)
  const entered = { ...top3, as_of: "2026-12-24", items: [{ ...share, signal }], trades: [] }, held = ask([entered], { quotes: { NVDA: quote(110, 100) }, trades: { ...trades, strategies: { top3: { ...none, picks }, dual: none } } })
  assert.ok(/상위 3종목[^\n]*26\.12\.21[^\n]*\$90\.00[^\n]*보유 중[^\n]*\$110\.00[^\n]*\+21\.0%/.test(held.text) && /상위 3종목 비중 25%/.test(held.text) && /상위 3종목 수량 \d/.test(held.text), held.text)
  const [chart] = held.card.blocks.flatMap((block) => (block.kind === "chart" ? [block.chart] : [])), points = chart!.dates.length
  assert.deepEqual(chart!.flags!.map(({ at, name }) => [chart!.dates[at], name]), [["2026-12-21", "상위 3종목 편입"]])
  assert.ok(points > 200 && [...chart!.lines.map((line) => line.values), ...Object.values(chart!.candles!).filter(Array.isArray)].every((column) => column.length === points), "one of each a day")
  // What is to be done with it tonight.
  assert.match(ask([{ ...top3, as_of: "2026-12-24", items: [named("MRNA")], trades: [deal({ sell: ["NVDA"], buy: ["MRNA"] })] }]).text, /상위 3종목 매도 12\.28\(월\) 23:30/)
  assert.doesNotMatch(ask([entered], { now: long }).text, /수량/, "the updates have ended")
  assert.doesNotMatch(allOf([alone.card, held.card]), FLAWS)
})

test("the dates under a chart do not crowd", () => {
  for (const count of [120, 366, 1100, 1827]) {
    const dates = Array.from({ length: count }, (_, i) => new Date(Date.parse("2026-12-24") - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10)), marks = timeSteps(dates)
    assert.ok(marks.length > 2 && marks.length <= 8 && marks.every(({ at, text }) => (dates[at]!.slice(5, 7) === "01" ? text === dates[at]!.slice(0, 4) || text === dates[at]!.slice(2, 7).replace("-", ".") : text === dates[at]!.slice(2, 7).replace("-", "."))), JSON.stringify(marks))
  }
})

test("a plan is read in the order people say it, and what is left out is as usual", () => {
  const read = (text: string) => { const p = readPlan(text); return p && [p.start, p.monthly, p.goal, p.years] }
  assert.deepEqual(read("3000만 월 200만 10억 6년"), [3e7, 2e6, 1e9, 6])
  assert.deepEqual(read("1억 5천 매월200만원 목표 20억"), [1.5e8, 2e6, 2e9, USUAL.years])
  assert.deepEqual(read("5년"), [USUAL.start, USUAL.monthly, USUAL.goal, 5])
  assert.deepEqual([read(""), read("부자"), read("99년"), read("0년"), read("1억 1억 1억 1억"), read("3000만 월 2000억 10억")], [Object.values(USUAL), null, null, null, null, null])
  // The words people put around the amounts, two of the three amounts, and a sum of two words beside another amount.
  const cases: [string, (number | undefined)[]][] = [["처음 3000만원, 매월 200만원씩, 목표 10억원, 10년", [3e7, 2e6, 1e9, 10]], ["목표 5억 월 100만 3000만 7년", [3e7, 1e6, 5e8, 7]], ["10억 10", [undefined, undefined, 1e9, 10]], ["월 50만 5억", [undefined, 5e5, 5e8]],
    ["5000만 10억", [5e7, undefined, 1e9]], ["1억 200만", [1.02e8]], ["1억 100만 10억", [1e8, 1e6, 1e9]], ["1억 5천 300만 20억", [1.5e8, 3e6, 2e9]], ["3000만 월 0 10억", [3e7, 0, 1e9]], ["0원 월 200만 5억 안에 8년", [0, 2e6, 5e8, 8]]]
  const usual = Object.values(USUAL)
  for (const [text, of] of cases) assert.deepEqual(read(text), usual.map((v, i) => of[i] ?? v), text)
  const lines = nav.lines.slice(0, 4).map(({ key, name, values }) => ({ key, name, index: { top3: "NASDAQ100", dual: "KOSPI" }[key] ?? key, months: monthsOf(nav.dates, values) }))
  const answer = (query: string) => oddsAnswer(query, lines), words = (query: string) => { const a = answer(query); return "card" in a ? wordsOf(a.card) : a.text }, text = words("3000만 월 200만 10억 6년")
  assert.ok(text.startsWith("6년 안에 ₩1,000,000,000") && text.includes("₩174,000,000") && /상위 3종목: \d/.test(text) && text.includes("시뮬레이션"), text)
  assert.doesNotMatch(text, FLAWS)
  for (const query of ["부자", "20억 월 200만 목표 10억"]) assert.ok(!("card" in answer(query)) && words(query).includes("/odds"), words(query))
  // What a button asks is read back as the plan it was written for.
  for (const plan of [USUAL, { start: 3e7, monthly: 0, goal: 1e9, years: 20 }]) assert.deepEqual(readPlan(planWords(plan)), { ...plan })
})
