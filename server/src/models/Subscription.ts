import { Schema, model } from 'mongoose';

/** `subscriber` follows `channel` (both users); User.subscriberCount counts these per channel. */
const subscriptionSchema = new Schema(
    {
        subscriber: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        channel: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
subscriptionSchema.index({ subscriber: 1, channel: 1 }, { unique: true });
subscriptionSchema.index({ subscriber: 1, createdAt: -1, _id: -1 });

export const Subscription = model('Subscription', subscriptionSchema, 'subscriptions');
