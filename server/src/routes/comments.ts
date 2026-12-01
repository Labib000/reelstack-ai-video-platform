/**
 * Comments: reading works signed out (for videos the viewer can watch);
 * writing needs an account. One level of replies. Video.commentCount and
 * Comment.replyCount count what isn't deleted.
 *
 * Who may delete: the author, the video's owner (their own comment section),
 * and anyone with `comment:moderate` (audited).
 */
import {
    type CommentDTO,
    type CursorPage,
    type Role,
    can,
    createCommentSchema,
    cursorQuerySchema,
    editCommentSchema,
} from '@reelstack/shared';
import { type Request, type Response, Router } from 'express';
import { Types, isValidObjectId } from 'mongoose';

import type { Config } from '../config.js';
import { afterCursor, decodeCursor, pageOf } from '../lib/cursor.js';
import { perUserLimiter } from '../middleware/rateLimits.js';
import { optionalAuth, requireAuth } from '../middleware/requireAuth.js';
import { fieldErrors, parseOr422, sendValidationErrors } from '../middleware/validate.js';
import { audit } from '../models/AuditLog.js';
import { Comment, type CommentFields } from '../models/Comment.js';
import { User } from '../models/User.js';
import { Video, type VideoFields, toChannelDTO } from '../models/Video.js';
import { canWatch } from './playback.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

type Viewer = { id: string; role: Role } | null;
type VideoRef = Pick<VideoFields, '_id' | 'owner'>;

/** What the viewer may do with a comment on this video. */
function permissions(comment: CommentFields, video: VideoRef, viewer: Viewer) {
    const live = !comment.deletedAt;
    const isAuthor = !!viewer && comment.author.toString() === viewer.id;
    const isVideoOwner = !!viewer && video.owner.toString() === viewer.id;
    return {
        canEdit: live && isAuthor,
        canDelete: live && (isAuthor || isVideoOwner || can(viewer?.role, 'comment:moderate')),
        isAuthor,
        isVideoOwner,
    };
}

/** DTOs for a batch of comments on one video, loading every author in one query. */
async function toCommentDTOs(comments: CommentFields[], video: VideoRef, viewer: Viewer): Promise<CommentDTO[]> {
    const authorIds = [...new Set(comments.filter((c) => !c.deletedAt).map((c) => c.author.toString()))];
    const authors = authorIds.length ? await User.find({ _id: { $in: authorIds } }).select('name username avatarUrl').lean() : [];
    const byId = new Map(authors.map((a) => [a._id.toString(), toChannelDTO(a)]));
    return comments.map((c) => {
        const { canEdit, canDelete } = permissions(c, video, viewer);
        return {
            id: c._id.toString(),
            videoId: c.video.toString(),
            parentId: c.parent?.toString() ?? null,
            body: c.deletedAt ? '' : c.body,
            author: c.deletedAt ? null : (byId.get(c.author.toString()) ?? null),
            createdAt: c.createdAt.toISOString(),
            editedAt: c.editedAt?.toISOString() ?? null,
            deleted: !!c.deletedAt,
            replyCount: c.replyCount ?? 0,
            canEdit,
            canDelete,
        };
    });
}

