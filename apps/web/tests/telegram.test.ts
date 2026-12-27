import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import type { History } from "../lib/prices/contract.ts"
import { pct } from "../lib/format.ts"
import { monthsOf, USUAL } from "../lib/odds.ts"
import { IdeasSchema, NavSchema, UniverseSchema, type Earned, type IdeaItem } from "../lib/schemas.ts"
import { indexOf } from "../lib/search.ts"
import type { SharePage } from "../lib/share-page.ts"
import { amountText, order, parseAmount } from "../lib/sizing.ts"
import { KEYS, STRATEGIES } from "../lib/strategies.ts"
import { bookCards, soldCard, yearCard } from "../lib/telegram/book.ts"
import { help, dispatchScheduled, messageOf, requestRefresh, roleFor, secretMatches, splitTelegram, type TelegramUpdate } from "../lib/telegram/bot.ts"
import { captionOf, LONG, wordsOf, type Card } from "../lib/telegram/card.ts"
import { oddsAnswer, readPlan } from "../lib/telegram/odds.ts"
import { endedText, keyboard, readMessage, sheetCards, todayCard } from "../lib/telegram/orders.ts"
import { timeSteps } from "../lib/telegram/scale.ts"
import { rangeOf, seek, shareCard, trendText } from "../lib/telegram/share.ts"
import { UNRANKED } from "../lib/todo.ts"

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
  assert.ok(["/today", "/portfolio", "/stock", "/buy", "/top3", "/dual", "/odds"].every((command) => help("member", false).includes(command)))
  assert.ok(help("member", true).includes("명령 없이") && !help("member", false).includes("명령 없이"), "in a room only commands are read")
})

test("a pressed button asks for the one who pressed it, and only for a share", () => {
  const press = (data: string, user = 123, chat = 123, type = "private"): TelegramUpdate => ({ update_id: 457, callback_query: { id: "9", from: { id: user, is_bot: false }, data, message: { message_id: 8, date: 1, chat: { id: chat, type }, from: { id: 5, is_bot: true } } } })
  assert.equal(messageOf(press("/stock NVDA 5년"))?.text, "/stock NVDA 5년")
  assert.deepEqual([role(press("/stock NVDA")), role(press("/stock NVDA", 999, -1001, "supergroup")), role(press("/stock NVDA", 999, 999))], ["admin", "member", null])
  assert.deepEqual([messageOf(press("/refresh")), messageOf(press("/chatid")), messageOf(press("3000만"))], [undefined, undefined, undefined])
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
const nav = NavSchema.parse(JSON.parse(readFileSync(new URL("../data/nav.json", import.meta.url), "utf8")))
const now = new Date(Date.parse(`${ideas.as_of}T10:00:00Z`)), long = new Date(now.getTime() + 60 * 86_400_000) // the evening of the data, and long after the updates have ended
const FLAWS = /[—·]|NaN|undefined|null|false|Infinity/
/** All that a reader sees of some cards: what they say in text, and what stands under their pictures. */
const allOf = (cards: Card[]) => cards.map((card) => `${wordsOf(card)}\n${captionOf(card).text}`).join("\n")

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
  for (const old of ["포폴", "포트폴리오", "내 보유", "모델 비중 3,000만원", "모델 보유", "현황", "/holdings", "/status", "/trades"]) assert.equal(read(old)?.[0], "/portfolio", old)
  for (const old of ["매매 대기", "/signals"]) assert.equal(read(old)?.[0], "/today", old)
  assert.deepEqual(read("/dual text"), ["/dual", null, "", true])
  assert.deepEqual(read("/odds 3000만 월 200만 10억 6년"), ["/odds", null, "3000만 월 200만 10억 6년", false])
  assert.deepEqual(read("SK 하이닉스 1억 5천"), ["/stock", 1.5e8, "SK 하이닉스", false])
  assert.deepEqual([read("/stock 005930"), read("005930"), read("삼성전자 텍스트")], [["/stock", null, "005930", false], ["/stock", null, "005930", false], ["/stock", null, "삼성전자", true]])
  assert.deepEqual(read("/top3 많이"), ["/top3", null, "많이", false]) // no amount: the words are left, and the bot says so
  assert.equal(read("점심 뭐 먹지", false), null)
  assert.deepEqual([read("S&P 500"), read("/stock KODEX 200 3000만"), read("/stock 나스닥 100 5년")], [["/stock", null, "S&P 500", false], ["/stock", 3e7, "KODEX 200", false], ["/stock", null, "나스닥 100 5년", false]])
  assert.deepEqual([read("/stock 005930 5년 3,000만원"), read("종목 분석"), read("종목 분석 삼성전자")], [["/stock", 3e7, "005930 5년", false], ["/stock", null, "", false], ["/stock", null, "삼성전자", false]])
  assert.deepEqual(keyboard(3e7).keyboard.flat().map((button) => read(button.text)), [["/today", null, "", false], ["/portfolio", null, "", false], ["/top3", 3e7, "", false], ["/dual", 3e7, "", false], ["/stock", null, "", false], ["/odds", null, "", false]])
})

