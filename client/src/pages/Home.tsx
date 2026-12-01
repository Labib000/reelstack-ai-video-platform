import type { VideoSummaryDTO } from '@reelstack/shared'
import { UploadIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { fetchFeed, fetchForYou, fetchPopular } from '@/api/catalog'
import { fetchHistory, fetchSubscriptionFeed } from '@/api/library'
import EmptyState from '@/components/EmptyState'
import Shelf, { ShelfItem } from '@/components/media/Shelf'
import Stage from '@/components/media/Stage'
import VideoCard from '@/components/media/VideoCard'
import { Button } from '@/components/ui/button'
import { CATEGORIES, type Shelf as ShelfData, isCategory, listCategoryShelves } from '@/data'
import { useLibrary } from '@/hooks/use-library'
import { useRequest } from '@/hooks/use-request'
import { cn } from '@/lib/utils'

/** Big outlined rank number beside a card, for the Top 10 shelf. */
function Ranked({ rank, video }: { rank: number; video: VideoSummaryDTO }) {
  return (
    <li className="flex w-[86vw] shrink-0 snap-start items-start gap-1 sm:w-[400px]">
      <span
        aria-hidden
        className="-mt-2 w-16 shrink-0 text-center font-display text-[100px] leading-none font-black text-transparent select-none sm:w-20 sm:text-[128px]"
        style={{ WebkitTextStroke: '2px color-mix(in oklab, var(--foreground) 30%, transparent)' }}
      >
        {rank}
      </span>
      <span className="sr-only">Number {rank}:</span>
      <VideoCard video={video} tilt={false} className="min-w-0 flex-1" />
    </li>
  )
}

function CardShelf({ title, href, subtitle, videos, progress }: { title: string; href?: string; subtitle?: string; videos: VideoSummaryDTO[]; progress?: Map<string, number> }) {
  return (
    <Shelf title={title} href={href} subtitle={subtitle}>
      {videos.map((v) => (
        <ShelfItem key={v.id}>
          <VideoCard video={v} progress={progress?.get(v.id)} />
        </ShelfItem>
      ))}
    </Shelf>
  )
}

interface HomeData {
  popular: VideoSummaryDTO[]
  fresh: VideoSummaryDTO[]
  categories: ShelfData[]
}

export default function Home() {
  const lib = useLibrary()
  const [params, setParams] = useSearchParams()
  const raw = params.get('category')
  const category = isCategory(raw) ? raw : undefined
  const [loaded, setLoaded] = useState<(HomeData & { category?: string }) | null>(null)
  const data = loaded && loaded.category === category ? loaded : null
  const [forYou, setForYou] = useState<VideoSummaryDTO[]>([])
  const none = () => Promise.resolve({ items: [], nextCursor: null })
  const history = useRequest(`home-history:${lib.uid}:${lib.state.historyVersion}`, (signal) => (lib.signedIn ? fetchHistory({ limit: 10 }, signal) : none()))
  const continueVideos = history.data?.items.map((h) => h.video)
  const progressOf = useMemo(() => new Map(history.data?.items.map((h) => [h.video.id, h.video.durationSec ? h.progressSec / h.video.durationSec : 0])), [history.data])
  // Reloads when the user follows or unfollows someone.
  const subs = useRequest(`home-subs:${lib.uid}:${lib.state.subscriptions.length}`, (signal) =>
    lib.signedIn && lib.state.subscriptions.length ? fetchSubscriptionFeed({ limit: 10 }, signal) : none(),
  )
  const subsFeed = subs.data?.items ?? []

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      fetchPopular(category, controller.signal),
      fetchFeed({ category, limit: 12 }, controller.signal),
      category ? Promise.resolve([]) : listCategoryShelves(),
    ])
      .then(([popular, fresh, categories]) => setLoaded({ category, popular, fresh: fresh.items, categories }))
      .catch(() => !controller.signal.aborted && setLoaded({ category, popular: [], fresh: [], categories: [] }))
    return () => controller.abort()
  }, [category])

  useEffect(() => {
    if (!lib.signedIn) return
    const controller = new AbortController()
    fetchForYou(controller.signal).then(setForYou, () => {})
    return () => controller.abort()
  }, [lib.signedIn])

  const empty = data && data.popular.length === 0 && data.fresh.length === 0

  return (
    <div className="space-y-12">
      {!empty && <Stage videos={data ? data.popular.slice(0, 3) : null} />}

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:-mx-5 sm:px-5" role="tablist" aria-label="Filter by topic">
        {[undefined, ...CATEGORIES].map((c) => {
          const active = c === category
          return (
            <button
              key={c ?? 'all'}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setParams(c ? { category: c } : {}, { replace: true })}
              className={cn('relative shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors', active ? 'text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}
            >
              {active && <motion.span layoutId="home-pill" className="absolute inset-0 rounded-full bg-primary" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
              <span className="relative">{c ?? 'All'}</span>
            </button>
          )
        })}
      </div>

      {empty && (
        <EmptyState icon={UploadIcon} title={category ? `No ${category} videos yet` : 'No videos yet'}>
          <p>Be the first to upload one.</p>
          <Button asChild className="mt-4 rounded-full">
            <Link to="/upload">Upload a video</Link>
          </Button>
        </EmptyState>
      )}

      {lib.signedIn && !category && continueVideos && continueVideos.length > 0 && (
        <CardShelf title="Continue watching" href="/history" videos={continueVideos} progress={progressOf} />
      )}

      {data === null ? (
        <Shelf title="Loading…" loading />
      ) : (
        <>
          {data.popular.length > 0 && (
            <Shelf title="Top 10" subtitle={category ? `Most watched in ${category}` : 'Most watched across ReelStack'}>
              {data.popular.map((v, i) => (
                <Ranked key={v.id} rank={i + 1} video={v} />
              ))}
            </Shelf>
          )}
          {data.fresh.length > 0 && <CardShelf title="Fresh" href={`/explore${category ? `?category=${encodeURIComponent(category)}` : ''}`} videos={data.fresh} />}
        </>
      )}

      {lib.signedIn && !category && forYou.length > 0 && <CardShelf title="For you" subtitle="New in the topics you picked" videos={forYou} />}

      {lib.signedIn && !category && subsFeed.length > 0 && <CardShelf title="From your subscriptions" href="/subscriptions" videos={subsFeed} />}

      {data?.categories.map((s) => <CardShelf key={s.id} title={s.title} href={`/explore?category=${encodeURIComponent(s.id)}`} videos={s.items} />)}
    </div>
  )
}
