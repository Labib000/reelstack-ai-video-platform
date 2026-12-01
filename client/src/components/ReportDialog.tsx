import { REPORT_DETAILS_MAX, REPORT_REASONS, REPORT_REASON_LABELS, type ReportKind, type ReportReason } from '@reelstack/shared'
import { CheckCircle2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { apiError } from '@/api/http'
import { sendReport } from '@/api/reports'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { reportFormErrors } from '@/lib/report-form'
import { cn } from '@/lib/utils'

/**
 * Report a video or a comment: pick a reason, optionally explain. Mounted
 * only while open, so every report starts with a fresh form.
 */
export default function ReportDialog({ kind, targetId, onClose }: { kind: ReportKind; targetId: string; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | ''>('')
  const [details, setDetails] = useState('')
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<'sent' | 'already' | null>(null)

  const errors = reportFormErrors({ kind, targetId, reason: reason as ReportReason, details })
  const shown = tried ? errors : {}

  const submit = async () => {
    setTried(true)
    if (Object.keys(errors).length > 0 || sending) return
    setSending(true)
    try {
      const result = await sendReport({ kind, targetId, reason: reason as ReportReason, details })
      setDone(result.alreadyReported ? 'already' : 'sent')
    } catch (error) {
      toast.error(apiError(error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {done ? (
          <>
            <DialogHeader className="items-center text-center">
              <CheckCircle2Icon className="size-10 text-green-600 dark:text-green-400" />
              <DialogTitle>{done === 'sent' ? 'Thanks for letting us know' : 'Already reported'}</DialogTitle>
              <DialogDescription>
                {done === 'sent' ? 'A moderator will review it. We don’t share who reported it.' : 'You’ve already reported this. A moderator will look at it soon.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button className="w-full rounded-full" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Report {kind === 'video' ? 'video' : 'comment'}</DialogTitle>
              <DialogDescription>What’s wrong with this {kind}? Moderators review every report.</DialogDescription>
            </DialogHeader>

            <fieldset aria-invalid={!!shown.reason} aria-describedby={shown.reason ? 'report-reason-error' : undefined}>
              <legend className="sr-only">Reason</legend>
              <div className="grid gap-1.5">
                {REPORT_REASONS.map((r) => (
                  <label
                    key={r}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-xl border border-border px-3 py-2.5 text-sm transition-colors hover:bg-accent/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                      reason === r && 'border-primary bg-primary/10',
                    )}
                  >
                    <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-primary" />
                    {REPORT_REASON_LABELS[r]}
                  </label>
                ))}
              </div>
              {shown.reason && (
                <p id="report-reason-error" role="alert" className="mt-2 text-sm text-destructive-foreground">
                  {shown.reason}
                </p>
              )}
            </fieldset>

            <div className="space-y-1.5">
              <Label htmlFor="report-details">
                Details <span className="font-normal text-muted-foreground">{reason === 'other' ? '(required)' : '(optional)'}</span>
              </Label>
              <Textarea
                id="report-details"
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder={reason === 'copyright' ? 'Which work is yours, and where does it appear?' : 'Anything that helps a moderator decide'}
                aria-invalid={!!shown.details}
                aria-describedby="report-details-hint"
                rows={3}
              />
              <p id="report-details-hint" className={cn('flex justify-between text-xs', shown.details ? 'text-destructive-foreground' : 'text-muted-foreground')}>
                <span role={shown.details ? 'alert' : undefined}>{shown.details ?? ''}</span>
                <span className="tabular-nums">
                  {details.length}/{REPORT_DETAILS_MAX}
                </span>
              </p>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" className="rounded-full" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" className="rounded-full" disabled={sending}>
                {sending && <Spinner />} Send report
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