test("share counts fit the money, and every line of a sheet can be read", () => {
  const kr = order({ market: "KR", price: 10_000 }, 10, 10_000_000, 1400)
  assert.deepEqual([kr.shares, kr.cost_krw], [99, 992_970])
  assert.equal(order({ market: "US", price: 5000 }, 5, 10_000_000, 1400).shares, 0)
  for (const s of strategies) for (const capital of [1e6, 3e7, 1e9]) {
    const cards = sheetCards(capital, true, s, ideas.usdkrw, now), text = allOf(cards)
    assert.equal(cards.flatMap((card) => card.blocks).reduce((sum, block) => sum + (block.kind === "list" && block.head?.[1] === "수량" ? block.items.length : 0), 0), s.items.length)
    assert.ok(Number(/매수 금액 ([\d,]+)원/.exec(text)![1]!.replaceAll(",", "")) <= capital)
    assert.doesNotMatch(text, FLAWS)
  }
})

test("what stands under a picture folds its notes away, and none is cut in two", () => {
  const { text, folded } = captionOf({ caption: ["모더나 😀", "매매 없음"], notes: ["첫째 줄입니다.", "", "둘째 줄입니다."] })
  assert.equal(text, "모더나 😀\n매매 없음\n첫째 줄입니다.\n\n둘째 줄입니다.")
  // Telegram counts as JavaScript does: the face is two.
  assert.deepEqual(folded.map(({ type, offset, length }) => [type, text.slice(offset, offset + length)]), [["expandable_blockquote", "첫째 줄입니다.\n\n둘째 줄입니다."]])
  assert.deepEqual(captionOf({ caption: ["코스피"], notes: [] }), { text: "코스피", folded: [] })
  const long = captionOf({ caption: ["제목"], notes: Array.from({ length: 40 }, (_, i) => `${i} ${"가".repeat(50)}`) })
  assert.ok(long.text.length > 900 && long.text.length <= 1000 && /\n\d+ 가{50}$/.test(long.text), `${long.text.length}`)
})

const share: IdeaItem = { market: "US", ticker: "NVDA", name: "엔비디아", price: 100, quote_date: "2026-12-24", reason: "S&P 500, 나스닥 100", weight_pct: 25, rs: 99, rank: 1, gain_pct: 90, traded_krw: null, signal: null }
const named = (name: string, over: Partial<IdeaItem> = {}): IdeaItem => ({ ...share, ticker: name, name, ...over })
/** Asked for on a Friday and bought on the Monday, as was the index's ETF. */
const signal = { day: "2026-12-18", entry_date: "2026-12-21", price: 90, return_pct: 10, index: "NASDAQ100", index_pct: 1 } satisfies IdeaItem["signal"]
const earned: Earned = { day: "2026-08-21", entry_date: "2026-08-24", return_pct: 9.57, indexes: [{ key: "NASDAQ100", return_pct: -7.57 }, { key: "SP500", return_pct: -6.47 }] }
const evening = new Date("2026-12-28T19:10:00+09:00")

