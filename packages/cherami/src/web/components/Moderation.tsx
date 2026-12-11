// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Menu } from "@base-ui/react/menu";
import { useCallback, type MouseEvent } from "react";
import { STATUSES, type Labels, type Status } from "../../config/types";
import { ApiError, moderate, setImageRemoved, type ModerationChange, type PostDetail, type PostSummary } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { fill, formatDate } from "../format";
import { Check, Eye, EyeOff, Lock, More, Pencil, Unlock } from "./icons";

/** What the admin controls need to know about a post: a list row or the post page's post. */
export type ModeratedPost = Pick<PostSummary, "id" | "title" | "status" | "hidden" | "moderation"> & {
  history?: PostDetail["history"];
};

/**
 * Sends an admin's change. Answers the post as the server now has it, or null when it wasn't
 * saved: a 401 ends the session, a 403 means the viewer isn't an admin any more (the controls go
 * away with a notice), anything else says the change couldn't be saved.
 */
export function useModerate() {
  const send = useAdminRequest();
  return useCallback((id: number, change: ModerationChange) => send(() => moderate(id, change)), [send]);
}

/** Removes one of a post's images (or, with `removed: false`, undoes that), as `useModerate` sends a change. */
export function useImageRemoval() {
  const send = useAdminRequest();
  return useCallback(
    (postId: number, imageId: string, removed: boolean) => send(() => setImageRemoved(postId, imageId, removed)),
    [send],
  );
}

function useAdminRequest() {
  const { labels } = useConfig();
  const auth = useAuth();
  return useCallback(
    async (request: () => Promise<PostDetail>): Promise<PostDetail | null> => {
      try {
        return await request();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) auth.sessionEnded();
        else if (error instanceof ApiError && error.status === 403) auth.adminRefused();
        else auth.toast(labels.moderationFailed);
        return null;
      }
    },
    [auth, labels],
  );
}

/** "Set to Planned by Rae T. on Nov 12. Hidden by Jules M. on Dec 5." */
export function recordText(labels: Labels, post: ModeratedPost, { edited = false } = {}) {
  const parts: string[] = [];
  const status = post.moderation?.status;
  const name = labels.statuses[post.status];
  parts.push(
    status
      ? fill(labels.recordStatus, { status: name, name: status.by.displayName, date: formatDate(status.at) })
      : fill(labels.recordOpen, { status: name }),
  );
  const visibility = post.moderation?.visibility;
  if (visibility) {
    const template = visibility.kind === "hidden" ? labels.recordHidden : labels.recordUnhidden;
    parts.push(fill(template, { name: visibility.by.displayName, date: formatDate(visibility.at) }));
  }
  const edit = edited ? post.history?.find((event) => event.kind === "edited") : undefined;
  if (edit) parts.push(fill(labels.recordEdited, { name: edit.by.displayName, date: formatDate(edit.at) }));
  const removal = edited ? post.history?.find((event) => event.kind === "image_removed") : undefined;
  if (removal) {
    parts.push(fill(labels.recordImageRemoved, { name: removal.by.displayName, date: formatDate(removal.at) }));
  }
  return parts.join(" ");
}

export function ModerationRecord({ post, edited = false }: { post: ModeratedPost; edited?: boolean }) {
  const { labels } = useConfig();
  return <p data-ca="moderation-record">{recordText(labels, post, { edited })}</p>;
}

export function HiddenBadge() {
  const { labels } = useConfig();
  return (
    <span data-ca="hidden-badge">
      <EyeOff />
      {labels.hidden}
    </span>
  );
}

/**
 * The admin's More (⋯) menu for one post: its status (applied at once), Edit post…, Hide or
 * Unhide, and who last changed it. Rendered only for admins; the server checks every action.
 */
export function PostMenu(props: {
  post: ModeratedPost;
  onStatus: (status: Status) => void;
  onEdit: () => void;
  onHidden: (hidden: boolean) => void;
  /**
   * On the board, the record is the menu's last item and opens the post page (where the full
   * record shows), so keyboard and screen-reader users reach it like any other item. The post
   * page shows the record itself, so its menu leaves it out.
   */
  openPost?: { href: string; navigate: (href: string) => void };
  /** On the post page of a board with comments on: Lock comments, or Unlock comments. */
  comments?: { locked: boolean; onLock: (locked: boolean) => void };
}) {
  const { labels } = useConfig();
  const { post } = props;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className="ca-row-action"
        aria-label={fill(labels.moreFor, { title: post.title })}
        title={fill(labels.moreFor, { title: post.title })}
      >
        <More />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="ca-menu-positioner" align="end" sideOffset={4}>
          <Menu.Popup data-ca="admin-menu">
            <Menu.Group>
              <Menu.GroupLabel className="ca-menu-label">{labels.statusPrefix}</Menu.GroupLabel>
              <Menu.RadioGroup
                value={post.status}
                onValueChange={(value: Status) => {
                  if (value !== post.status) props.onStatus(value);
                }}
              >
                {STATUSES.map((status) => (
                  <Menu.RadioItem key={status} value={status} closeOnClick data-ca="admin-menu-item">
                    <span>
                      <Menu.RadioItemIndicator render={<Check />} />
                    </span>
                    {labels.statuses[status]}
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator className="ca-menu-separator" />
            <Menu.Item data-ca="admin-menu-item" onClick={props.onEdit}>
              <Pencil />
              {labels.editPostAction}
            </Menu.Item>
            <Menu.Item data-ca="admin-menu-item" onClick={() => props.onHidden(!post.hidden)}>
              {post.hidden ? <Eye /> : <EyeOff />}
              {post.hidden ? labels.unhidePost : labels.hidePost}
            </Menu.Item>
            {props.comments ? (
              <Menu.Item data-ca="admin-menu-item" onClick={() => props.comments?.onLock(!props.comments.locked)}>
                {props.comments.locked ? <Unlock /> : <Lock />}
                {props.comments.locked ? labels.unlockComments : labels.lockComments}
              </Menu.Item>
            ) : null}
            {props.openPost ? (
              <>
                <Menu.Separator className="ca-menu-separator" />
                <RecordItem post={post} {...props.openPost} />
              </>
            ) : null}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** The record as a menu item that opens the post page; a plain click stays in the app. */
function RecordItem(props: { post: ModeratedPost; href: string; navigate: (href: string) => void }) {
  const { labels } = useConfig();
  return (
    <Menu.LinkItem
      href={props.href}
      data-ca="moderation-record"
      closeOnClick
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        props.navigate(props.href);
      }}
    >
      {recordText(labels, props.post)}
    </Menu.LinkItem>
  );
}
