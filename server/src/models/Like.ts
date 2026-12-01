import { Schema, model } from 'mongoose';

/** One row per (user, video) the user liked; Video.likes counts them. */
const likeSchema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        video: { type: Schema.Types.ObjectId, ref: 'Video', required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
likeSchema.index({ user: 1, video: 1 }, { unique: true });
likeSchema.index({ user: 1, createdAt: -1, _id: -1 });
likeSchema.index({ video: 1 });

export const Like = model('Like', likeSchema, 'likes');
