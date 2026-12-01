import { useEffect, useSyncExternalStore } from 'react'

import { openReportCount } from '@/api/reports'

/**
 * How many reported items wait for a decision, for the console's nav badge.
 * One shared count: the desktop and phone navs read the same number, and the
 * Reports page calls refreshOpenReports() after handling one.
 */
let count: number | null = null
let inFlight: Promise<void> | null = null
const listeners = new Set<() => void>()

export function refreshOpenReports(): Promise<void> {
  inFlight ??= openReportCount()
    .then((n) => {
      count = n
      listeners.forEach((l) => l())
    })
    .catch(() => {})
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

export function useOpenReports(): number | null {
  useEffect(() => {
    if (count === null) void refreshOpenReports()
  }, [])
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => count,
  )
}
