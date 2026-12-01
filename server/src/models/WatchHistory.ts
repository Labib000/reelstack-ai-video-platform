import { Schema, model } from 'mongoose';

/**
 * One row per video the user has watched: rewatching moves it to the top
 * (watchedAt) and updates where they stopped (progressSec).
 */
const watchHistorySchema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        video: { type: Schema.Types.ObjectId, ref: 'Video', required: true },
        watchedAt: { type: Date, required: true },
        progressSec: { type: Number, default: 0 },
    },
    { versionKey: false },
);
watchHistorySchema.index({ user: 1, video: 1 }, { unique: true });
watchHistorySchema.index({ user: 1, watchedAt: -1, _id: -1 });
watchHistorySchema.index({ video: 1 });

export const WatchHistory = model('WatchHistory', watchHistorySchema, 'watchHistory');
