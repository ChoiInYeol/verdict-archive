import { answer, listOf } from "@/components/board/api"
import { boardData } from "@/lib/data"

/** Every strategy on the board with its figures, and how the two markets stand. The search of the site reads the names from it. */
export const GET = () => answer(listOf(boardData))