test("the sheet of dual momentum tells what to trade, what each index means and which shares come next in each country", () => {
  const [kr, us] = dual.trend!.markets
  const text = allOf(sheetCards(3e7, true, {
    ...dual, as_of: "2026-12-28", next: "2026-12-30", items: [share], waiting: [named("모더나"), named("삼성전자", { market: "KR" })], news: "자금의 4분의 1을 리밸런싱했습니다.", signal: null,
    trades: [{ market: "US", day: "2026-12-28", lines: ["새로 살 종목: 엔비디아"], sell: [], buy: ["NVDA"] }, { market: "KR", day: "2026-12-29", lines: ["팔 종목: 한화"], sell: ["000880"], buy: [] }],
    trend: { ...dual.trend!, markets: [{ ...kr!, up: false, gap: -12.9, as_of: "2026-12-28" }, { ...us!, up: true, gap: 2.4, as_of: "2026-12-24" }] },
  }, 1400, evening))
  assert.ok(text.startsWith([
    "듀얼 모멘텀, 투자금 3,000만원", "", "미국 오늘 23:30 매매", "새로 살 종목: 엔비디아", "국내 내일 09:00 매매", "팔 종목: 한화", "",
    "미국 종목 25%", "엔비디아: 53주, 7,442,260원, 25%, $100.00", "매수 금액 7,442,260원", "남는 금액 22,557,740원", "",
  ].join("\n")), text)
  assert.ok(text.includes([
    "2026.12.28 종가로 셌고 손절가는 없습니다.", "코스피가 100일선보다 12.9% 낮아 국내 종목은 사지 않습니다.", "S&P 500이 100일선보다 2.4% 높아 미국 종목을 보유합니다.", "자금의 4분의 1을 리밸런싱했습니다.",
    "코스피가 100일선보다 높아지면 살 국내 종목: 삼성전자", "다음에 살 미국 종목: 모더나",
  ].join("\n")), text)
})

test("the sheet of the three strongest goes by rank and names what has slipped", () => {
  const quiet = { ...top3, as_of: "2026-12-24", next: "2026-12-31", trades: [], news: null, items: [share, named("옥타", { rank: 8 })], waiting: [named("모더나", { rank: 2 })] }, text = allOf(sheetCards(3e7, true, quiet, 1400, evening))
  assert.ok(text.includes("\n\n매매 없음\n\n보유 종목\n엔비디아: ") && text.includes("수량은 지금 시작할 때 살 수량입니다."), text)
  assert.ok(text.includes("\n지금 6위 밖에 있는 종목: 옥타(8위). 리밸런싱일에도 그러면 팝니다.\n다음 순위: 2위 모더나"), text)
  // The evening the ranks could not be counted, and the one on which the next decision should have come.
  const blind = allOf(sheetCards(3e7, true, { ...quiet, items: [named("옥타", { rank: null })], waiting: [] }, 1400, evening))
  assert.ok(blind.includes(UNRANKED) && !/팝니다|다음 순위/.test(blind), blind)
  const overdue = allOf(sheetCards(3e7, true, quiet, 1400, new Date("2027-01-01T22:00:00+09:00")))
  assert.ok(overdue.includes("\n\n갱신 지연\n12.31(목) 리밸런싱 결과가 아직 올라오지 않았습니다. 사고팔 종목이 있을 수 있습니다.") && !overdue.includes("매매 없음"), overdue)
})

test("a long list stands in two columns, and what comes after it in a picture of its own", () => {
  const many = Array.from({ length: LONG + 1 }, (_, i) => named(`종목${i}`, { weight_pct: 5 })), [first, second, ...rest] = sheetCards(3e7, true, { ...dual, items: many, signal: earned }, 1400, evening)
  assert.deepEqual([rest.length, first!.blocks.at(-1)!.kind, second!.blocks.map((block) => block.kind), second!.caption], [0, "list", ["pairs", "table"], ["듀얼 모멘텀, 투자금 3,000만원 (이어서)"]])
  const { dense, items } = first!.blocks.at(-1) as Extract<Card["blocks"][number], { kind: "list" }>
  assert.ok(dense && items.length === LONG + 1)
})

