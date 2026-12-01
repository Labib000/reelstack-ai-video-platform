import type { WatchVideoDTO } from '@reelstack/shared'
import { BellIcon, CheckIcon, ClockIcon, EyeOffIcon, FlagIcon, GlobeIcon, HeartIcon, LinkIcon, LockIcon, MoreHorizontalIcon, Share2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'

import { fetchRelated, recordView } from '@/api/catalog'
import { watchVideo } from '@/api/videos'
import { useAuth } from '@/auth/context'
import ReportDialog from '@/components/ReportDialog'
import { UserAvatar } from '@/components/admin/parts'
import Shelf, { ShelfItem } from '@/components/media/Shelf'
import VideoCard from '@/components/media/VideoCard'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import Comments from '@/components/watch/Comments'
import HlsPlayer from '@/components/watch/HlsPlayer'
import { useLibrary } from '@/hooks/use-library'
import { useRequest } from '@/hooks/use-request'
import { formatDuration, formatViews } from '@/lib/format'
import { cn } from '@/lib/utils'
import { timeAgo } from '@/lib/userAgent'

import NotFound from './NotFound'

const VISIBILITY = { public: GlobeIcon, unlisted: LinkIcon, private: LockIcon }
const HISTORY_EVERY_SEC = 5
/** A view counts after this much playback (or half of a shorter video). */
const VIEW_AFTER_SEC = 10

export default function Watch() {
  const { id = '' } = useParams()
  const { status, user } = useAuth()
  // Wait for the session check: a private video needs to know who's asking.
  if (status === 'loading') return <Loading />
  return <Loaded key={`${id}:${user?.id ?? 'anon'}`} id={id} />
}

function Loading() {
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Skeleton className="aspect-video rounded-2xl" />
      <Skeleton className="h-8 w-2/3" />
    </div>
  )
}

const tokenOf = (video: WatchVideoDTO) => new URL(video.playbackUrl, window.location.origin).searchParams.get('token') ?? ''

/** Counts one view per page load once enough has been watched. */
function useViewBeacon(video: WatchVideoDTO | undefined) {
  const sent = useRef(false)
  const played = useRef(0)
  const last = useRef<number | null>(null)
  return (t: number) => {
    if (!video || sent.current) return
    // Count real playback, not seeking: only small forward steps add up.
    if (last.current !== null && t > last.current && t - last.current < 2) played.current += t - last.current
    last.current = t
    if (played.current >= Math.min(VIEW_AFTER_SEC, video.durationSec / 2)) {
      sent.current = true
      recordView(video.id, tokenOf(video)).catch(() => {})
    }
  }
}