export function createCommentsRouter(config: Config): Router {
    const router = Router();
    const viewerAuth = optionalAuth(config);
    const signedIn = requireAuth(config);
    const perMinute = perUserLimiter('comment-minute', 10, MINUTE_MS, (s) => `You're commenting too fast. Try again in ${s} seconds.`);
    const perDay = perUserLimiter('comment-day', 200, DAY_MS, () => 'You’ve reached today’s comment limit. Try again tomorrow.');
    const notFound = (res: Response, what = 'Video') => void res.status(404).json({ message: `${what} not found.` });
    const viewerOf = (req: Request): Viewer => req.user ?? null;

    /** A ready video the viewer can watch; anything else looks missing. */
    async function watchable(id: string, viewer: Viewer) {
        const video = isValidObjectId(id) ? await Video.findById(id).select('owner status visibility removedAt ownerSuspended').lean() : null;
        return video && video.status === 'ready' && canWatch(video, viewer) ? video : null;
    }

    /** A comment plus its video, both still visible to the viewer. */
    async function visibleComment(id: string, viewer: Viewer) {
        const comment = isValidObjectId(id) ? await Comment.findById(id).lean() : null;
        if (!comment || comment.authorSuspended) return null;
        const video = await watchable(comment.video.toString(), viewer);
        return video ? { comment, video } : null;
    }

    function cursorQuery(req: Request, res: Response) {
        const result = cursorQuerySchema.safeParse(req.query);
        if (!result.success) {
            sendValidationErrors(res, fieldErrors(result.error));
            return undefined;
        }
        return result.data;
    }

    /** Top-level comments, newest first. */
    router.get('/videos/:id/comments', viewerAuth, async (req, res) => {
        const q = cursorQuery(req, res);
        if (!q) return;
        const video = await watchable(req.params.id as string, viewerOf(req));
        if (!video) return notFound(res);
        const rows = await Comment.find({ video: video._id, parent: null, authorSuspended: false, ...afterCursor(decodeCursor(q.cursor)) })
            .sort({ createdAt: -1, _id: -1 })
            .limit(q.limit + 1)
            .lean();
        const { items, nextCursor } = pageOf(rows, q.limit, (c) => c.createdAt);
        const body: CursorPage<CommentDTO> = { items: await toCommentDTOs(items, video, viewerOf(req)), nextCursor };
        res.json(body);
    });

    /** Replies to one comment, oldest first (they read as a conversation). */
    router.get('/comments/:id/replies', viewerAuth, async (req, res) => {
        const q = cursorQuery(req, res);
        if (!q) return;
        const found = await visibleComment(req.params.id as string, viewerOf(req));
        if (!found) return notFound(res, 'Comment');
        const rows = await Comment.find({ parent: found.comment._id, authorSuspended: false, ...afterCursor(decodeCursor(q.cursor), 'createdAt', 1) })
            .sort({ createdAt: 1, _id: 1 })
            .limit(q.limit + 1)
            .lean();
        const { items, nextCursor } = pageOf(rows, q.limit, (c) => c.createdAt);
        const body: CursorPage<CommentDTO> = { items: await toCommentDTOs(items, found.video, viewerOf(req)), nextCursor };
        res.json(body);
    });

    router.post('/videos/:id/comments', signedIn, perMinute, perDay, async (req, res) => {
        const input = parseOr422(createCommentSchema, req.body, res);
        if (!input) return;
        const viewer = viewerOf(req)!;
        const video = await watchable(req.params.id as string, viewer);
        if (!video) return notFound(res);

        let parent: Types.ObjectId | null = null;
        if (input.parentId) {
            const target = await Comment.findOne({ _id: input.parentId, video: video._id, authorSuspended: false }).lean();
            if (!target) return notFound(res, 'Comment');
            // One level deep: a reply to a reply joins its top-level comment.
            parent = target.parent ?? target._id;
            const root = target.parent ? await Comment.findById(target.parent).select('deletedAt').lean() : target;
            if (!root || root.deletedAt) {
                sendValidationErrors(res, { parentId: 'That comment was deleted.' });
                return;
            }
        }

        const comment = await Comment.create({ video: video._id, author: new Types.ObjectId(viewer.id), parent, body: input.body });
        await Promise.all([
            Video.updateOne({ _id: video._id }, { $inc: { commentCount: 1 } }),
            parent ? Comment.updateOne({ _id: parent }, { $inc: { replyCount: 1 } }) : null,
        ]);
        const [dto] = await toCommentDTOs([comment.toObject() as CommentFields], video, viewer);
        res.status(201).json({ comment: dto });
    });

    router.patch('/comments/:id', signedIn, perMinute, async (req, res) => {
        const input = parseOr422(editCommentSchema, req.body, res);
        if (!input) return;
        const viewer = viewerOf(req)!;
        const found = await visibleComment(req.params.id as string, viewer);
        if (!found || found.comment.deletedAt) return notFound(res, 'Comment');
        if (!permissions(found.comment, found.video, viewer).canEdit) {
            res.status(403).json({ message: 'Only the author can edit a comment.' });
            return;
        }
        const updated = await Comment.findByIdAndUpdate(found.comment._id, { $set: { body: input.body, editedAt: new Date() } }, { returnDocument: 'after' }).lean();
        const [dto] = await toCommentDTOs([updated!], found.video, viewer);
        res.json({ comment: dto });
    });

    /**
     * A comment with replies becomes a tombstone so the thread stays readable;
     * otherwise it's removed. Removing the last reply under a tombstone removes
     * the tombstone too.
     */
    router.delete('/comments/:id', signedIn, async (req, res) => {
        const viewer = viewerOf(req)!;
        const found = await visibleComment(req.params.id as string, viewer);
        if (!found) return notFound(res, 'Comment');
        const { comment, video } = found;
        if (comment.deletedAt) return void res.status(204).end();
        const may = permissions(comment, video, viewer);
        if (!may.canDelete) {
            res.status(403).json({ message: 'You can’t delete this comment.' });
            return;
        }

        // Claim the delete first, so two requests can't both decrement.
        const claimed = await Comment.findOneAndUpdate(
            { _id: comment._id, deletedAt: null },
            { $set: { deletedAt: new Date(), body: '' } },
            { returnDocument: 'after' },
        ).lean();
        if (!claimed) return void res.status(204).end();

        await Video.updateOne({ _id: video._id, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
        if (!comment.parent && claimed.replyCount === 0) {
            await Comment.deleteOne({ _id: comment._id });
        } else if (comment.parent) {
            await Comment.deleteOne({ _id: comment._id });
            const parent = await Comment.findOneAndUpdate(
                { _id: comment.parent, replyCount: { $gt: 0 } },
                { $inc: { replyCount: -1 } },
                { returnDocument: 'after' },
            ).lean();
            if (parent?.deletedAt && parent.replyCount === 0) await Comment.deleteOne({ _id: parent._id });
        }

        if (!may.isAuthor && !may.isVideoOwner) {
            await audit(viewer.id, 'comment.deleted', comment.author.toString(), { excerpt: comment.body.slice(0, 120) }, video._id.toString());
        }
        res.status(204).end();
    });

    return router;
}
