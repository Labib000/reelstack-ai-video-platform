import { CATEGORIES, type Category } from '@reelstack/shared'

import { INTEREST_ICONS } from '@/components/auth/interest-icons'
import { cn } from '@/lib/utils'

/** One topic per video: the same list people pick their interests from. */
export default function CategoryPicker({
  value,
  onChange,
  disabled,
  invalid,
}: {
  value: Category | null
  onChange: (c: Category) => void
  disabled?: boolean
  invalid?: boolean
}) {
  return (
    <fieldset className="grid gap-2" disabled={disabled} aria-invalid={invalid}>
      <legend className="mb-2 text-sm font-medium">Category</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CATEGORIES.map((c) => {
          const Icon = INTEREST_ICONS[c]
          const on = value === c
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(c)}
              className={cn(
                'flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
                on ? 'border-primary bg-primary/10' : 'hover:bg-accent',
                invalid && !on && 'border-destructive/50',
              )}
            >
              <Icon className={cn('size-4 shrink-0', on ? 'text-brand' : 'text-muted-foreground')} />
              <span className="leading-tight">{c}</span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
