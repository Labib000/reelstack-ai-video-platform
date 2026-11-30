import type { VideoSummaryDTO } from '@reelstack/shared'
import { FilmIcon, SearchIcon } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { LogoMark } from '@/components/brand/Logo'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { fetchSearch } from '@/api/catalog'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { formatDuration } from '@/lib/format'

import { AskPaletteContext } from './ask-palette-context'

const TRY = ['pagination', 'sourdough', 'golden hour', 'pricing']

/**
 * ⌘K / Ctrl+K: search ReelStack by title and description. Phase 5 adds
 * moments (what is said inside videos) once transcripts exist.
 */
export default function AskPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const debounced = useDebouncedValue(query, 200)
  const [results, setResults] = useState<{ q: string; videos: VideoSummaryDTO[] }>({ q: '', videos: [] })
  const navigate = useNavigate()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    let cancelled = false
    const q = debounced.trim()
    if (q.length < 2) return
    fetchSearch(q).then(
      (r) => !cancelled && setResults({ q, videos: r.items.slice(0, 6) }),
      () => !cancelled && setResults({ q, videos: [] }),
    )
    return () => {
      cancelled = true
    }
  }, [debounced])

  const go = (path: string) => {
    setOpen(false)
    setQuery('')
    navigate(path)
  }

  const value = useMemo(() => ({ open: () => setOpen(true) }), [])
  const hasQuery = query.trim().length > 0

  return (
    <AskPaletteContext value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="glass p-0 sm:top-[16%] sm:max-w-xl sm:translate-y-0" showCloseButton={false}>
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">Search videos by title and description.</DialogDescription>
          {/* The server ranks results, so cmdk's own filtering is off. */}
          <Command shouldFilter={false} className="bg-transparent">
            <CommandInput value={query} onValueChange={setQuery} placeholder="Search videos…" />
            <CommandList>
              {!hasQuery ? (
                <CommandGroup heading="Try searching">
                  {TRY.map((q) => (
                    <CommandItem key={q} value={q} onSelect={() => setQuery(q)}>
                      <SearchIcon />
                      {q}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : (
                <>
                  <CommandEmpty>
                    <LogoMark className="mx-auto mb-3 h-8 opacity-60" />
                    {results.q === query.trim() ? 'No videos match that.' : 'Searching…'}
                  </CommandEmpty>
                  {results.q === query.trim() && results.videos.length > 0 && (
                    <CommandGroup heading="Videos">
                      {results.videos.map((v) => (
                        <CommandItem key={v.id} value={`video-${v.id}`} onSelect={() => go(`/watch/${v.id}`)}>
                          <FilmIcon />
                          <span className="truncate">{v.title}</span>
                          <span className="ml-auto text-xs text-muted-foreground tabular-nums">{formatDuration(v.durationSec)}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                </>
              )}
            </CommandList>
          </Command>
          <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
            <button type="button" className="hover:text-foreground" onClick={() => query.trim().length >= 2 && go(`/explore?q=${encodeURIComponent(query.trim())}`)}>
              See all results in Explore
            </button>
            <span>
              <kbd className="rounded border px-1">↵</kbd> open · <kbd className="rounded border px-1">esc</kbd> close
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </AskPaletteContext>
  )
}
