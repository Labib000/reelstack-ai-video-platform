import { z } from 'zod';

import type { ChannelDTO } from './video.js';

/**
 * Comments (Phase 4c): top-level comments under a video, each with one level
 * of replies. Bodies are plain text; the client renders them as text.
 */

export const COMMENT_MAX = 2000;

/** Trimmed, with control characters (other than newlines and tabs) removed and blank-line runs squeezed. */
const commentBody = z
    .string()
    .transform((s) =>
        s
            .replace(/\r\n?/g, '\n')
            .replace(/(?![\n\t])\p{Cc}/gu, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim(),
    )
    .pipe(z.string().min(1, 'Write something first').max(COMMENT_MAX, `Keep it under ${COMMENT_MAX} characters`));

/** POST /api/videos/:id/comments */
export const createCommentSchema = z.object({
    body: commentBody,
    /** Reply to this comment. Replying to a reply attaches to its top-level comment. */
    parentId: z.string().regex(/^[0-9a-f]{24}$/i, 'Unknown comment').optional(),
});
export type CreateCommentInput = z.input<typeof createCommentSchema>;

/** PATCH /api/comments/:id */
export const editCommentSchema = z.object({ body: commentBody });

export interface CommentDTO {
    id: string;
    videoId: string;
    /** Null for a top-level comment. */
    parentId: string | null;
    /** Empty when deleted. */
    body: string;
    /** Null when deleted or the account is gone. */
    author: ChannelDTO | null;
    createdAt: string;
    editedAt: string | null;
    /** Deleted but kept because it has replies. */
    deleted: boolean;
    replyCount: number;
    canEdit: boolean;
    canDelete: boolean;
}