test("a sheet sets the money in the strategy beside the same money kept as cash or in the index's ETFs", () => {
  const quiet = { ...top3, as_of: "2026-12-24", next: "2026-12-31", trades: [], items: [share], signal: earned }, text = (s: Parameters<typeof sheetCards>[2]) => allOf(sheetCards(3e7, true, s, 1400, evening))
  assert.ok(text(quiet).includes([
    "기회비용 (08.24 편입 이후, 백테스트 포함)", "전략: 평가금액 3,287만원", "현금 보유 시: 평가금액 3,000만원, 전략 대비 -287만원",
    "나스닥 100 ETF 보유 시: 평가금액 2,773만원, 전략 대비 -514만원", "S&P 500 ETF 보유 시: 평가금액 2,806만원, 전략 대비 -481만원",
  ].join("\n")), text(quiet))
  assert.doesNotMatch(text({ ...quiet, signal: null }), /편입 이후|기회비용/, "nothing has been bought yet")
})

test("today's card names both strategies and what each asks for", () => {
  const buys = { market: "US" as const, day: "2026-12-28", lines: ["새로 살 종목: 모더나"], sell: [], buy: ["MRNA"] }
  const both = [{ ...top3, as_of: "2026-12-24", next: "2026-12-31", trades: [buys], signal: earned }, { ...dual, as_of: "2026-12-28", next: "2026-12-30", trades: [], signal: null }]
  const card = todayCard(both, evening), text = wordsOf(card)
  assert.deepEqual(card.caption, [`${STRATEGIES.top3.name}: 오늘 23:30 매매`, `${STRATEGIES.dual.name}: 매매 없음`])
  assert.ok(text.includes(`오늘 할 일, 12.28(월)\n\n[${STRATEGIES.top3.name}]\n오늘 23:30 매매\n새로 살 종목: 모더나\n누적 수익률 +9.6% (08.24 편입 이후, 백테스트 포함)\n나스닥 100 ETF -7.6%\n다음 리밸런싱일 12.31(목) (결과는 01.01(금) 저녁)\n`), text)
  assert.ok(new RegExp(`\\[${STRATEGIES.dual.name}\\]\\n매매 없음\\n보유: [^\\n]+\\n다음 리밸런싱일 12\\.30\\(수\\)\\n`).test(text), text)
  // Each strategy's notes stand under its name.
  assert.ok(card.notes.indexOf(`[${STRATEGIES.dual.name}]`) >= 0 && card.notes.filter((note) => note.startsWith("코스피가")).length === 1, card.notes.join("\n"))
  assert.doesNotMatch(allOf([card]), FLAWS)
  // The open is behind us, and the session still runs.
  assert.equal(todayCard(both, new Date("2026-12-29T01:00:00+09:00")).caption[0], `${STRATEGIES.top3.name}: 06:00까지 매매`)
  assert.match(wordsOf(todayCard(strategies, long)), /갱신 끝남[^]*갱신이 끝났습니다[^]*마지막 보유: [^]*갱신 끝남[^]*갱신이 끝났습니다/)
})

test("a list that is late says so, and one whose updates have ended gives no share counts", () => {
  const s = { ...dual, as_of: "2026-12-24", next: "2026-12-30", trades: [] }, on = (text: string, given = true) => allOf(sheetCards(3e7, given, s, 1400, new Date(`${text}:00+09:00`)))
  assert.ok(on("2026-12-28T22:00").includes("갱신이 늦어지고 있습니다.") && on("2026-12-30T22:00").includes("사고팔 종목이 있을 수 있습니다."))
  assert.ok(!on("2026-12-28T19:00").includes("지금 보이는 것은"))
  assert.ok(on("2026-12-28T19:00", false).includes("/dual 3000만처럼") && !on("2026-12-28T19:00").includes("/dual 3000만"), "another amount is offered when none was named")
  for (const s of strategies) {
    assert.match(endedText(s), /갱신이 끝났습니다/)
    assert.doesNotMatch(endedText(s), /\d주/)
  }
})

const quote = (price: number, previous: number) => ({ price, previous, at: Date.parse("2026-12-28T21:00:00Z") / 1000, day: [] })

const levels = { usdkrw: 1400, indices: { ...ideas.indices, NASDAQ100: [{ day: "2026-12-23", close: 990 }, { day: "2026-12-24", close: 1000 }] as typeof ideas.indices.NASDAQ100 } }

