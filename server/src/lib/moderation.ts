/**
 * Actions shared by the comment routes, the admin video routes and the
 * report queue, so every path counts, audits and closes reports the same way.
 */
import type { ReportKind, ReportResolution } from '@reelstack/shared';
import { Types } from 'mongoose';

import { audit } from '../models/AuditLog.js';
import { Comment, type CommentFields } from '../models/Comment.js';
import { Report } from '../models/Report.js';
import { Video } from '../models/Video.js';

const oid = (id: Types.ObjectId | string) => (typeof id === 'string' ? new Types.ObjectId(id) : id);

/** Closes every open report on an item. Returns how many were closed. */
export async function resolveReports(
    kind: ReportKind,
    target: Types.ObjectId | string,
    resolution: ReportResolution,
    actorId: string | null,
    note: string | null = null,
): Promise<number> {
    const { modifiedCount } = await Report.updateMany(
        { kind, target: oid(target), status: 'open' },
        { $set: { status: 'resolved', resolution, resolvedBy: actorId ? oid(actorId) : null, resolvedAt: new Date(), note } },
    );
    return modifiedCount;
}

/**
 * Soft remove: hidden from everyone but the owner, who sees the reason.
 * Closes the video's open reports as removed. False if it was already removed.
 */
export async function removeVideo(
    video: { _id: Types.ObjectId; owner: Types.ObjectId },
    actorId: string,
    reason: string,
    meta: Record<string, string> = {},
): Promise<boolean> {
    const { modifiedCount } = await Video.updateOne(
        { _id: video._id, removedAt: null },
        { $set: { removedAt: new Date(), removedBy: oid(actorId), removedReason: reason } },
    );
    await resolveReports('video', video._id, 'removed', actorId, reason);
    if (modifiedCount === 0) return false;
    await audit(actorId, 'video.removed', video.owner.toString(), { reason, ...meta }, video._id.toString());
    return true;
}

/**
 * Deletes a comment. One with replies becomes a tombstone so the thread stays
 * readable; otherwise it's removed, and removing the last reply under a
 * tombstone removes the tombstone too. Open reports on it close as "gone"
 * (unless the caller already closed them). False if someone else got there first.
 */
export async function deleteComment(comment: CommentFields, actorId: string, options: { audit: boolean; meta?: Record<string, string> }): Promise<boolean> {
    // Claim the delete first, so two requests can't both decrement.
    const claimed = await Comment.findOneAndUpdate({ _id: comment._id, deletedAt: null }, { $set: { deletedAt: new Date(), body: '' } }, { returnDocument: 'after' }).lean();
    if (!claimed) return false;

    await Video.updateOne({ _id: comment.video, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
    if (!comment.parent && claimed.replyCount === 0) {
        await Comment.deleteOne({ _id: comment._id });
    } else if (comment.parent) {
        await Comment.deleteOne({ _id: comment._id });
        const parent = await Comment.findOneAndUpdate({ _id: comment.parent, replyCount: { $gt: 0 } }, { $inc: { replyCount: -1 } }, { returnDocument: 'after' }).lean();
        if (parent?.deletedAt && parent.replyCount === 0) await Comment.deleteOne({ _id: parent._id });
    }
    await resolveReports('comment', comment._id, 'gone', null);

    if (options.audit) {
        await audit(actorId, 'comment.deleted', comment.author.toString(), { excerpt: comment.body.slice(0, 120), ...options.meta }, comment.video.toString());
    }
    return true;
}
