import type { VideoSummaryDTO } from '@reelstack/shared'
import { SearchIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { fetchFeed, fetchSearch } from '@/api/catalog'
import { apiError } from '@/api/http'
import LoadMore from '@/components/media/LoadMore'
import VideoGrid from '@/components/media/VideoGrid'
import { Input } from '@/components/ui/input'
import { CATEGORIES, isCategory } from '@/data'
import { useCursorList } from '@/hooks/use-cursor-list'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { cn } from '@/lib/utils'

/** Search results, page by page (text-score ranking can't use cursors). */
function SearchResults({ q }: { q: string }) {
  const [state, setState] = useState<{ q: string; items: VideoSummaryDTO[]; page: number; hasMore: boolean; busy: boolean; error: string | null } | null>(null)

  useEffect(() => {
    // Mounted with key={q}, so state starts empty for each new query.
    const controller = new AbortController()
    fetchSearch(q, 1, controller.signal).then(
      (r) => setState({ q, items: r.items, page: 1, hasMore: r.hasMore, busy: false, error: null }),
      (e: unknown) => !controller.signal.aborted && setState({ q, items: [], page: 0, hasMore: false, busy: false, error: apiError(e).message }),
    )
    return () => controller.abort()
  }, [q])

  const more = () => {
    if (!state || state.busy) return
    setState({ ...state, busy: true })
    fetchSearch(q, state.page + 1).then(
      (r) => setState((s) => (s && s.q === q ? { ...s, items: [...s.items, ...r.items], page: r.page, hasMore: r.hasMore, busy: false } : s)),
      (e: unknown) => setState((s) => (s ? { ...s, busy: false, error: apiError(e).message } : s)),
    )
  }

  if (state?.items.length === 0 && !state.error) return <p className="py-10 text-center text-muted-foreground">No videos match “{q}”. Try fewer or different words.</p>
  return (
    <>
      <VideoGrid videos={state?.q === q ? state.items : null} />
      {state && <LoadMore list={{ hasMore: state.hasMore, loadingMore: state.busy, error: state.error, loadMore: more }} />}
    </>
  )
}

export default function Explore() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const raw = params.get('category')
  const category = isCategory(raw) ? raw : undefined
  const [draft, setDraft] = useState(q)
  const debounced = useDebouncedValue(draft.trim(), 300)
  const feed = useCursorList(`feed:${category ?? ''}`, (cursor, signal) => fetchFeed({ category, cursor }, signal))

  useEffect(() => {
    if (debounced === q) return
    const next = new URLSearchParams(params)
    if (debounced) next.set('q', debounced)
    else next.delete('q')
    setParams(next, { replace: true })
  }, [debounced, q, params, setParams])

  const setCategory = (c?: string) => {
    const next = new URLSearchParams(params)
    if (c) next.set('category', c)
    else next.delete('category')
    setParams(next)
  }

  const searching = q.length >= 2

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight">Explore</h1>
          <p className="mt-1 text-muted-foreground">{searching ? `Results for “${q}”` : 'Browse by topic, or search titles and descriptions.'}</p>
        </div>
        <div className="relative w-full sm:max-w-sm">
          <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search videos" className="h-11 rounded-full pl-9" aria-label="Search" type="search" />
        </div>
      </div>

      {searching ? (
        <SearchResults key={q} q={q} />
      ) : (
        <>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4" role="tablist" aria-label="Categories">
            {[undefined, ...CATEGORIES].map((c) => {
              const active = c === category
              return (
                <button
                  key={c ?? 'all'}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategory(c)}
                  className={cn('relative shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors', active ? 'text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}
                >
                  {active && <motion.span layoutId="explore-pill" className="absolute inset-0 rounded-full bg-primary" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
                  <span className="relative">{c ?? 'All'}</span>
                </button>
              )
            })}
          </div>
          {feed.items?.length === 0 && !feed.error ? (
            <p className="py-10 text-center text-muted-foreground">{category ? `No ${category} videos yet.` : 'No videos yet.'}</p>
          ) : (
            <VideoGrid videos={feed.items} />
          )}
          <LoadMore list={feed} />
        </>
      )}
    </div>
  )
}
