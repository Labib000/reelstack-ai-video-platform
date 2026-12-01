import { REPORT_KINDS, REPORT_REASON_LABELS, type ReportCaseDTO, type ReportKind, type ReportReason, type ReportStatus, can } from '@reelstack/shared'
import { CheckIcon, FilmIcon, FlagIcon, MessageSquareIcon, Trash2Icon, UserIcon, UsersIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'

import { apiError } from '@/api/http'
import { listReports, resolveReport } from '@/api/reports'
import { useAuth } from '@/auth/context'
import { PageHeader, Pagination } from '@/components/admin/parts'
import EmptyState from '@/components/EmptyState'
import Poster from '@/components/media/Poster'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { refreshOpenReports } from '@/hooks/use-open-reports'
import { useRequest } from '@/hooks/use-request'
import { timeAgo } from '@/lib/userAgent'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 20

const REASON_TONE: Record<ReportReason, string> = {
  spam: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  harassment: 'bg-red-500/15 text-red-600 dark:text-red-400',
  hate: 'bg-red-500/15 text-red-600 dark:text-red-400',
  violence: 'bg-orange-500/15 text-orange-700 dark:text-orange-400',
  sexual: 'bg-pink-500/15 text-pink-700 dark:text-pink-400',
  misinformation: 'bg-blue-500/15 text-blue-700 dark:text-blue-400',
  copyright: 'bg-violet-500/15 text-violet-700 dark:text-violet-400',
  other: 'bg-muted text-muted-foreground',
}

const OUTCOME = { dismissed: 'Dismissed', removed: 'Removed', gone: 'Deleted by its author' } as const

const handle = (p: { name: string; username: string | null } | null) => (p ? (p.username ? `@${p.username}` : p.name) : 'a deleted account')

type Pending = { action: 'dismiss' | 'remove'; c: ReportCaseDTO } | null

function ReasonChip({ reason, count }: { reason: ReportReason; count?: number }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', REASON_TONE[reason])}>
      <FlagIcon className="size-3" />
      {REPORT_REASON_LABELS[reason]}
      {count !== undefined && count > 1 && <span className="tabular-nums">×{count}</span>}
    </span>
  )
}