test("the portfolio carries what each share has made since it came in on to the price now, and says so when there is none", () => {
  const sold = { market: "US" as const, ticker: "INTC", name: "인텔", status: "sold" as const, ...signal, day: "2026-12-04", entry_date: "2026-12-07", exit_date: "2026-12-21", last: 86.5, return_pct: -4.2 }
  const before = { ...sold, ticker: "AMD", name: "에이엠디", exit_date: "2026-12-14" }, leaving = { ...sold, ticker: "CRL", name: "찰스 리버", status: "held" as const, exit_date: null }
  const s = { ...top3, as_of: "2026-12-24", next: "2026-12-31", trades: [], track: null, items: [{ ...share, weight_pct: 50, signal }, named("팔로 알토", { weight_pct: 50, rank: 2, signal: { ...signal, day: "2026-12-24", entry_date: null, price: null, return_pct: null, index_pct: null } })], signal: earned, leaving: [leaving], sold: { day: "2026-12-04", scored: 2, won: 1, avg_return_pct: 34.47, avg_index_pct: 1, picks: [sold, before] } }
  const at = new Date("2026-12-29T08:00:00+09:00"), [card] = bookCards(s, { NVDA: quote(110, 100), NASDAQ100: quote(1020, 1000), USDKRW: quote(1400, 1400) }, levels, at), text = wordsOf(card!)
  assert.deepEqual(card!.caption, [`${top3.name} 현재 포트폴리오`], "the figures stand in the picture")
  assert.ok(text.startsWith([
    `${top3.name}, 12.28 종가`, "", "누적 수익률 (08.24 편입 이후, 백테스트 포함) +9.6%", "나스닥 100 ETF -7.6%", "S&P 500 ETF -6.5%", "하루 수익률 +5.00%", "",
    "보유 종목", "엔비디아: +21.0%, $90.00 → $110.00, 12.21 편입, 50%", "팔로 알토: 편입 예정, $100.00, 50%", "",
    "편출 예정", "찰스 리버: -4.2%, $90.00 → $86.50, 12.07 편입", "",
  ].join("\n")), text)
  // Before a trade the picture shows what it leads to, and the words under it say what is to be done.
  const [trading] = bookCards({ ...s, trades: [{ market: "US", day: "2026-12-29", lines: ["새로 살 종목: 팔로 알토"], sell: [], buy: ["PANW"] }] }, {}, levels, at)
  assert.deepEqual(trading!.caption, [`${top3.name} 현재 포트폴리오`, "오늘 23:30 매매", "새로 살 종목: 팔로 알토"])
  assert.ok(wordsOf(trading!).includes("\n오늘 23:30 매매 후 보유\n") && !wordsOf(trading!).includes("하루 수익률"), wordsOf(trading!))
  // What has been sold is a picture of its own, for both strategies.
  assert.ok(!text.includes("인텔"), text)
  const six = wordsOf(bookCards({ ...s, leaving: Array(6).fill(leaving) }, {}, levels, at)[0]!)
  assert.ok(six.includes("\n편출 예정 6종목 중 5종목\n"), six)
  const gone = soldCard([s, { ...dual, sold: { ...s.sold, scored: 0, picks: [] } }])!
  assert.deepEqual(gone.caption, ["최근 1년 편출 종목", `${top3.name}: 승률 50%(2종목 중 1종목), 평균 실현 수익률 +34.5%, 벤치마크 평균 +1.0%`])
  assert.ok(wordsOf(gone).startsWith([
    "최근 1년 편출 종목, 백테스트 포함", "", `[${top3.name}]`, "평균 실현 수익률 +34.5%", "벤치마크 평균 +1.0%", "승률 50% (2종목 중 1종목)", "",
    "인텔: 편입~편출 12.07~12.21, 실현 수익률 -4.2%", "에이엠디: 편입~편출 12.07~12.14, 실현 수익률 -4.2%", "",
  ].join("\n")) && /백테스트입니다\.$/.test(wordsOf(gone)), wordsOf(gone))
  assert.equal(soldCard([{ ...s, sold: { ...s.sold, scored: 0, picks: [] } }]), null)
  assert.doesNotMatch(allOf([soldCard(strategies)!]), FLAWS)
  const [silent] = bookCards(s, {}, levels, at)
  assert.ok(wordsOf(silent!).startsWith(`${top3.name}, 12.24 종가`) && silent!.notes[0] === "지금 시세를 받지 못해 2026.12.24 종가로 적었습니다." && wordsOf(silent!).includes("엔비디아: +10.0%, $90.00 → $100.00, 12.21 편입, 50%") && !wordsOf(silent!).includes("하루 수익률"), wordsOf(silent!))
  // Many holdings stand in two columns by names and figures, and what comes after them in a picture of its own: one with everything would be too high to read.
  const many = bookCards({ ...s, items: Array.from({ length: LONG + 1 }, (_, i) => named(`종목${i}`)) }, {}, levels, at)
  assert.deepEqual(many.map((c) => c.blocks.flatMap((b) => (b.kind === "list" ? [b.items.length] : []))), [[LONG + 1], [1]])
  for (const s of strategies) {
    assert.doesNotMatch(allOf(bookCards(s, {}, ideas, now)), FLAWS)
    assert.match(allOf(bookCards(s, {}, ideas, long)), /갱신 끝남[^]*갱신이 끝났습니다[^]*마지막 포트폴리오/)
  }
})

