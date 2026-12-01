import type { ChannelDTO } from '@reelstack/shared'
import { TvIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { fetchSubscriptionFeed, fetchSubscriptions } from '@/api/library'
import EmptyState from '@/components/EmptyState'
import LoadMore from '@/components/media/LoadMore'
import VideoGrid from '@/components/media/VideoGrid'
import { posterBackground } from '@/components/media/poster-palette'
import { Button } from '@/components/ui/button'
import { listChannels } from '@/data'
import { useCursorList } from '@/hooks/use-cursor-list'
import { useLibrary } from '@/hooks/use-library'
import { useRequest } from '@/hooks/use-request'

function ChannelChip({ channel, subscribed, onToggle }: { channel: ChannelDTO; subscribed?: boolean; onToggle?: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-3 rounded-full border border-border py-1.5 pr-2 pl-1.5">
      <Link to={`/channel/${channel.id}`} className="flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: posterBackground(channel.id) }}>
          {channel.name[0]}
        </span>
        <span className="text-sm font-medium whitespace-nowrap">{channel.name}</span>
      </Link>
      {onToggle && (
        <Button size="sm" variant={subscribed ? 'secondary' : 'default'} className="h-7 rounded-full" onClick={onToggle}>
          {subscribed ? 'Subscribed' : 'Subscribe'}
        </Button>
      )}
    </div>
  )
}

export default function Subscriptions() {
  const lib = useLibrary()
  const [channels, setChannels] = useState<ChannelDTO[]>([])
  const { uid, has, state } = lib
  // Both reload when the user follows or unfollows someone.
  const key = `${uid}:${state.subscriptions.length}`
  const following = useRequest(`subs:${key}`, (signal) => fetchSubscriptions({ limit: 48 }, signal))
  const feed = useCursorList(`subs-feed:${key}`, (cursor, signal) => fetchSubscriptionFeed({ cursor }, signal))

  useEffect(() => {
    void listChannels().then(setChannels)
  }, [])

  const subscribed = useMemo(() => following.data?.items.map((s) => s.channel).filter((c) => !state.loaded || has('subscriptions', c.id)) ?? [], [following.data, state.loaded, has])
  const others = channels.filter((c) => c.id !== uid && !has('subscriptions', c.id))

  return (
    <div className="space-y-8">
      <h1 className="font-display text-4xl font-bold tracking-tight">Subscriptions</h1>
      {subscribed.length > 0 && (
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
          {subscribed.map((c) => (
            <ChannelChip key={c.id} channel={c} />
          ))}
        </div>
      )}

      {following.data && subscribed.length === 0 ? (
        <EmptyState icon={TvIcon} title="No subscriptions yet">
          Subscribe to channels and their newest videos land here.
        </EmptyState>
      ) : (
        <section>
          <h2 className="mb-4 font-display text-xl font-semibold">Latest</h2>
          <VideoGrid videos={feed.items} />
          <LoadMore list={feed} />
        </section>
      )}

      {others.length > 0 && (
        <section>
          <h2 className="mb-4 font-display text-xl font-semibold">Channels you might like</h2>
          <div className="flex flex-wrap gap-2">
            {others.map((c) => (
              <ChannelChip key={c.id} channel={c} subscribed={false} onToggle={() => lib.toggle('subscriptions', c.id)} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
