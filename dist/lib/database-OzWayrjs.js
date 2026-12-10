// src/worker/database.ts
/** An unattached upload is deleted after an hour. */
const IMAGE_UPLOAD_TTL = 36e5;
/** A removed image can be put back for 20 seconds (the Undo toast shows for 6). */
const IMAGE_UNDO_WINDOW = 2e4;
/** A removed image's file is deleted by the first prune 30 seconds or more after it was removed. */
const IMAGE_DELETE_AFTER = 3e4;
/** A claimed file whose delete didn't finish is claimed again after 10 minutes. */
const IMAGE_CLAIM_RETRY = 6e5;
/** `createPost` was given an image that isn't the author's own unattached, live upload. */
var InvalidImages = class extends Error {};
/** How far back Trending counts votes: 7 days, in milliseconds. */
const TRENDING_WINDOW = 6048e5;
var InvalidCursor = class extends Error {};
export { InvalidCursor as a, IMAGE_UPLOAD_TTL as i, IMAGE_DELETE_AFTER as n, InvalidImages as o, IMAGE_UNDO_WINDOW as r, TRENDING_WINDOW as s, IMAGE_CLAIM_RETRY as t };
