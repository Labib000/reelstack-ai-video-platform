import type { Category, ChannelPageDTO, CursorPage, SearchResultsDTO, VideoSummaryDTO } from '@reelstack/shared'

import { api } from './http'

type Items = { items: VideoSummaryDTO[] }
const clean = (params: object) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''))

export const fetchFeed = (q: { category?: Category; cursor?: string | null; limit?: number } = {}, signal?: AbortSignal) =>
  api.get<CursorPage<VideoSummaryDTO>>('/feed', { params: clean({ ...q, cursor: q.cursor ?? undefined }), signal }).then((r) => r.data)

export const fetchPopular = (category?: Category, signal?: AbortSignal) =>
  api.get<Items>('/feed/popular', { params: clean({ category }), signal }).then((r) => r.data.items)

export const fetchForYou = (signal?: AbortSignal) => api.get<CursorPage<VideoSummaryDTO>>('/feed/for-you', { params: { limit: 12 }, signal }).then((r) => r.data.items)

export const fetchChannel = (id: string, signal?: AbortSignal) => api.get<ChannelPageDTO>(`/channels/${id}`, { signal }).then((r) => r.data)

export const fetchChannelVideos = (id: string, cursor?: string | null, signal?: AbortSignal, limit?: number) =>
  api.get<CursorPage<VideoSummaryDTO>>(`/channels/${id}/videos`, { params: clean({ cursor: cursor ?? undefined, limit }), signal }).then((r) => r.data)

export const fetchSearch = (q: string, page = 1, signal?: AbortSignal) => api.get<SearchResultsDTO>('/search', { params: { q, page }, signal }).then((r) => r.data)

export const fetchRelated = (id: string, signal?: AbortSignal) => api.get<Items>(`/videos/${id}/related`, { signal }).then((r) => r.data.items)

export const fetchByIds = (ids: string[], signal?: AbortSignal) =>
  ids.length === 0 ? Promise.resolve([]) : api.get<Items>('/lookup', { params: { ids: ids.slice(0, 100).join(',') }, signal }).then((r) => r.data.items)

export const recordView = (id: string, token: string) => api.post<{ counted: boolean }>(`/videos/${id}/view`, { token }).then((r) => r.data.counted)
