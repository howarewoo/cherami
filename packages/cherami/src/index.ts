// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The `cherami` package: the board Worker factory, the platform-neutral handler, the adapters and
// their built-in defaults. It runs on any platform with web-standard Request and Response; Node-only
// code lives in `cherami/node`. `cherami/config` (defineConfig), `cherami/host` (the host's token
// helper) and `cherami/testing` (the database and file storage adapter contract suites) are separate entry points.
export { createWorker } from "./worker/factory";
export { createHandler } from "./worker/handler";
export type { BoardHandler, RequestContext } from "./worker/handler";
export type { Adapters, Assets, BoardInputs, Env } from "./worker/board";
export { InvalidHandoff, SignInUnavailable } from "./worker/auth";
export type { AuthAdapter, Handoff, Launch, VerifiedUser } from "./worker/auth";
export { jwtAuth } from "./worker/handoff";
export type { JwtAuthOptions } from "./worker/handoff";
export {
  IMAGE_DELETE_AFTER,
  IMAGE_UNDO_WINDOW,
  IMAGE_UPLOAD_TTL,
  InvalidCursor,
  InvalidImages,
  TIMELINE_EVENTS_MAX,
  TRENDING_WINDOW,
} from "./worker/database";
export { PUBLIC_EVENT_KINDS } from "./worker/posts";
export type {
  CommentPostState,
  CommentRecord,
  CommentRecords,
  Database,
  ImageRecord,
  ImageRecords,
  NewImage,
  PostQuery,
  SessionRecord,
  TimelineEventRecord,
} from "./worker/database";
export { r2Storage } from "./worker/storage";
export type { FileStorage, StoredFile } from "./worker/storage";
export { d1Database } from "./worker/d1";
export { libsqlDatabase } from "./worker/libsql";
export type { LibsqlClient } from "./worker/libsql";
export { postgresDatabase } from "./worker/postgres";
export type { PostgresPool, PostgresQueryable } from "./worker/postgres";
export type {
  CommentPage,
  ModerationChange,
  ModerationEvent,
  PostDetail,
  PostImage,
  PostInput,
  PostComment,
  PostPage,
  PostSummary,
  TimelineEntry,
  TimelineEvent,
  TimelinePage,
} from "./worker/posts";
export type {
  BoardConfig,
  CheramiConfig,
  CommentsSetting,
  HostConfig,
  Labels,
  Sort,
  Status,
  WebhookConfig,
} from "./config/types";