function CaseCard({ c, canAct, onAct }: { c: ReportCaseDTO; canAct: boolean; onAct: (action: 'dismiss' | 'remove') => void }) {
  const target = c.kind === 'video' ? 'video' : 'comment'
  return (
    <motion.li layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 40 }} className="glass flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {c.reasons.map((r) => (
          <ReasonChip key={r.reason} reason={r.reason} count={r.count} />
        ))}
        <span className="inline-flex items-center gap-1 text-muted-foreground capitalize">
          {c.kind === 'comment' ? <MessageSquareIcon className="size-3.5" /> : <FilmIcon className="size-3.5" />}
          {c.kind}
        </span>
        <span className="ml-auto inline-flex items-center gap-1 text-muted-foreground" title={`First reported ${timeAgo(c.firstReportedAt)}`}>
          <UsersIcon className="size-3.5" /> {c.reportCount} · {timeAgo(c.lastReportedAt)}
        </span>
      </div>

      {c.video ? (
        <Link to={`/watch/${c.video.id}`} className="flex items-center gap-3 rounded-xl hover:bg-accent/40">
          <Poster seed={c.video.id} title="" showTitle={false} thumbnailUrl={c.video.thumbnailUrl} className="aspect-video w-24 shrink-0 rounded-lg" />
          <div className="min-w-0">
            {c.kind === 'comment' ? (
              c.comment && !c.comment.deleted ? (
                <p className="line-clamp-3 text-sm break-words whitespace-pre-line">“{c.comment.body}”</p>
              ) : (
                <p className="text-sm text-muted-foreground italic">The comment was deleted.</p>
              )
            ) : (
              <p className="line-clamp-2 text-sm font-medium">{c.video.title}</p>
            )}
            <p className="truncate text-xs text-muted-foreground">
              {c.kind === 'comment' ? `on “${c.video.title}”` : 'The video itself'}
              {c.video.removed && ' · removed'}
            </p>
          </div>
        </Link>
      ) : (
        <p className="text-sm text-muted-foreground italic">The video was deleted.</p>
      )}

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <UserIcon className="size-3.5" />
        Posted by{' '}
        {c.author ? (
          <Link to={`/admin/users/${c.author.id}`} className="font-medium text-foreground hover:underline">
            {handle(c.author)}
          </Link>
        ) : (
          'a deleted account'
        )}
        {c.author?.suspended && <span className="rounded-full bg-red-500/15 px-1.5 py-0.5 font-medium text-red-600 dark:text-red-400">suspended</span>}
      </p>

      <ul className="space-y-2 border-l-2 border-border pl-3">
        {c.latest.map((r, i) => (
          <li key={i} className="text-sm">
            <p className="text-xs text-muted-foreground">
              {handle(r.reporter)} · {REPORT_REASON_LABELS[r.reason]} · {timeAgo(r.createdAt)}
            </p>
            {r.details && <p className="break-words whitespace-pre-line">{r.details}</p>}
          </li>
        ))}
        {c.reportCount > c.latest.length && <li className="text-xs text-muted-foreground">and {c.reportCount - c.latest.length} more</li>}
      </ul>

      {c.resolution ? (
        <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs">
          <span className="font-semibold">{OUTCOME[c.resolution.action]}</span>
          {c.resolution.by && ` by ${handle(c.resolution.by)}`} · {timeAgo(c.resolution.at)}
          {c.resolution.note && <span className="text-muted-foreground"> · “{c.resolution.note}”</span>}
        </p>
      ) : (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="flex-1" disabled={!canAct} onClick={() => onAct('dismiss')}>
            <CheckIcon /> Dismiss
          </Button>
          <Button variant="destructive" size="sm" className="flex-1" disabled={!canAct || (c.kind === 'comment' ? !c.comment || c.comment.deleted : !c.video)} onClick={() => onAct('remove')}>
            <Trash2Icon /> Remove {target}
          </Button>
        </div>
      )}
    </motion.li>
  )
}

