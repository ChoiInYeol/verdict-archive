import { z } from "zod"

/** What the search reads of GET /api/strategies; the rest of that answer is for others. Loaded with the search, never with a page. */
export const NamesSchema = z.object({
  families: z.array(z.object({ key: z.string(), name: z.string() })),
  strategies: z.array(z.object({
    key: z.string(), name: z.string(), title: z.string(), path: z.string().startsWith("/strategy/"), family: z.string(),
    fund: z.object({ name: z.string() }).nullable(), returns: z.object({ y1: z.number().nullable() }),
  })).min(1),
})
export type Names = z.infer<typeof NamesSchema>
