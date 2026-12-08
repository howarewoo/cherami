// src/worker/database.ts
/** How far back Trending counts votes: 7 days, in milliseconds. */
const TRENDING_WINDOW = 6048e5;
var InvalidCursor = class extends Error {};
export { TRENDING_WINDOW as n, InvalidCursor as t };
