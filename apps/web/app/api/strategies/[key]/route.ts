import { answer, oneOf } from "@/components/board/api"
import { boardData, linesData } from "@/lib/data"

export const generateStaticParams = () => boardData.strategies.map(({ key }) => ({ key }))

/** One strategy whole, with its daily values beside its index and its ETF. The chart on its page is drawn from it. */
export async function GET(_: Request, { params }: RouteContext<"/api/strategies/[key]">) {
  const found = oneOf(boardData, linesData, (await params).key)
  return found ? answer(found) : answer({ error: "unknown" }, 404)
}