test("the year of both strategies stands beside the indexes they have to beat, which are grey", () => {
  const card = yearCard(strategies, nav), [plot, table] = card.blocks
  assert.ok(plot!.kind === "chart" && table!.kind === "table")
  assert.deepEqual(plot.chart.lines.map((line) => [line.name, line.quiet]), [["상위 3종목", false], ["듀얼 모멘텀", false], ["나스닥 100", true], ["코스피", true]])
  const year = plot.chart.lines.map((line) => line.values.at(-1)!)
  assert.deepEqual(table.rows.map((row) => row.figures[2]!.text), year.map((value) => pct(value)), "the line and the figure end at the same return")
  assert.ok(plot.chart.lines.every((line) => line.values[0] === 0) && table.rows.every((row) => row.figures.length === table.heads.length && /^-|^0/.test(row.figures[3]!.text)))
  assert.doesNotMatch(allOf([card]), FLAWS)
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

test("the analysis of a share says how its price runs and what either strategy does with it", () => {
  const page = { share: { market: "US", ticker: "NVDA", name: "엔비디아", symbol: "NVDA", industry: "반도체", reports: 0, rs: 99 }, title: "엔비디아", venue: "미국", reports: [], places: [], fund: null, close: null } as unknown as SharePage
  const ask = (strategies: Parameters<typeof shareCard>[2]["strategies"], over = {}) => { const card = shareCard(page, past((i) => 100 + i), { range: "1Y", capital: 3e7, strategies, levels, quotes: {}, now: evening, ...over }); return { card, text: wordsOf(card) } }
  const none = ask([]), both = ask([{ ...top3, items: [share], trades: [] }, { ...dual, waiting: [share], trades: [] }])
  assert.deepEqual([none.card.caption, none.card.notes[0]], [["엔비디아 $399.00, +1.00 (+0.25%)"], "주가가 50일선과 200일선보다 높아 오르는 흐름입니다."])
  assert.ok(none.text.startsWith("엔비디아\nNVDA, 반도체 업종, 미국\n\n$399.00\n+1.00 (+0.25%)\n"), none.text)
  assert.ok(none.text.includes("두 전략이 보유하거나 사려는 종목이 아닙니다.") && none.text.includes("가격 조건(50일선보다 높고 52주 최고가의 85% 이상)에는 맞습니다."), none.text)
  // Who holds it stands in the picture. Who may buy it is said under it.
  assert.ok(/\n보유 중인 전략\n미국 상승률 상위 3종목: 25%, 3,000만원이면 [\d,]+주\n/.test(both.text) && both.text.includes("미국 상승률 상위 3종목에서 지금 1위입니다."), both.text)
  assert.match(both.text, /\n듀얼 모멘텀 전략의 매수 대기 종목입니다\. .*순서대로 삽니다\./)
  assert.doesNotMatch(allOf([both.card]), FLAWS)
  assert.doesNotMatch(ask([{ ...top3, items: [share], trades: [] }, { ...dual, waiting: [share], trades: [] }], { now: long }).text, /매수 대기|이면 [\d,]+주/)
  // The day it came into the portfolio stands in the picture and, in the strategy's colour, over the candle of that day.
  const entered = { ...top3, as_of: "2026-12-24", items: [{ ...share, signal }], trades: [], record: { ...top3.record, since: "2026-12-24" } }, bought = ask([entered], { quotes: { NVDA: quote(110, 100) } }), [marked] = bought.card.blocks.flatMap((block) => (block.kind === "chart" ? [block.chart] : []))
  assert.match(bought.text, /\n보유 중인 전략\n미국 상승률 상위 3종목: \+21\.0%, \$90\.00 → \$110\.00, 12\.21 편입, 3,000만원이면 [\d,]+주, 비중 25%\n/)
  assert.ok(bought.text.includes("\n미국 상승률 상위 3종목에서 지금 1위입니다. 편입 후 나스닥 100 ETF는 +1.0%입니다.\n2026.12.24 공개 전의 편입과 편출은 같은 규칙을 과거 시세에 적용한 백테스트입니다."), bought.text)
  assert.deepEqual(marked!.entries!.map(({ at, name }) => [marked!.dates[at], name]), [["2026-12-21", "편입 12.21"]])
  assert.doesNotMatch(ask([entered], { now: long }).text, /편입/, "the updates have ended: nobody knows whether it is still held")
  // A share that is sold tonight stays on the list of the strongest: it is no share to buy.
  const sells = ask([{ ...top3, items: [named("모더나")], waiting: [{ ...share, rank: 7 }], trades: [{ market: "US" as const, day: "2026-12-28", lines: ["팔 종목: 엔비디아"], sell: ["NVDA"], buy: ["모더나"] }] }])
  assert.match(sells.text, /\n오늘 23:30 매도\n미국 상승률 상위 3종목: 매도 예정\n[^]*지금 7위입니다\.$/)
  const [chart] = none.card.blocks.flatMap((block) => (block.kind === "chart" ? [block.chart] : [])), points = chart!.dates.length
  assert.ok(points > 200 && [...chart!.lines.map((line) => line.values), ...Object.values(chart!.candles!).filter(Array.isArray)].every((column) => column.length === points), "one of each a day")
  const trends = [[5, 5, "주가가 50일선과 200일선보다 높아"], [-5, -5, "주가가 50일선과 200일선보다 낮아"], [5, -5, "내리던 주가가 최근 반등해"], [-5, 5, "오르던 주가가 최근 쉬어"], [5, null, "주가가 50일선보다 높습니다"], [null, null, "상장한 지 얼마 되지 않아"]] as const
  for (const [fifty, twoHundred, start] of trends) assert.ok(trendText({ fifty, twoHundred }).startsWith(start), trendText({ fifty, twoHundred }))
})

test("the dates under a chart do not crowd", () => {
  for (const count of [120, 366, 1100, 1827]) {
    const dates = Array.from({ length: count }, (_, i) => new Date(Date.parse("2026-12-24") - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10)), marks = timeSteps(dates)
    assert.ok(marks.length > 2 && marks.length <= 8 && marks.every(({ at, text }) => (dates[at]!.slice(5, 7) === "01" ? text === dates[at]!.slice(0, 4) : text === `${Number(dates[at]!.slice(5, 7))}월`)), JSON.stringify(marks))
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
  const words = (query: string) => { const a = oddsAnswer(query, lines); return "card" in a ? wordsOf(a.card) : a.text }, text = words("3000만 월 200만 10억 6년")
  assert.match(text, /^6년 안에 10억원에 닿을 확률\n처음 3,000만원, 매월 200만원, 넣는 돈은 모두 1억 7,400만원\n\n미국 상승률 상위 3종목: \d/)
  assert.match(words("20억 월 200만 목표 10억"), /처음에 넣는 돈이 이미 목표 금액만큼 됩니다/)
  assert.doesNotMatch(text, FLAWS)
  assert.match(words("부자"), /읽지 못했습니다/)
})
