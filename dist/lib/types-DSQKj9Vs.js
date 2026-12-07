// src/config/types.ts
/** The five fixed post statuses. Hosts rename them through `labels.statuses`. */
const STATUSES = [
	"open",
	"planned",
	"in_progress",
	"done",
	"declined"
];
const SORTS = ["top", "new"];
export { STATUSES as n, SORTS as t };
