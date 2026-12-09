// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { Status } from "../../config/types";
import { useConfig } from "../config-context";
import { votesWord } from "../format";

export function StatusBadge({ status }: { status: Status }) {
  const { labels } = useConfig();
  return (
    <span data-ca="status-badge" data-status={status}>
      <span className="ca-visually-hidden">{labels.statusPrefix}: </span>
      {labels.statuses[status]}
    </span>
  );
}

/** Read-only vote count. Posting and voting (#2) turn it into the vote control. */
export function VoteCount({ count, size = "box" }: { count: number; size?: "box" | "inline" }) {
  const { labels } = useConfig();
  return (
    <span data-ca="vote-count" data-size={size}>
      <b>{count}</b> <span>{votesWord(labels, count)}</span>
    </span>
  );
}
