import { REPORT_KINDS, REPORT_REASONS, REPORT_RESOLUTIONS, REPORT_STATUSES } from '@reelstack/shared';
import { type InferSchemaType, Schema, type Types, model } from 'mongoose';

/**
 * One user's report on a video or a comment. Moderators handle all open
 * reports on the same item together (a "case").
 */
const reportSchema = new Schema(
    {
        kind: { type: String, enum: REPORT_KINDS, required: true },
        /** The video or comment reported. */
        target: { type: Schema.Types.ObjectId, required: true },
        /** The video itself, or the video the comment is on (for cleanup and previews). */
        video: { type: Schema.Types.ObjectId, ref: 'Video', required: true },
        /** Who posted the reported item. */
        targetOwner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        reason: { type: String, enum: REPORT_REASONS, required: true },
        details: { type: String, default: '', maxlength: 500 },
        status: { type: String, enum: REPORT_STATUSES, default: 'open' },
        resolution: { type: String, enum: [...REPORT_RESOLUTIONS, null], default: null },
        resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        resolvedAt: { type: Date, default: null },
        note: { type: String, default: null, maxlength: 200 },
    },
    { timestamps: true, versionKey: false },
);
// One open report per user per item; reporting again after a decision is allowed.
reportSchema.index({ reporter: 1, kind: 1, target: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
reportSchema.index({ status: 1, kind: 1, target: 1 });
reportSchema.index({ video: 1 });

export type ReportFields = InferSchemaType<typeof reportSchema> & { _id: Types.ObjectId; createdAt: Date };
export const Report = model('Report', reportSchema, 'reports');
