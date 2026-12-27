"use client"

import { useEffect, useState } from "react"

/** What a part of a page fetches once it is there, or once `when` says that it is needed. A failure can be tried again. `load` must be the same function on every render. */
export function useLoaded<T>(load: () => Promise<T>, when = true) {
  const [value, setValue] = useState<T | null>(null), [failed, setFailed] = useState(false), [tries, setTries] = useState(1)
  useEffect(() => {
    if (!when) return
    let current = true
    load().then((loaded) => { if (current) setValue(loaded) }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [load, when, tries])
  return { value, failed, retry: () => { setFailed(false); setTries((n) => n + 1) } }
}
