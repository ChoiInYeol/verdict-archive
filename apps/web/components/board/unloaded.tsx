import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"

import { josa } from "@/lib/josa"

/** What stands in the place of a part that could not be fetched. */
export const Unloaded = ({ what, onRetry, className }: { what: string; onRetry: () => void; className?: string }) => (
  <div role="alert" className={cn("flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed text-sm text-muted-foreground", className)}>
    {josa(what, "을/를")} 불러오지 못했습니다.<Button variant="outline" size="sm" onClick={onRetry}>다시 시도</Button>
  </div>
)
