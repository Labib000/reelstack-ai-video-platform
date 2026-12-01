/**
 * Everything other people attached to a video: removed with the video, so no
 * list points at something that no longer exists.
 */
import type { Types } from 'mongoose';

import { Comment } from '../models/Comment.js';
import { Like } from '../models/Like.js';
import { Report } from '../models/Report.js';
import { WatchHistory } from '../models/WatchHistory.js';
import { WatchLater } from '../models/WatchLater.js';

export async function deleteVideoSocial(videoId: Types.ObjectId | string): Promise<void> {
    await Promise.all([
        Comment.deleteMany({ video: videoId }),
        Like.deleteMany({ video: videoId }),
        WatchLater.deleteMany({ video: videoId }),
        WatchHistory.deleteMany({ video: videoId }),
        Report.deleteMany({ video: videoId }),
    ]);
}
