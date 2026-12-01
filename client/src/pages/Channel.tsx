import { BellIcon, CheckIcon, FilmIcon } from 'lucide-react'
import { useParams } from 'react-router-dom'

import { fetchChannel, fetchChannelVideos } from '@/api/catalog'
import EmptyState from '@/components/EmptyState'
import LoadMore from '@/components/media/LoadMore'
import Poster from '@/components/media/Poster'
import VideoGrid from '@/components/media/VideoGrid'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCursorList } from '@/hooks/use-cursor-list'
import { useLibrary } from '@/hooks/use-library'
import { useRequest } from '@/hooks/use-request'
import NotFound from './NotFound'

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

export default function Channel() {
  const { id = '' } = useParams()
  const lib = useLibrary()
  const { data, error } = useRequest(`channel-${id}`, (signal) => fetchChannel(id, signal))
  const videos = useCursorList(`channel-videos:${id}`, (cursor, signal) => fetchChannelVideos(id, cursor, signal))

  if (!data && error) return error === 'Channel not found.' ? <NotFound /> : <p className="py-10 text-center text-destructive-foreground">{error}</p>
  // Until the library loads, trust the channel response; the count moves with the button.
  const subscribed = lib.state.loaded ? lib.has('subscriptions', id) : (data?.subscribed ?? false)
  const subscribers = data ? Math.max(0, data.subscriberCount + Number(subscribed) - Number(data.subscribed)) : 0

  return (
    <div className="space-y-10">
      <div>
        <Poster seed={id} title="" showTitle={false} className="aspect-[3/1] rounded-3xl sm:aspect-[5/1]" />
        <div className="-mt-10 flex flex-wrap items-end gap-4 px-4 sm:-mt-12 sm:px-8">
          <Avatar className="size-20 ring-4 ring-background sm:size-24">
            {data?.channel.avatarUrl && <AvatarImage src={data.channel.avatarUrl} alt="" />}
            <AvatarFallback className="bg-primary font-display text-3xl font-bold text-primary-foreground">{data?.channel.name[0]}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 pb-1">
            {data ? <h1 className="truncate font-display text-2xl font-bold tracking-tight sm:text-3xl">{data.channel.name}</h1> : <Skeleton className="h-8 w-48" />}
            {data && (
              <p className="text-sm text-muted-foreground">
                {[data.channel.handle, plural(data.videoCount, 'video'), plural(subscribers, 'subscriber')].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          {data && !data.isOwner && (
            <Button className="mb-1 rounded-full sm:ml-auto" variant={subscribed ? 'secondary' : 'default'} onClick={() => lib.toggle('subscriptions', id)}>
              {subscribed ? <CheckIcon /> : <BellIcon />}
              {subscribed ? 'Subscribed' : 'Subscribe'}
            </Button>
          )}
        </div>
      </div>
      {videos.items?.length === 0 && !videos.error ? (
        <EmptyState icon={FilmIcon} title="No videos yet">
          {data?.isOwner ? 'Your public and unlisted videos show up here once they’re ready.' : 'This channel hasn’t posted anything public yet.'}
        </EmptyState>
      ) : (
        <VideoGrid videos={videos.items} skeletons={4} />
      )}
      <LoadMore list={videos} />
    </div>
  )
}
