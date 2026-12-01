import { CATEGORIES, type Category, type ChannelDTO, type VideoSummaryDTO } from '@reelstack/shared'

import { fetchFeed, fetchPopular } from '@/api/catalog'

/**
 * Shared lookups used by several pages. Pages that need one call use
 * `@/api/catalog` directly; this module holds the ones that combine calls.
 */

export { CATEGORIES }
export type { Category }

export const isCategory = (value: string | null | undefined): value is Category => (CATEGORIES as readonly string[]).includes(value ?? '')

/** Channels to suggest: the people behind popular and recent videos. */
export async function listChannels(): Promise<ChannelDTO[]> {
  const [popular, recent] = await Promise.all([fetchPopular(), fetchFeed({ limit: 48 })])
  return [...new Map([...popular, ...recent.items].map((v) => [v.channel.id, v.channel])).values()].filter((c) => c.id)
}

export interface Shelf {
  id: string
  title: string
  items: VideoSummaryDTO[]
}

/** One shelf per category that has videos, newest first (Home with no filter). */
export async function listCategoryShelves(): Promise<Shelf[]> {
  const pages = await Promise.all(CATEGORIES.map((category) => fetchFeed({ category, limit: 12 }).catch(() => ({ items: [] }))))
  return CATEGORIES.map((c, i) => ({ id: c, title: c, items: pages[i]!.items })).filter((s) => s.items.length > 0)
}
