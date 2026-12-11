// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SORTS, STATUSES } from "../config/types";
import type { Board } from "./board";
import { InvalidCursor } from "./database";
import { can, type Viewer } from "./identity";
import { PAGE_SIZE, QUERY_MAX, type PostDetail, type PostSummary } from "./posts";

/** The most comments `get_post` returns, oldest first. */
const MCP_COMMENTS = 100;

/** The largest request body /mcp reads. A tool call is a few hundred bytes. */
const MAX_BODY = 64 * 1024;

/** Who every MCP request is, whatever cookie or token it carries. */
const VIEWER: Viewer = { kind: "anonymous" };

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const result = (value: object): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value as Record<string, unknown>,
});
const failure = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true });

/**
 * The board's read-only MCP server, for one request. Every tool answers as the anonymous viewer,
 * whatever cookie or token the request carries: an agent sees exactly what a signed-out visitor
 * sees, and the same `can` checks decide it. `boardUrl` is the board's address (origin and base
 * path), which every link in the answers starts with.
 */
export function boardMcpServer(board: Board, boardUrl: string): McpServer {
  const { config, db } = board;
  const read = { viewerId: null, moderation: can(VIEWER, "admin") };
  const url = (id: number) => `${boardUrl}/posts/${id}`;
  const statusLabels = config.labels.statuses;
  const shape = (post: PostSummary | PostDetail) => ({
    id: post.id,
    title: post.title,
    ...("details" in post ? { details: post.details } : { excerpt: post.excerpt }),
    status: post.status,
    statusLabel: statusLabels[post.status],
    voteCount: post.voteCount,
    createdAt: post.createdAt,
    url: url(post.id),
    ...(post.imageCount ? { imageCount: post.imageCount } : {}),
    ...(post.commentCount ? { commentCount: post.commentCount } : {}),
    ...("details" in post && post.commentsLocked ? { commentsLocked: true } : {}),
    ...("images" in post && post.images
      ? {
          images: post.images.map((image) => ({
            url: `${boardUrl}${image.url}`,
            width: image.width,
            height: image.height,
          })),
        }
      : {}),
  });

  const server = new McpServer(
    { name: "cherami", version: "1" },
    {
      instructions: `${config.name}'s feedback board: requests and ideas, their votes and where each one stands. Read-only: it shows what any visitor to ${boardUrl} sees.`,
    },
  );

  server.registerTool(
    "list_posts",
    {
      title: "List posts",
      description:
        "One page of the board's posts: most votes first (top), most votes in the last 7 days (trending) or newest first (new), optionally one status or matching words. Each post has an excerpt of its details; get_post returns them in full. Pass nextCursor back as cursor for the next page.",
      inputSchema: {
        sort: z
          .enum(SORTS)
          .default("top")
          .describe(
            "top: most votes first. trending: most votes cast in the last 7 days first, then most votes in all. new: newest first.",
          ),
        status: z
          .enum(["all", ...STATUSES])
          .default("all")
          .describe("One status, or all."),
        query: z
          .string()
          .trim()
          .max(QUERY_MAX)
          .optional()
          .describe("Words to find in the title or details. A post matches when it has every word, in any case."),
        cursor: z.string().min(1).max(512).optional().describe("The previous page's nextCursor."),
      },
      annotations,
    },
    async ({ sort, status, query, cursor }) => {
      try {
        const page = await db.listPosts({
          ...read,
          sort,
          status: status === "all" ? null : status,
          query: query ?? null,
          cursor: cursor ?? null,
          limit: PAGE_SIZE,
          now: Date.now(),
        });
        return result({ posts: page.posts.map(shape), nextCursor: page.nextCursor });
      } catch (error) {
        if (error instanceof InvalidCursor)
          return failure("That cursor isn't from this board. Start again without one.");
        throw error;
      }
    },
  );

  server.registerTool(
    "get_post",
    {
      title: "Get a post",
      description:
        "One post by its id, with its full details, the addresses of its images, and its comments, oldest first, if the board has comments on.",
      inputSchema: { id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).describe("The post's id.") },
      annotations,
    },
    async ({ id }) => {
      const post = await db.getPost(id, read.viewerId, { includeHidden: read.moderation });
      if (!post) return failure(`Post ${id} not found.`);
      if (!db.comments) return result({ post: shape(post) });
      // Its visible comments, oldest first: never hidden ones, whatever the viewer.
      const page = await db.comments.list(id, { cursor: null, limit: MCP_COMMENTS, includeHidden: false });
      const comments = page.comments.map((comment) => ({
        author: comment.author.displayName,
        ...(board.auth?.isAdmin(comment.author) ? { admin: true } : {}),
        body: comment.body,
        createdAt: comment.createdAt,
      }));
      return result({ post: { ...shape(post), comments, ...(page.nextCursor ? { moreComments: true } : {}) } });
    },
  );

  server.registerTool(
    "board_info",
    {
      title: "About this board",
      description: "The board's name and address, its statuses with their names here, and how many posts each has.",
      inputSchema: {},
      annotations,
    },
    async () => {
      const { counts } = await db.listPosts({
        ...read,
        sort: "top",
        status: null,
        cursor: null,
        limit: 1,
        now: Date.now(),
      });
      return result({
        name: config.name,
        origin: new URL(boardUrl).origin,
        url: boardUrl,
        statuses: STATUSES.map((id) => ({ id, label: statusLabels[id], postCount: counts[id] })),
        postCount: counts.all,
      });
    },
  );

  return server;
}

const rpcError = (status: number, code: number, message: string, headers: HeadersInit = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers });

/** Answers one request to /mcp: stateless Streamable HTTP with JSON responses, one message per request. */
export async function handleMcp(request: Request, board: Board, boardUrl: string): Promise<Response> {
  if (!can(VIEWER, "read")) return rpcError(403, -32000, "This board can't be read.");
  // No server-sent streams and no sessions: each POST carries one message and gets its answer.
  if (request.method !== "POST") return rpcError(405, -32000, "Method not allowed.", { allow: "POST" });
  const text = await request.text();
  if (text.length > MAX_BODY) return rpcError(413, -32000, "Request too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return rpcError(400, -32700, "Parse error: invalid JSON.");
  }
  if (Array.isArray(body)) return rpcError(400, -32600, "Send one message per request; batches aren't supported.");

  // Without a session ID generator the transport is stateless.
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  const server = boardMcpServer(board, boardUrl);
  try {
    await server.connect(transport);
    return await transport.handleRequest(request, { parsedBody: body });
  } finally {
    await server.close();
  }
}
