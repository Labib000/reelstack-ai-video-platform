import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { CursorList } from '@/hooks/use-cursor-list'

/** The footer of a paged list: an error with retry, or "Load more" while there is more. */
export default function LoadMore({ list }: { list: Pick<CursorList<unknown>, 'hasMore' | 'loadingMore' | 'error' | 'loadMore'> }) {
  if (list.error)
    return (
      <p role="alert" className="flex items-center justify-center gap-3 py-6 text-sm text-destructive-foreground">
        {list.error}
        <Button size="sm" variant="outline" onClick={list.loadMore}>
          Retry
        </Button>
      </p>
    )
  if (!list.hasMore) return null
  return (
    <div className="flex justify-center py-6">
      <Button variant="secondary" className="rounded-full" onClick={list.loadMore} disabled={list.loadingMore}>
        {list.loadingMore && <Spinner />} Load more
      </Button>
    </div>
  )
}
