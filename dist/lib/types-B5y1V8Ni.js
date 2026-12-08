// src/config/types.ts
/** The five fixed post statuses. Hosts rename them through `labels.statuses`. */
const STATUSES = [
	"open",
	"planned",
	"in_progress",
	"done",
	"declined"
];
/** Top: most votes. Trending: most votes in the last 7 days. New: newest first. */
const SORTS = [
	"top",
	"trending",
	"new"
];
export { STATUSES as n, SORTS as t };
