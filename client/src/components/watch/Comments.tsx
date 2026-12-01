import { COMMENT_MAX, type CommentDTO } from '@reelstack/shared'
import { ChevronDownIcon, ChevronUpIcon, FlagIcon, MessageSquareIcon, MoreVerticalIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { toast } from 'sonner'

import { deleteComment, editComment, fetchComments, fetchReplies, postComment } from '@/api/comments'
import { apiError } from '@/api/http'
import { useAuth } from '@/auth/context'
import ReportDialog from '@/components/ReportDialog'
import { UserAvatar } from '@/components/admin/parts'
import LoadMore from '@/components/media/LoadMore'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useCursorList } from '@/hooks/use-cursor-list'
import { timeAgo } from '@/lib/userAgent'

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

/**
 * A server list plus what changed here since it loaded: comments posted
 * (shown first) and comments edited or removed (null).
 */
function useLocalEdits(items: CommentDTO[] | null, newestFirst: boolean) {
  const [added, setAdded] = useState<CommentDTO[]>([])
  const [patches, setPatches] = useState<ReadonlyMap<string, CommentDTO | null>>(new Map())
  const shown = useMemo(() => {
    if (!items) return null
    const addedIds = new Set(added.map((c) => c.id))
    const rest = items.filter((c) => !addedIds.has(c.id))
    const all = newestFirst ? [...added, ...rest] : [...rest, ...added]
    return all.flatMap((c) => {
      const patched = patches.has(c.id) ? patches.get(c.id) : c
      return patched ? [patched] : []
    })
  }, [items, added, patches, newestFirst])
  return {
    shown,
    add: (c: CommentDTO) => setAdded((a) => (newestFirst ? [c, ...a] : [...a, c])),
    patch: (id: string, c: CommentDTO | null) => setPatches((p) => new Map(p).set(id, c)),
  }
}

