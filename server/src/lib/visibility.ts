/**
 * "Can this viewer see it?" for single items. Anything the viewer can't see
 * is treated as missing (404), so its existence doesn't leak.
 */
import type { Role } from '@reelstack/shared';
import { isValidObjectId } from 'mongoose';

import { Comment } from '../models/Comment.js';
import { Video } from '../models/Video.js';
import { canWatch } from '../routes/playback.js';

export type Viewer = { id: string; role: Role } | null;

/** A ready video the viewer can watch. */
export async function watchableVideo(id: string, viewer: Viewer) {
    const video = isValidObjectId(id) ? await Video.findById(id).select('owner title status visibility removedAt ownerSuspended').lean() : null;
    return video && video.status === 'ready' && canWatch(video, viewer) ? video : null;
}

/** A comment from an active account, on a video the viewer can watch. */
export async function visibleComment(id: string, viewer: Viewer) {
    const comment = isValidObjectId(id) ? await Comment.findById(id).lean() : null;
    if (!comment || comment.authorSuspended) return null;
    const video = await watchableVideo(comment.video.toString(), viewer);
    return video ? { comment, video } : null;
}
