import { NextResponse } from "next/server"

import { hoursOf, localTime } from "@/lib/prices/session"
import { REPOSITORY, workflowUrl } from "@/lib/repository"
import { answer } from "@/lib/telegram/answer"
import { dispatchScheduled, secretMatches } from "@/lib/telegram/bot"
import { readMessage } from "@/lib/telegram/read"
import { call, send } from "@/lib/telegram/send"

export const maxDuration = 60
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } })

const WORKFLOWS = new Map([["refresh", "refresh-daily.yml"], ["market", "refresh-market.yml"]])
/** To the room of the evening message: what does not start or arrive cannot report on itself. */
const warn = (text: string) => call("sendMessage", { chat_id: process.env.TELEGRAM_CHAT_ID, text }).catch(() => undefined)

/** The work itself runs on GitHub Actions. */
async function start(workflow: string) {
  const failed = () => warn(`예약 작업 ${workflow}을 시작하지 못했습니다. GitHub 토큰 만료 여부를 확인해 주세요.\n${workflowUrl(workflow)}`)
  try {
    const result = await dispatchScheduled(workflow, { githubToken: process.env.TELEGRAM_REFRESH_ENABLED === "true" ? process.env.TELEGRAM_ACTIONS_TOKEN : undefined, repository: REPOSITORY })
    if (result === "unconfigured") await failed()
    return reply({ result }, result === "unconfigured" ? 503 : 200)
  } catch {
    await failed()
    // A non-2xx response shows up as a failed cron invocation in Vercel; no token-bearing error text leaves here.
    return reply({ error: "Dispatch failed" }, 502)
  }
}

const AGAIN = 10 * 60_000 // ms: Vercel may deliver one run twice
let told = -Infinity
/** What there is to order at the open or close of Seoul that comes next, on a day on which it trades: the answer to /orders, unasked. */
async function orders(now: Date) {
  const chat = process.env.TELEGRAM_CHAT_ID
  if (!chat || !process.env.TELEGRAM_BOT_TOKEN) return reply({ error: "Bot unavailable" }, 503)
  if (!hoursOf("KR", localTime("KR", now).day)) return reply({ result: "closed" })
  if (now.getTime() - told < AGAIN) return reply({ result: "told" })
  told = now.getTime()
  try {
    await send(chat, (await answer(readMessage("/orders kr", false)!, now))!)
    return reply({ result: "sent" })
  } catch (error) {
    console.error("telegram orders:", error)
    await warn("주문 알림을 보내지 못했습니다. /orders kr")
    return reply({ error: "Not sent" }, 502)
  }
}

// Vercel's schedules (vercel.json) call this with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request, { params }: { params: Promise<{ job: string }> }) {
  const secret = process.env.CRON_SECRET ?? ""
  if (!secret) return reply({ error: "Cron unavailable" }, 503)
  if (!secretMatches(`Bearer ${secret}`, request.headers.get("authorization"))) return reply({ error: "Unauthorized" }, 401)
  const { job } = await params, workflow = WORKFLOWS.get(job)
  return workflow ? start(workflow) : job === "orders" ? orders(new Date()) : reply({ error: "Unknown job" }, 404)
}
