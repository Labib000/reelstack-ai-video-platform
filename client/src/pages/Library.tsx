import { ClockIcon, HeartIcon, HistoryIcon } from 'lucide-react'
import type { VideoSummaryDTO } from '@reelstack/shared'
import { useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'

import { fetchHistory, fetchLiked, fetchWatchLater } from '@/api/library'
import { useAuth } from '@/auth/context'
import EmptyState from '@/components/EmptyState'
import MyVideos from '@/components/videos/MyVideos'
import Shelf, { ShelfItem } from '@/components/media/Shelf'
import VideoCard from '@/components/media/VideoCard'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { useLibrary } from '@/hooks/use-library'
import { useRequest } from '@/hooks/use-request'

const SHELF = 12

/** "You": a summary of everything personal, each section linking to its full page. */
export default function Library() {
  const { user } = useAuth()
  const lib = useLibrary()
  const { hash } = useLocation()
  const { uid, has, state } = lib
  const history = useRequest(`lib-history:${uid}:${state.historyVersion}`, (signal) => fetchHistory({ limit: SHELF }, signal))
  const laterPage = useRequest(`lib-later:${uid}`, (signal) => fetchWatchLater({ limit: SHELF }, signal))
  const likedPage = useRequest(`lib-liked:${uid}`, (signal) => fetchLiked({ limit: SHELF }, signal))
  const progressOf = useMemo(() => new Map(history.data?.items.map((h) => [h.video.id, h.video.durationSec ? h.progressSec / h.video.durationSec : 0])), [history.data])
  // Unsaving or unliking anywhere drops the card here at once.
  const keep = (list: 'watchLater' | 'liked', page: typeof laterPage) =>
    page.data ? page.data.items.filter((i) => !state.loaded || has(list, i.video.id)).map((i) => i.video) : page.error ? [] : null
  const historyVideos = history.data ? history.data.items.map((h) => h.video) : history.error ? [] : null
  const later = keep('watchLater', laterPage)
  const liked = keep('liked', likedPage)

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [hash])

  const shelf = (title: string, href: string, icon: typeof HistoryIcon, videos: VideoSummaryDTO[] | null, empty: string, withProgress = false) => (
    <Shelf title={title} href={href} loading={videos === null}>
      {videos?.length === 0 ? (
        <li className="w-full">
          <EmptyState icon={icon} title={`No ${title.toLowerCase()} yet`}>
            {empty}
          </EmptyState>
        </li>
      ) : (
        videos?.map((v) => (
          <ShelfItem key={v.id}>
            <VideoCard video={v} progress={withProgress ? progressOf.get(v.id) : undefined} />
          </ShelfItem>
        ))
      )}
    </Shelf>
  )

  return (
    <div className="space-y-12">
      {user && (
        <header className="flex items-center gap-4">
          <Avatar className="size-16 sm:size-20">
            <AvatarFallback className="bg-primary font-display text-2xl font-bold text-primary-foreground">{user.name[0]}</AvatarFallback>
          </Avatar>
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{user.name}</h1>
            <p className="text-sm text-muted-foreground">
              {user.username && <span className="font-medium text-foreground">@{user.username} · </span>}
              {state.counts.history} watched · {state.counts.watchLater} saved · {state.counts.liked} liked · {state.counts.subscriptions} subscriptions
            </p>
          </div>
        </header>
      )}

      {shelf('History', '/history', HistoryIcon, historyVideos, 'Videos you watch will show up here.', true)}
      {shelf('Watch later', '/watch-later', ClockIcon, later, 'Tap the clock on any video to save it here.')}
      {shelf('Liked videos', '/liked', HeartIcon, liked, 'Videos you like will collect here.')}

      <MyVideos />
    </div>
  )
}
