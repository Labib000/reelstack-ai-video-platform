import { Schema, model } from 'mongoose';

/** A video the user saved for later. */
const watchLaterSchema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        video: { type: Schema.Types.ObjectId, ref: 'Video', required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
watchLaterSchema.index({ user: 1, video: 1 }, { unique: true });
watchLaterSchema.index({ user: 1, createdAt: -1, _id: -1 });
watchLaterSchema.index({ video: 1 });

export const WatchLater = model('WatchLater', watchLaterSchema, 'watchLater');
