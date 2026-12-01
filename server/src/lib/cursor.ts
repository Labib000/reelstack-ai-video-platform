/**
 * Opaque cursors for lists read newest first. A cursor is the sort key of the
 * last item sent, `(date, _id)`; `_id` breaks ties so two items with the same
 * timestamp are never skipped or repeated across pages.
 */
import { Types, isValidObjectId } from 'mongoose';

export interface CursorKey {
    at: Date;
    id: Types.ObjectId;
}

export function encodeCursor(at: Date, id: Types.ObjectId | string): string {
    return Buffer.from(`${at.getTime()}|${id.toString()}`).toString('base64url');
}

/** Null for a missing or malformed cursor (start from the top). */
export function decodeCursor(cursor: string | undefined): CursorKey | null {
    if (!cursor) return null;
    const [ms, id] = Buffer.from(cursor, 'base64url').toString().split('|');
    const time = Number(ms);
    if (!id || !isValidObjectId(id) || !Number.isSafeInteger(time)) return null;
    return { at: new Date(time), id: new Types.ObjectId(id) };
}

/**
 * The filter for "after this cursor" on a `{ [field]: -1, _id: -1 }` sort, or
 * on `{ [field]: 1, _id: 1 }` with `order` 1 (oldest first).
 */
export function afterCursor(cursor: CursorKey | null, field = 'createdAt', order: 1 | -1 = -1): Record<string, unknown> {
    if (!cursor) return {};
    const op = order === 1 ? '$gt' : '$lt';
    return { $or: [{ [field]: { [op]: cursor.at } }, { [field]: cursor.at, _id: { [op]: cursor.id } }] };
}

/**
 * Fetch `limit + 1` rows, then call this: it trims the extra row and makes the
 * next cursor only when there really is a next page.
 */
export function pageOf<T extends { _id: Types.ObjectId }>(rows: T[], limit: number, dateOf: (row: T) => Date) {
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? encodeCursor(dateOf(last), last._id) : null };
}
