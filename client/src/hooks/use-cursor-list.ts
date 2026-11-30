import type { CursorPage } from '@reelstack/shared'
import { useCallback, useEffect, useRef, useState } from 'react'

import { apiError } from '@/api/http'

export interface CursorList<T> {
  /** Null until the first page arrives. */
  items: T[] | null
  hasMore: boolean
  loadingMore: boolean
  error: string | null
  loadMore: () => void
}

/**
 * A "Load more" list over a cursor endpoint. Changing `key` starts over; a
 * page that arrives after the key changed is dropped.
 */
export function useCursorList<T>(key: string, load: (cursor: string | null, signal: AbortSignal) => Promise<CursorPage<T>>): CursorList<T> {
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const [state, setState] = useState<{ key: string; items: T[] | null; cursor: string | null; loadingMore: boolean; error: string | null }>({
    key,
    items: null,
    cursor: null,
    loadingMore: false,
    error: null,
  })
  const active = useRef<AbortController | null>(null)

  const fetchPage = useCallback(
    (cursor: string | null) => {
      active.current?.abort()
      const controller = new AbortController()
      active.current = controller
      loader
        .current(cursor, controller.signal)
        // A first page starts the list for this key; later pages only extend the same key's list.
        .then((page) =>
          setState((s) =>
            cursor && s.key !== key ? s : { key, items: [...(cursor ? (s.items ?? []) : []), ...page.items], cursor: page.nextCursor, loadingMore: false, error: null },
          ),
        )
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          const message = apiError(error).message
          setState((s) => {
            if (cursor && s.key !== key) return s
            // Keep what's already shown; a failed first page shows an empty list with Retry.
            return s.key === key ? { ...s, items: s.items ?? [], loadingMore: false, error: message } : { key, items: [], cursor: null, loadingMore: false, error: message }
          })
        })
    },
    [key],
  )

  useEffect(() => {
    fetchPage(null)
    return () => active.current?.abort()
  }, [key, fetchPage])

  const current = state.key === key ? state : { items: null, cursor: null, loadingMore: false, error: null }
  // Also the Retry button: after a failed first page there's no cursor yet.
  const loadMore = useCallback(() => {
    if (current.loadingMore || (!current.cursor && !current.error)) return
    setState((s) => ({ ...s, loadingMore: true, error: null }))
    fetchPage(current.cursor)
  }, [current.cursor, current.loadingMore, current.error, fetchPage])

  return { items: current.items, hasMore: current.cursor !== null, loadingMore: current.loadingMore, error: current.error, loadMore }
}