function Loaded({ id }: { id: string }) {
  const [params] = useSearchParams()
  const lib = useLibrary()
  const { data: video, error, loading, reload } = useRequest(`watch-${id}`, (signal) => watchVideo(id, signal))
  const related = useRequest(`related-${id}`, (signal) => fetchRelated(id, signal))
  const time = useRef(0)
  const beacon = useViewBeacon(video)
  const [reporting, setReporting] = useState(false)

  // History: record once playback starts, then every few seconds.
  const lastRecorded = useRef(-Infinity)
  const { recordProgress } = lib
  const onTime = (t: number) => {
    time.current = t
    beacon(t)
    if (video && Math.abs(t - lastRecorded.current) >= HISTORY_EVERY_SEC) {
      lastRecorded.current = t
      recordProgress(video.id, t)
    }
  }

  useEffect(() => {
    if (video) document.title = `${video.title} · ReelStack`
    return () => {
      document.title = 'ReelStack'
    }
  }, [video])

  if (!video)
    return loading ? (
      <Loading />
    ) : error === 'Video not found.' ? (
      <NotFound />
    ) : (
      <Alert variant="destructive">
        <AlertDescription className="flex items-center justify-between gap-3">
          {error}
          <Button size="sm" variant="outline" onClick={reload}>
            Retry
          </Button>
        </AlertDescription>
      </Alert>
    )

  const Icon = VISIBILITY[video.visibility]
  const saved = lib.has('watchLater', video.id)
  const subscribed = lib.has('subscriptions', video.channel.id)
  // Until the library loads, trust what the watch response said.
  const liked = lib.state.loaded ? lib.has('liked', video.id) : video.liked
  const likes = Math.max(0, video.likes + Number(liked) - Number(video.liked))
  const toggle = (list: 'watchLater' | 'subscriptions', target: string, on: string, off: string) => {
    const now = lib.toggle(list, target)
    if (now !== null) toast.success(now ? on : off)
  }
  const share = async () => {
    const t = Math.floor(time.current)
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/watch/${video.id}${t > 0 ? `?t=${t}` : ''}`)
      toast.success(t > 0 ? `Link copied at ${formatDuration(t)}` : 'Link copied')
    } catch {
      toast.error('Couldn’t copy the link')
    }
  }

  return (
    <div className="space-y-12">
      <div className="mx-auto max-w-5xl space-y-5">
        {video.removedReason && (
          <Alert variant="destructive">
            <EyeOffIcon />
            <AlertDescription>Removed by a moderator: {video.removedReason}. Only the owner and moderators can see it.</AlertDescription>
          </Alert>
        )}
        <HlsPlayer video={video} startAt={Number(params.get('t')) || video.resumeAtSec || 0} onTime={onTime} onExpired={reload} renewError={error} />
        <h1 className="font-display text-2xl leading-tight font-bold tracking-tight text-balance break-words sm:text-3xl">{video.title}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {video.channel.id ? (
            <Link to={`/channel/${video.channel.id}`} className="flex min-w-0 items-center gap-3 rounded-full pr-3 hover:bg-accent">
              <UserAvatar user={{ name: video.channel.name, avatarUrl: video.channel.avatarUrl }} className="size-10" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{video.channel.name}</span>
                {video.channel.handle && <span className="block truncate text-xs text-muted-foreground">{video.channel.handle}</span>}
              </span>
            </Link>
          ) : (
            <span className="text-sm text-muted-foreground">{video.channel.name}</span>
          )}
          {!video.isOwner && video.channel.id && (
            <Button
              size="sm"
              variant={subscribed ? 'secondary' : 'default'}
              className="rounded-full"
              onClick={() => toggle('subscriptions', video.channel.id, `Subscribed to ${video.channel.name}`, 'Unsubscribed')}
            >
              {subscribed ? <CheckIcon /> : <BellIcon />}
              {subscribed ? 'Subscribed' : 'Subscribe'}
            </Button>
          )}
          <div className="flex w-full gap-2 overflow-x-auto sm:ml-auto sm:w-auto">
            <Button variant="secondary" className="rounded-full tabular-nums" aria-pressed={liked} aria-label={liked ? 'Unlike' : 'Like'} onClick={() => lib.toggle('liked', video.id)}>
              <HeartIcon className={cn(liked && 'fill-current text-brand')} />
              {likes.toLocaleString()}
            </Button>
            <Button variant="secondary" className="rounded-full" aria-pressed={saved} onClick={() => toggle('watchLater', video.id, 'Saved to Watch later', 'Removed from Watch later')}>
              {saved ? <CheckIcon /> : <ClockIcon />}
              {saved ? 'Saved' : 'Save'}
            </Button>
            <Button variant="secondary" className="rounded-full" onClick={() => void share()}>
              <Share2Icon /> Share moment
            </Button>
            {!video.isOwner && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="icon" className="shrink-0 rounded-full" aria-label="More actions">
                    <MoreHorizontalIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => (lib.signedIn ? setReporting(true) : lib.promptLogin('Log in to report videos'))}>
                    <FlagIcon /> Report
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        <div className="rounded-2xl bg-muted/60 p-4 text-sm">
          <p className="flex flex-wrap items-center gap-x-2 font-medium">
            <span>{formatViews(video.views)}</span>·<span>{timeAgo(video.createdAt)}</span>
            {video.category && (
              <>
                ·
                <Link to={`/explore?category=${encodeURIComponent(video.category)}`} className="text-link hover:underline">
                  {video.category}
                </Link>
              </>
            )}
            {video.visibility !== 'public' && (
              <>
                ·
                <span className="inline-flex items-center gap-1 capitalize">
                  <Icon className="size-4" />
                  {video.visibility}
                </span>
              </>
            )}
          </p>
          {video.description && <p className="mt-2 break-words whitespace-pre-line text-muted-foreground">{video.description}</p>}
        </div>
        <Comments videoId={video.id} initialCount={video.commentCount} />
        {reporting && <ReportDialog kind="video" targetId={video.id} onClose={() => setReporting(false)} />}
      </div>

      {(related.loading || (related.data?.length ?? 0) > 0) && (
        <Shelf title="Up next" loading={related.loading && !related.data}>
          {related.data?.map((v) => (
            <ShelfItem key={v.id}>
              <VideoCard video={v} />
            </ShelfItem>
          ))}
        </Shelf>
      )}
    </div>
  )
}
