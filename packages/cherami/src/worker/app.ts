import { Hono } from "hono";
import { SORTS, STATUSES, type Sort, type Status } from "../config/types";
import { loadBoard, type Board, type Env } from "./board";
import { renderShell } from "./html";
import { can, getViewer, type Viewer } from "./identity";
import { decodeCursor, getPost, listPosts } from "./posts";

const isSort = (value: string): value is Sort => (SORTS as readonly string[]).includes(value);
const isStatus = (value: string): value is Status => (STATUSES as readonly string[]).includes(value);

export const app = new Hono<{ Bindings: Env; Variables: { board: Board; viewer: Viewer } }>();

app.use(async (c, next) => {
  c.set("board", loadBoard(c.env, c.req.raw));
  c.set("viewer", getViewer(c.req.raw));
  await next();
});

app.use("/api/*", async (c, next) => {
  if (!can(c.get("viewer"), "read")) return c.json({ error: "forbidden" }, 403);
  await next();
});

app.get("/api/posts", async (c) => {
  const sort = c.req.query("sort") ?? "top";
  const status = c.req.query("status") ?? "all";
  const cursorParam = c.req.query("cursor");
  if (!isSort(sort)) return c.json({ error: "sort must be top or new" }, 400);
  if (status !== "all" && !isStatus(status)) return c.json({ error: "unknown status" }, 400);
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) return c.json({ error: "invalid cursor" }, 400);
  const page = await listPosts(c.get("board").db, {
    sort,
    status: status === "all" ? null : status,
    cursor,
  });
  return c.json(page, 200, { "cache-control": "no-store" });
});

app.get("/api/posts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id < 1) return c.json({ error: "not found" }, 404);
  const post = await getPost(c.get("board").db, id);
  if (!post) return c.json({ error: "not found" }, 404);
  return c.json({ post }, 200, { "cache-control": "no-store" });
});

app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

// Everything else is the prebuilt web app. Pages get the board's brand written into the shell.
app.all("*", async (c) => {
  const { assets, config } = c.get("board");
  let request = c.req.raw;
  if (c.req.header("accept")?.includes("text/html")) {
    // The shell's file never changes when the config does, so never answer a page with 304:
    // the browser would keep a copy carrying the old config.
    const headers = new Headers(request.headers);
    headers.delete("if-none-match");
    headers.delete("if-modified-since");
    request = new Request(request, { headers });
  }
  const response = await assets.fetch(request);
  if (!response.headers.get("content-type")?.includes("text/html")) return response;
  return renderShell(response, config);
});