function Composer({
  onSubmit,
  onCancel,
  initial = '',
  placeholder = 'Add a comment…',
  submitLabel = 'Comment',
  autoFocus,
}: {
  onSubmit: (body: string) => Promise<unknown>
  onCancel?: () => void
  initial?: string
  placeholder?: string
  submitLabel?: string
  autoFocus?: boolean
}) {
  const [body, setBody] = useState(initial)
  const [sending, setSending] = useState(false)
  const [focused, setFocused] = useState(!!autoFocus)
  const empty = body.trim() === ''
  const tooLong = body.length > COMMENT_MAX

  const submit = async () => {
    if (empty || tooLong || sending) return
    setSending(true)
    try {
      await onSubmit(body)
      setBody('')
      setFocused(false)
      onCancel?.()
    } catch (error) {
      toast.error(apiError(error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      className="flex-1 space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onFocus={() => setFocused(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
          if (e.key === 'Escape' && onCancel) onCancel()
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-invalid={tooLong}
        autoFocus={autoFocus}
        rows={1}
        className="min-h-10 resize-none"
      />
      {(focused || !empty) && (
        <div className="flex items-center justify-end gap-2">
          {body.length > COMMENT_MAX - 200 && (
            <span className={tooLong ? 'mr-auto text-xs text-destructive-foreground' : 'mr-auto text-xs text-muted-foreground'}>
              {body.length}/{COMMENT_MAX}
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => {
              setBody(initial)
              setFocused(false)
              onCancel?.()
            }}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" className="rounded-full" disabled={empty || tooLong || sending}>
            {sending && <Spinner />} {submitLabel}
          </Button>
        </div>
      )}
    </form>
  )
}

function CommentItem({
  comment,
  onReply,
  onChanged,
  onDeleted,
}: {
  comment: CommentDTO
  onReply?: () => void
  onChanged: (c: CommentDTO) => void
  onDeleted: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const author = comment.author
  const { user } = useAuth()
  const [reporting, setReporting] = useState(false)
  // Signed-in people can report someone else's comment.
  const canReport = !!user && !comment.deleted && !!author && author.id !== user.id

  const remove = async () => {
    setBusy(true)
    try {
      await deleteComment(comment.id)
      onDeleted()
    } catch (error) {
      toast.error(apiError(error).message)
      setBusy(false)
    }
  }

  return (
    <div className="flex gap-3" aria-busy={busy}>
      {author ? <UserAvatar user={{ name: author.name, avatarUrl: author.avatarUrl }} className="size-9 shrink-0" /> : <span className="size-9 shrink-0 rounded-full bg-muted" />}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          {author ? (
            <Link to={`/channel/${author.id}`} className="font-semibold text-foreground hover:underline">
              {author.handle || author.name}
            </Link>
          ) : (
            <span className="font-semibold">{comment.deleted ? 'Deleted' : 'Unknown account'}</span>
          )}
          <span>{timeAgo(comment.createdAt)}</span>
          {comment.editedAt && <span>(edited)</span>}
        </p>
        {editing ? (
          <div className="mt-1 flex">
            <Composer
              initial={comment.body}
              submitLabel="Save"
              placeholder="Edit your comment"
              autoFocus
              onCancel={() => setEditing(false)}
              onSubmit={async (body) => onChanged(await editComment(comment.id, body))}
            />
          </div>
        ) : comment.deleted ? (
          <p className="mt-0.5 text-sm text-muted-foreground italic">This comment was deleted.</p>
        ) : (
          <p className="mt-0.5 text-sm break-words whitespace-pre-line">{comment.body}</p>
        )}
        {!editing && !comment.deleted && onReply && (
          <Button variant="ghost" size="sm" className="-ml-2 h-7 rounded-full text-xs" onClick={onReply}>
            Reply
          </Button>
        )}
      </div>
      {!editing && (comment.canEdit || comment.canDelete || canReport) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label="Comment actions" disabled={busy}>
              <MoreVerticalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {comment.canEdit && (
              <DropdownMenuItem onSelect={() => setEditing(true)}>
                <PencilIcon /> Edit
              </DropdownMenuItem>
            )}
            {comment.canDelete && (
              <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
                <Trash2Icon /> Delete
              </DropdownMenuItem>
            )}
            {canReport && (
              <DropdownMenuItem onSelect={() => setReporting(true)}>
                <FlagIcon /> Report
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {reporting && <ReportDialog kind="comment" targetId={comment.id} onClose={() => setReporting(false)} />}
    </div>
  )
}

/** Replies under one comment, loaded when opened. */
function Replies({
  parent,
  added,
  onReply,
  onCountChange,
}: {
  parent: CommentDTO
  added: CommentDTO[]
  onReply: (to: CommentDTO) => void
  onCountChange: (delta: number) => void
}) {
  const list = useCursorList(`replies:${parent.id}`, (cursor, signal) => fetchReplies(parent.id, { cursor }, signal))
  const local = useLocalEdits(list.items, false)
  // Replies posted here go after what the server sent (oldest first).
  const shown = useMemo(() => {
    if (!local.shown) return null
    const ids = new Set(local.shown.map((c) => c.id))
    return [...local.shown, ...added.filter((c) => !ids.has(c.id))]
  }, [local.shown, added])

  if (shown === null) return <Skeleton className="ml-12 h-10" />
  return (
    <div className="space-y-4">
      {shown.map((r) => (
        <CommentItem
          key={r.id}
          comment={r}
          onReply={() => onReply(r)}
          onChanged={(c) => local.patch(r.id, c)}
          onDeleted={() => {
            local.patch(r.id, null)
            onCountChange(-1)
          }}
        />
      ))}
      <LoadMore list={list} />
    </div>
  )
}

/** A top-level comment with its replies and reply box. */
function Thread({
  videoId,
  comment,
  signedIn,
  onChanged,
  onCountChange,
}: {
  videoId: string
  comment: CommentDTO
  signedIn: boolean
  onChanged: (c: CommentDTO | null) => void
  onCountChange: (delta: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [replyTo, setReplyTo] = useState<CommentDTO | null>(null)
  const [added, setAdded] = useState<CommentDTO[]>([])
  const [replyCount, setReplyCount] = useState(comment.replyCount)

  const changeReplies = (delta: number) => {
    const next = Math.max(0, replyCount + delta)
    setReplyCount(next)
    onCountChange(delta)
    // The last reply under a deleted comment takes the tombstone with it (the server does the same).
    if (next === 0 && comment.deleted) onChanged(null)
  }
  const startReply = (to: CommentDTO) => {
    if (!signedIn) return toast('Log in to reply')
    setReplyTo(to)
  }

  return (
    <li className="space-y-3">
      <CommentItem
        comment={comment}
        onReply={() => startReply(comment)}
        onChanged={onChanged}
        onDeleted={() => {
          onCountChange(-1)
          onChanged(replyCount > 0 ? { ...comment, deleted: true, body: '', author: null, canEdit: false, canDelete: false } : null)
        }}
      />
      <div className="space-y-3 pl-12">
        {replyTo && (
          <div className="flex">
            <Composer
              autoFocus
              placeholder={`Reply to ${replyTo.author?.handle || replyTo.author?.name || 'comment'}`}
              submitLabel="Reply"
              initial={replyTo.id !== comment.id && replyTo.author?.handle ? `${replyTo.author.handle} ` : ''}
              onCancel={() => setReplyTo(null)}
              onSubmit={async (body) => {
                const reply = await postComment(videoId, body, replyTo.id)
                setAdded((a) => [...a, reply])
                changeReplies(1)
                setOpen(true)
              }}
            />
          </div>
        )}
        {replyCount > 0 && (
          <Button variant="ghost" size="sm" className="-ml-2 h-7 rounded-full text-xs font-semibold text-link" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? <ChevronUpIcon /> : <ChevronDownIcon />}
            {open ? 'Hide replies' : `${replyCount.toLocaleString()} ${replyCount === 1 ? 'reply' : 'replies'}`}
          </Button>
        )}
        {open && <Replies parent={comment} added={added} onReply={startReply} onCountChange={changeReplies} />}
      </div>
    </li>
  )
}

/** The comment section under the player. */
export default function Comments({ videoId, initialCount }: { videoId: string; initialCount: number }) {
  const { user } = useAuth()
  const location = useLocation()
  const list = useCursorList(`comments:${videoId}:${user?.id ?? 'anon'}`, (cursor, signal) => fetchComments(videoId, { cursor }, signal))
  const local = useLocalEdits(list.items, true)
  const [delta, setDelta] = useState(0)
  const count = Math.max(0, initialCount + delta)

  return (
    <section aria-labelledby="comments-heading" className="space-y-6">
      <h2 id="comments-heading" className="font-display text-xl font-semibold">
        {plural(count, 'comment')}
      </h2>

      {user ? (
        <div className="flex gap-3">
          <UserAvatar user={{ name: user.name, avatarUrl: user.avatarUrl }} className="size-9 shrink-0" />
          <Composer
            onSubmit={async (body) => {
              local.add(await postComment(videoId, body))
              setDelta((d) => d + 1)
            }}
          />
        </div>
      ) : (
        <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm">
          <Link to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} className="font-medium text-link hover:underline">
            Log in
          </Link>{' '}
          to join the conversation.
        </p>
      )}

      {local.shown === null ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="size-9 rounded-full" />
              <Skeleton className="h-10 flex-1" />
            </div>
          ))}
        </div>
      ) : local.shown.length === 0 && !list.error ? (
        <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <MessageSquareIcon className="size-4" /> No comments yet. Start the conversation.
        </p>
      ) : (
        <ul className="space-y-6">
          {local.shown.map((c) => (
            <Thread
              key={c.id}
              videoId={videoId}
              comment={c}
              signedIn={!!user}
              onChanged={(next) => local.patch(c.id, next)}
              onCountChange={(d) => setDelta((x) => x + d)}
            />
          ))}
        </ul>
      )}
      <LoadMore list={list} />
    </section>
  )
}
