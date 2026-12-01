import {
    type AdminVideoDTO,
    CATEGORIES,
    type Category,
    type ChannelDTO,
    type OwnVideoDTO,
    VIDEO_STATUSES,
    VISIBILITIES,
    type VideoStatus,
    type VideoSummaryDTO,
    type Visibility,
} from '@reelstack/shared';
import type { Storage } from '../lib/storage.js';
import { User } from './User.js';
import { type InferSchemaType, Schema, type Types, model } from 'mongoose';

const videoSchema = new Schema(
    {
        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        title: { type: String, required: true, trim: true, maxlength: 120 },
        description: { type: String, default: '', maxlength: 5000 },
        visibility: { type: String, enum: VISIBILITIES, default: 'public' },
        /** One of the signup interests. Null on videos from before categories. */
        category: { type: String, enum: [...CATEGORIES, null], default: null },
        status: { type: String, enum: VIDEO_STATUSES, default: 'uploading' },
        /** Plain-language reason processing failed. */
        error: { type: String, default: null },

        /** `uploads/{id}/source.{ext}`: the original file. */
        sourceKey: { type: String, required: true },
        /** Open S3 multipart upload; cleared once completed or aborted. */
        uploadId: { type: String, default: null },
        /** Bytes per multipart part (the client splits the file the same way). */
        partSize: { type: Number, required: true },
        sizeBytes: { type: Number, required: true },
        contentType: { type: String, required: true },
        originalName: { type: String, default: '' },

        // Filled in by the worker's ffprobe step.
        durationSec: { type: Number, default: null },
        width: { type: Number, default: null },
        height: { type: Number, default: null },
        videoCodec: { type: String, default: null },
        hasAudio: { type: Boolean, default: false },
        processedAt: { type: Date, default: null },

        // Filled in by the worker's transcode step.
        /** The run that owns this video's transcode; a newer run supersedes it. */
        transcodeRunId: { type: String, default: null },
        transcodeProgress: { type: Number, default: null },
        /** `hls/{id}/{runId}/`: playlists, one media file per quality, thumbnail. */
        hlsPrefix: { type: String, default: null },
        renditions: { type: [Number], default: [] },
        thumbnailKey: { type: String, default: null },

        // Moderation (soft remove: the owner still sees it, nobody else will).
        removedAt: { type: Date, default: null },
        removedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        removedReason: { type: String, default: null },
        /** Copied from the owner's ban, so public lists can skip suspended channels without a join. */
        ownerSuspended: { type: Boolean, default: false },

        views: { type: Number, default: 0 },
        likes: { type: Number, default: 0 },
        /** Comments and replies that aren't deleted. */
        commentCount: { type: Number, default: 0 },
    },
    { timestamps: true, versionKey: false },
);
videoSchema.index({ owner: 1, createdAt: -1 });
videoSchema.index({ status: 1, createdAt: -1 });
// Public lists: newest first, optionally per category, popular by views.
videoSchema.index({ status: 1, visibility: 1, removedAt: 1, ownerSuspended: 1, createdAt: -1, _id: -1 });
videoSchema.index({ status: 1, visibility: 1, removedAt: 1, ownerSuspended: 1, category: 1, createdAt: -1, _id: -1 });
videoSchema.index({ title: 'text', description: 'text' }, { weights: { title: 3, description: 1 }, name: 'video_text' });

export type VideoFields = InferSchemaType<typeof videoSchema> & { _id: Types.ObjectId; createdAt: Date };
export const Video = model('Video', videoSchema, 'videos');

/** Async because the thumbnail needs a signed URL. */
export async function toOwnVideoDTO(v: VideoFields, storage: Storage): Promise<OwnVideoDTO> {
    return {
        id: v._id.toString(),
        title: v.title,
        description: v.description ?? '',
        category: (v.category as Category | null) ?? null,
        visibility: v.visibility as Visibility,
        status: v.status as VideoStatus,
        error: v.error ?? null,
        sizeBytes: v.sizeBytes,
        durationSec: v.durationSec ?? null,
        width: v.width ?? null,
        height: v.height ?? null,
        createdAt: v.createdAt.toISOString(),
        processedAt: v.processedAt?.toISOString() ?? null,
        transcodeProgress: v.transcodeProgress ?? null,
        renditions: v.renditions ?? [],
        thumbnailUrl: v.thumbnailKey ? await storage.signStable(v.thumbnailKey) : null,
        removedAt: v.removedAt?.toISOString() ?? null,
        removedReason: v.removedReason ?? null,
    };
}

type PopulatedOwner = { _id: Types.ObjectId; name: string; username?: string | null } | null;

export async function toAdminVideoDTO(v: Omit<VideoFields, 'owner'> & { owner: PopulatedOwner | Types.ObjectId }, storage: Storage): Promise<AdminVideoDTO> {
    const owner = v.owner && 'name' in v.owner ? v.owner : null;
    return {
        ...(await toOwnVideoDTO(v as unknown as VideoFields, storage)),
        owner: owner ? { id: owner._id.toString(), name: owner.name, username: owner.username ?? null } : null,
    };
}

/**
 * What every public list shows: finished, public, not taken down, and not from
 * a suspended account. Unlisted videos still open by link (see canWatch).
 */
export const LISTABLE = { status: 'ready', visibility: 'public', removedAt: null, ownerSuspended: false } as const;

export type ChannelOwner = { _id: Types.ObjectId; name: string; username?: string | null; avatarUrl?: string | null };

export function toChannelDTO(owner: ChannelOwner): ChannelDTO {
    const id = owner._id.toString();
    return { id, name: owner.name, handle: owner.username ? `@${owner.username}` : '', avatarUrl: owner.avatarUrl ?? null };
}

/** A channel for a deleted account, so a list never breaks on a missing owner. */
export const UNKNOWN_CHANNEL: ChannelDTO = { id: '', name: 'Unknown channel', handle: '', avatarUrl: null };

/** Card-sized summaries, loading every owner in one query. */
export async function toSummaryDTOs(videos: VideoFields[], storage: Storage): Promise<VideoSummaryDTO[]> {
    const ownerIds = [...new Set(videos.map((v) => v.owner.toString()))];
    const owners = ownerIds.length ? await User.find({ _id: { $in: ownerIds } }).select('name username avatarUrl').lean() : [];
    const byId = new Map(owners.map((o) => [o._id.toString(), toChannelDTO(o)]));
    return Promise.all(
        videos.map(async (v) => ({
            id: v._id.toString(),
            title: v.title,
            durationSec: v.durationSec ?? 0,
            views: v.views ?? 0,
            createdAt: v.createdAt.toISOString(),
            category: (v.category as Category | null) ?? null,
            status: v.status as VideoStatus,
            visibility: v.visibility as Visibility,
            thumbnailUrl: v.thumbnailKey ? await storage.signStable(v.thumbnailKey) : null,
            channel: byId.get(v.owner.toString()) ?? UNKNOWN_CHANNEL,
            summary: null,
        })),
    );
}

/** File extension for the stored source, from the original name (falls back to the MIME subtype). */
export function sourceExtension(fileName: string, contentType: string): string {
    const fromName = /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1];
    const fromType = contentType.split('/')[1]?.replace(/^x-/, '').replace(/[^a-z0-9]/gi, '');
    return (fromName ?? fromType ?? 'bin').toLowerCase();
}
