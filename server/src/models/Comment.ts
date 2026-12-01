import { type InferSchemaType, Schema, type Types, model } from 'mongoose';

import { COMMENT_MAX } from '@reelstack/shared';

/**
 * A comment on a video, or a reply to one (one level deep: `parent` is always
 * a top-level comment). A deleted comment that still has replies stays as a
 * tombstone (`deletedAt`, empty body) so the thread keeps its shape.
 */
const commentSchema = new Schema(
    {
        video: { type: Schema.Types.ObjectId, ref: 'Video', required: true },
        author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        parent: { type: Schema.Types.ObjectId, ref: 'Comment', default: null },
        body: { type: String, default: '', maxlength: COMMENT_MAX },
        replyCount: { type: Number, default: 0 },
        editedAt: { type: Date, default: null },
        deletedAt: { type: Date, default: null },
        /** Copied from the author's ban, so lists can skip their comments without a join. */
        authorSuspended: { type: Boolean, default: false },
    },
    { timestamps: true, versionKey: false },
);
// Top-level comments under a video, newest first.
commentSchema.index({ video: 1, parent: 1, createdAt: -1, _id: -1 });
// Replies under a comment, oldest first.
commentSchema.index({ parent: 1, createdAt: 1, _id: 1 });
commentSchema.index({ author: 1 });

export type CommentFields = InferSchemaType<typeof commentSchema> & { _id: Types.ObjectId; createdAt: Date };
export const Comment = model('Comment', commentSchema, 'comments');
