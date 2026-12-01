import type { CommentDTO, CursorPage } from '@reelstack/shared'

import { api } from './http'

type Page = { cursor?: string | null; limit?: number }
const params = ({ cursor, limit }: Page = {}) => ({ ...(cursor && { cursor }), ...(limit && { limit }) })

export const fetchComments = (videoId: string, page: Page, signal?: AbortSignal) =>
  api.get<CursorPage<CommentDTO>>(`/videos/${videoId}/comments`, { params: params(page), signal }).then((r) => r.data)

export const fetchReplies = (commentId: string, page: Page, signal?: AbortSignal) =>
  api.get<CursorPage<CommentDTO>>(`/comments/${commentId}/replies`, { params: params(page), signal }).then((r) => r.data)

export const postComment = (videoId: string, body: string, parentId?: string) =>
  api.post<{ comment: CommentDTO }>(`/videos/${videoId}/comments`, { body, parentId }).then((r) => r.data.comment)

export const editComment = (id: string, body: string) => api.patch<{ comment: CommentDTO }>(`/comments/${id}`, { body }).then((r) => r.data.comment)

export const deleteComment = (id: string) => api.delete(`/comments/${id}`).then(() => undefined)