export default function Reports() {
  const { user: me } = useAuth()
  const [params, setParams] = useSearchParams()
  const status: ReportStatus = params.get('status') === 'resolved' ? 'resolved' : 'open'
  const kindParam = params.get('kind')
  const kind = (REPORT_KINDS as readonly string[]).includes(kindParam ?? '') ? (kindParam as ReportKind) : undefined
  const page = Math.max(1, Number(params.get('page')) || 1)

  const setFilter = (next: { status?: ReportStatus; kind?: ReportKind | null; page?: number }) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        const set = (key: string, value: string | null | undefined) => (value ? p.set(key, value) : p.delete(key))
        if (next.status !== undefined) set('status', next.status === 'resolved' ? 'resolved' : null)
        if (next.kind !== undefined) set('kind', next.kind)
        const pg = next.page ?? 1
        set('page', pg > 1 ? String(pg) : null)
        return p
      },
      { replace: true },
    )

  const query = { status, kind, page, pageSize: PAGE_SIZE }
  const { data, error, loading, reload, setData } = useRequest(JSON.stringify(query), (signal) => listReports(query, signal))

  const [pending, setPending] = useState<Pending>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const canAct = (k: ReportKind) => can(me?.role, k === 'video' ? 'video:moderate' : 'comment:moderate')

  const open = (action: 'dismiss' | 'remove', c: ReportCaseDTO) => {
    setNote(action === 'remove' && c.kind === 'video' ? REPORT_REASON_LABELS[c.reasons[0]!.reason] : '')
    setPending({ action, c })
  }

  const confirm = async () => {
    if (!pending) return
    const { action, c } = pending
    setBusy(true)
    try {
      await resolveReport({ kind: c.kind, targetId: c.targetId, action, note: note.trim() || undefined })
      setData((d) => d && { ...d, cases: d.cases.filter((x) => !(x.kind === c.kind && x.targetId === c.targetId)), total: Math.max(0, d.total - 1) })
      toast.success(action === 'dismiss' ? 'Report dismissed' : c.kind === 'video' ? 'Video removed' : 'Comment deleted')
      setPending(null)
    } catch (err) {
      const info = apiError(err)
      toast.error(info.message)
      // Someone else handled it: show the queue as it is now.
      if (info.status === 409) {
        setPending(null)
        reload()
      }
    } finally {
      setBusy(false)
      void refreshOpenReports()
    }
  }

  const removing = pending?.action === 'remove'
  const videoRemoval = removing && pending.c.kind === 'video'

  return (
    <>
      <PageHeader title="Reports" description={status === 'open' ? `${data?.total ?? '…'} reported ${data?.total === 1 ? 'item' : 'items'} waiting for a decision` : 'Decisions made on reported items'} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-full bg-muted p-1" role="tablist" aria-label="Status">
          {(['open', 'resolved'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              onClick={() => setFilter({ status: s })}
              className={cn('rounded-full px-4 py-1 text-sm font-medium capitalize transition-colors', status === s ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Type">
          {([undefined, 'video', 'comment'] as const).map((k) => (
            <Button key={k ?? 'all'} size="sm" variant={kind === k ? 'default' : 'outline'} className="rounded-full" aria-pressed={kind === k} onClick={() => setFilter({ kind: k ?? null })}>
              {k === 'video' ? 'Videos' : k === 'comment' ? 'Comments' : 'All'}
            </Button>
          ))}
        </div>
      </div>

      {error && !data ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-3">
            {error}
            <Button size="sm" variant="outline" onClick={reload}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : !data ? (
        <ul className="grid gap-3 xl:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-64 rounded-2xl" />
          ))}
        </ul>
      ) : data.cases.length === 0 ? (
        <EmptyState icon={CheckIcon} title={status === 'open' ? 'Queue is clear' : 'Nothing decided yet'}>
          {status === 'open' ? 'Nice work. New reports will appear here.' : 'Dismissed and removed reports show up here.'}
        </EmptyState>
      ) : (
        <>
          <ul className={cn('grid gap-3 xl:grid-cols-2', loading && 'opacity-60')}>
            <AnimatePresence initial={false}>
              {data.cases.map((c) => (
                <CaseCard key={`${c.kind}:${c.targetId}:${c.resolution?.at ?? ''}`} c={c} canAct={canAct(c.kind)} onAct={(action) => open(action, c)} />
              ))}
            </AnimatePresence>
          </ul>
          <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={(p) => setFilter({ page: p })} />
        </>
      )}

      <AlertDialog open={pending !== null} onOpenChange={(o) => !o && !busy && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{!removing ? 'Dismiss this report?' : videoRemoval ? 'Remove this video?' : 'Delete this comment?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {!removing
                ? `Closes ${pending?.c.reportCount === 1 ? 'the report' : `all ${pending?.c.reportCount} reports`} without changing anything. People can report it again later.`
                : videoRemoval
                  ? 'It disappears for everyone except its owner, who sees the reason below. You can restore it from Videos.'
                  : 'The comment is deleted for good. If it has replies, they stay under a “deleted” placeholder.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {(videoRemoval || !removing) && (
            <div className="space-y-1.5">
              <Label htmlFor="resolve-note">{videoRemoval ? 'Reason shown to the owner' : 'Note (optional)'}</Label>
              <Input id="resolve-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={removing ? 'bg-destructive text-white hover:bg-destructive/90' : undefined}
              disabled={busy || (videoRemoval && note.trim().length < 3)}
              onClick={(e) => {
                e.preventDefault()
                void confirm()
              }}
            >
              {busy && <Spinner />} {!removing ? 'Dismiss' : videoRemoval ? 'Remove video' : 'Delete comment'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
