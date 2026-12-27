import { Badge } from "@workspace/ui/components/badge"

import type { LineKind } from "@/lib/schemas"

import { KINDS } from "./words"

/** What a line is, beside its name. A plain strategy needs no word. */
export const KindMark = ({ kind }: { kind: LineKind }) => (kind === "factor" ? null : <Badge variant={kind === "followed" ? "default" : "secondary"} className="h-4 px-1.5 align-middle">{KINDS[kind]}</Badge>)
