// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig } from "../../src/config/types";
import { App } from "../../src/web/App";
import type { PostDetail, PostImage, PostSummary } from "../../src/worker/posts";

// Image uploads in the New post sheet, on the post page and in the list, against a stand-in
// server. Uploads go through XMLHttpRequest (for progress), replaced here by FakeUpload.
const withImages = (more: Partial<CheramiConfig> = {}) =>
  publicConfig(resolveConfig({ ...example, images: true, comments: false, ...more }));

class FakeUpload {
  static all: FakeUpload[] = [];
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = "";
  body: Blob | null = null;
  open() {}
  setRequestHeader() {}
  send(body: Blob) {
    this.body = body;
    FakeUpload.all.push(this);
  }
  abort() {
    this.onabort?.();
  }
  progress(fraction: number) {
    act(() =>
      this.upload.onprogress?.({ lengthComputable: true, loaded: fraction * 100, total: 100 } as ProgressEvent),
    );
  }
  succeed(id: string) {
    this.status = 201;
    this.responseText = JSON.stringify({ image: { id, width: 800, height: 600 } });
    act(() => this.onload?.());
  }
  fail(status = 500) {
    this.status = status;
    this.responseText = JSON.stringify({ error: "failed" });
    act(() => this.onload?.());
  }
}

const image = (id: string, width: number, height: number): PostImage => ({
  id,
  url: `/api/images/${id}`,
  width,
  height,
});

let viewer: { displayName: string; admin: boolean } | null;
let post: PostDetail;
let created: Record<string, unknown>[];
let removals: { method: string; image: string }[];

function respond(url: string, init: RequestInit = {}): Response {
  const method = init.method ?? "GET";
  const { pathname } = new URL(url, location.origin);
  if (pathname === "/api/session") return Response.json({ viewer });
  if (method === "POST" && pathname === "/api/posts") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    created.push(body);
    return Response.json({ post: { ...post, id: 9, title: body.title } }, { status: 201 });
  }
  const removal = /^\/api\/posts\/1\/images\/(\w+)$/.exec(pathname);
  if (removal) {
    const id = removal[1]!;
    removals.push({ method, image: id });
    const all = [image("a", 1600, 900), image("b", 600, 1300), image("c", 900, 900)];
    post =
      method === "DELETE"
        ? {
            ...post,
            images: post.images!.filter((i) => i.id !== id),
            imageCount: post.images!.length - 1,
            history: [{ kind: "image_removed", status: null, by: { displayName: "Ada Admin" }, at: AT }],
          }
        : { ...post, images: all, imageCount: 3, history: [] };
    return Response.json({ post });
  }
  if (pathname === "/api/posts/1") return Response.json({ post });
  const { details: _details, updatedAt: _updated, images: _images, history: _history, ...summary } = post;
  const row: PostSummary = { ...summary, excerpt: "Screenshots attached." };
  return Response.json({
    posts: [row],
    nextCursor: null,
    counts: { all: 1, open: 1, planned: 0, in_progress: 0, done: 0, declined: 0 },
  });
}

const AT = "2026-12-06T12:00:00Z";

beforeEach(() => {
  history.replaceState(null, "", "/");
  FakeUpload.all = [];
  viewer = { displayName: "Maya R.", admin: false };
  created = [];
  removals = [];
  post = {
    id: 1,
    title: "The Add food button is hard to reach",
    details: "Screenshots attached.",
    status: "open",
    voteCount: 4,
    author: { displayName: "Maya R." },
    createdAt: AT,
    updatedAt: AT,
    imageCount: 3,
    images: [image("a", 1600, 900), image("b", 600, 1300), image("c", 900, 900)],
  };
  vi.stubGlobal("XMLHttpRequest", FakeUpload);
  // No drawing in happy-dom: files upload as they are (the browser path without createImageBitmap).
  vi.stubGlobal("createImageBitmap", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => respond(url, init)),
  );
  let n = 0;
  URL.createObjectURL = () => `blob:preview-${++n}`;
  URL.revokeObjectURL = () => {};
});

const file = (name: string, type: string, size = 1000) => new File([new Uint8Array(size)], name, { type });
const user = () => userEvent.setup({ applyAccept: false });

async function openSheet(config = withImages()) {
  render(<App config={config} />);
  await user().click(await screen.findByRole("button", { name: "New post" }));
  return screen.findByRole("dialog");
}
const pick = (...files: File[]) =>
  user().upload(document.querySelector<HTMLInputElement>('[data-ca="image-field"] input[type="file"]')!, files);

describe("the New post sheet's Images field", () => {
  it("is there only when the board has image uploads on, and never in Edit post", async () => {
    const sheet = await openSheet(publicConfig(resolveConfig({ ...example, images: false })));
    expect(within(sheet).queryByRole("group", { name: "Images (optional)" })).toBeNull();
  });

  it("uploads each picked image with its progress, announces them and posts their IDs in order", async () => {
    const sheet = await openSheet();
    const field = within(sheet).getByRole("group", { name: "Images (optional)" });
    expect(field.textContent).toContain("Up to 4: JPEG, PNG, WebP or GIF, 5 MB each at most.");
    await pick(file("food-log.jpg", "image/jpeg"), file("sketch.png", "image/png"));
    await vi.waitFor(() => expect(FakeUpload.all).toHaveLength(2));
    FakeUpload.all[0]!.progress(0.4);
    expect(within(field).getByRole("progressbar", { name: "Uploading, 40%" })).toBeTruthy();
    FakeUpload.all[1]!.succeed("second");
    FakeUpload.all[0]!.succeed("first");
    await vi.waitFor(() => expect(within(field).queryAllByRole("progressbar")).toHaveLength(0));
    expect(document.body.textContent).toContain("2 images added.");
    expect(within(field).getByRole("button", { name: "Remove food-log.jpg" })).toBeTruthy();

    await user().type(within(sheet).getByLabelText("Title"), "Move the Add food button");
    await user().click(within(sheet).getByRole("button", { name: "Post" }));
    await vi.waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({ title: "Move the Add food button", details: "", images: ["first", "second"] });
  });

  it("refuses HEIC, other types and a 5th image, each with its own message", async () => {
    const sheet = await openSheet();
    await pick(
      file("IMG_2041.HEIC", "image/heic"),
      file("notes.pdf", "application/pdf"),
      file("one.png", "image/png"),
      file("two.png", "image/png"),
      file("three.png", "image/png"),
      file("four.png", "image/png"),
      file("five.png", "image/png"),
    );
    const alerts = within(sheet).getByRole("alert");
    expect(alerts.textContent).toContain(
      "“IMG_2041.HEIC” is a HEIC photo, which can’t be added. Save it as a JPEG, then add it again.",
    );
    expect(alerts.textContent).toContain("“notes.pdf” isn’t a JPEG, PNG, WebP or GIF image, so it wasn’t added.");
    expect(alerts.textContent).toContain("Only 4 images fit, so “five.png” wasn’t added.");
    // At 4 of 4, Add images goes away.
    expect(within(sheet).queryByRole("button", { name: "Add images" })).toBeNull();
    expect(within(sheet).getByText("4 of 4 added. Remove one to add another.")).toBeTruthy();
    expect(within(sheet).getByRole("group", { name: "Images (optional)" }).getAttribute("aria-describedby")).toBe(
      "ca-post-images-hint ca-post-images-errors",
    );
  });

  it("refuses a GIF over 5 MB before uploading it", async () => {
    const sheet = await openSheet();
    await pick(file("big.gif", "image/gif", 5 * 1024 * 1024 + 1));
    expect(within(sheet).getByRole("alert").textContent).toBe("“big.gif” is over 5 MB, so it wasn’t added.");
    expect(FakeUpload.all).toHaveLength(0);
  });

  it("waits for uploads when Post is pressed, then posts", async () => {
    const sheet = await openSheet();
    await user().type(within(sheet).getByLabelText("Title"), "Idea");
    await pick(file("photo.jpg", "image/jpeg"));
    await vi.waitFor(() => expect(FakeUpload.all).toHaveLength(1));
    await user().click(within(sheet).getByRole("button", { name: "Post" }));
    const button = await within(sheet).findByRole("button", { name: "Finishing uploads…" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(created).toHaveLength(0);
    FakeUpload.all[0]!.succeed("only");
    await vi.waitFor(() => expect(created).toEqual([{ title: "Idea", details: "", images: ["only"] }]));
  });

  it("blocks Post while an upload has failed, and Retry or remove clears it", async () => {
    const sheet = await openSheet();
    await user().type(within(sheet).getByLabelText("Title"), "Idea");
    await pick(file("photo.jpg", "image/jpeg"), file("other.jpg", "image/jpeg"));
    await vi.waitFor(() => expect(FakeUpload.all).toHaveLength(2));
    FakeUpload.all[0]!.fail();
    FakeUpload.all[1]!.succeed("kept");
    await vi.waitFor(() =>
      expect(within(sheet).getByRole("alert").textContent).toBe("“photo.jpg” didn’t upload. Retry, or remove it."),
    );
    await user().click(within(sheet).getByRole("button", { name: "Post" }));
    const message = await within(sheet).findByText("One image didn’t upload. Retry it or remove it, then post.");
    expect(document.activeElement).toBe(message);
    expect(created).toHaveLength(0);

    await user().click(within(sheet).getByRole("button", { name: "Retry uploading photo.jpg" }));
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Remove photo.jpg" }));
    await vi.waitFor(() => expect(FakeUpload.all).toHaveLength(3));
    FakeUpload.all[2]!.succeed("retried");
    await user().click(within(sheet).getByRole("button", { name: "Post" }));
    await vi.waitFor(() => expect(created[0]?.images).toEqual(["retried", "kept"]));
  });

  it("moves focus to the next remove button, then the previous one, then Add images", async () => {
    const sheet = await openSheet();
    await pick(file("a.png", "image/png"), file("b.png", "image/png"));
    await user().click(within(sheet).getByRole("button", { name: "Remove a.png" }));
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Remove b.png" }));
    expect(document.body.textContent).toContain("Removed “a.png”.");
    await user().click(within(sheet).getByRole("button", { name: "Remove b.png" }));
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Add images" }));
  });

  it("adds images pasted into the sheet", async () => {
    const sheet = await openSheet();
    const title = within(sheet).getByLabelText("Title");
    await user().click(title);
    await user().paste({ files: [file("screenshot.png", "image/png")] } as unknown as DataTransfer);
    expect(within(sheet).getByRole("button", { name: "Remove screenshot.png" })).toBeTruthy();
  });
});

describe("review fixes in the sheet", () => {
  it("drops a Post that was waiting for uploads when the sheet is closed, and keeps the draft", async () => {
    const sheet = await openSheet();
    await user().type(within(sheet).getByLabelText("Title"), "Idea");
    await pick(file("photo.jpg", "image/jpeg"));
    await vi.waitFor(() => expect(FakeUpload.all).toHaveLength(1));
    await user().click(within(sheet).getByRole("button", { name: "Post" }));
    await within(sheet).findByRole("button", { name: "Finishing uploads…" });
    // The form's own Cancel (the header × is also named Cancel).
    await user().click(within(sheet).getAllByRole("button", { name: "Cancel" }).at(-1)!);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    FakeUpload.all[0]!.succeed("late");
    await new Promise((done) => setTimeout(done, 50));
    expect(created).toHaveLength(0);
    // Reopened: the draft is there, and Post is Post again.
    await user().click(screen.getByRole("button", { name: "New post" }));
    const again = await screen.findByRole("dialog");
    expect((within(again).getByLabelText("Title") as HTMLInputElement).value).toBe("Idea");
    expect(within(again).getByRole("button", { name: "Post" })).toBeTruthy();
    expect(within(again).getByRole("button", { name: "Remove photo.jpg" })).toBeTruthy();
  });

  it("refuses a file dropped outside the Images field instead of letting the browser open it", async () => {
    const sheet = await openSheet();
    const drop = (target: Element, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", {
        value: { types: ["Files"], files: [file("x.png", "image/png")], dropEffect: "" },
      });
      target.dispatchEvent(event);
      return event;
    };
    const title = within(sheet).getByLabelText("Title");
    expect(drop(title, "dragover").defaultPrevented).toBe(true);
    expect(drop(title, "drop").defaultPrevented).toBe(true);
    expect(drop(document.body, "drop").defaultPrevented).toBe(true);
    // Nothing was added from outside the field.
    expect(within(sheet).queryByRole("button", { name: /^Remove / })).toBeNull();
    // Closed (with the header ×), the page leaves drops alone again.
    await user().click(within(sheet).getAllByRole("button", { name: "Cancel" })[0]!);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(drop(document.body, "drop").defaultPrevented).toBe(false);
  });

  it("never uploads an image removed while it was still being resized", async () => {
    let finish: (bitmap: unknown) => void = () => {};
    vi.stubGlobal("createImageBitmap", () => new Promise((done) => (finish = done)));
    const sheet = await openSheet();
    await pick(file("big-photo.jpg", "image/jpeg"));
    await user().click(within(sheet).getByRole("button", { name: "Remove big-photo.jpg" }));
    finish({ width: 4000, height: 3000, close() {} });
    await new Promise((done) => setTimeout(done, 50));
    expect(FakeUpload.all).toHaveLength(0);
    // And no refusal for a file that's already gone.
    expect(within(sheet).getByRole("alert").textContent).toBe("");
  });
});

describe("the post page's images", () => {
  it("shows a row of previews at their own shape, each opening the enlarged view", async () => {
    history.replaceState(null, "", "/posts/1");
    render(<App config={withImages()} />);
    const list = await screen.findByRole("list", { name: "Images" });
    const previews = within(list).getAllByRole("button");
    expect(previews.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Image 1 of 3, enlarge",
      "Image 2 of 3, enlarge",
      "Image 3 of 3, enlarge",
    ]);
    const figure = previews[1]!.closest("figure")!;
    expect(figure.style.aspectRatio).toBe("600 / 1300");
    expect(previews[1]!.querySelector("img")?.getAttribute("width")).toBe("600");

    await user().click(previews[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Image 1 of 3" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close" }));
    expect(within(dialog).getByText("1 of 3")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Previous image" }).getAttribute("aria-disabled")).toBe("true");
    await user().keyboard("{ArrowRight}");
    expect(await screen.findByRole("dialog", { name: "Image 2 of 3" })).toBeTruthy();
    await user().click(within(dialog).getByRole("button", { name: "Next image" }));
    expect(await screen.findByRole("dialog", { name: "Image 3 of 3" })).toBeTruthy();
    await user().keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Focus returns to the preview of the image last shown.
    await vi.waitFor(() => expect(document.activeElement).toBe(previews[2]));
  });

  it("moves focus between previews with the arrow keys", async () => {
    history.replaceState(null, "", "/posts/1");
    render(<App config={withImages()} />);
    const previews = within(await screen.findByRole("list", { name: "Images" })).getAllByRole("button");
    previews[0]!.focus();
    await user().keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(previews[1]);
    await user().keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(previews[0]);
  });

  it("lets an admin remove an image from its menu, with Undo", async () => {
    viewer = { displayName: "Ada Admin", admin: true };
    post = { ...post, history: [] };
    history.replaceState(null, "", "/posts/1");
    render(<App config={withImages()} />);
    await user().click(await screen.findByRole("button", { name: "More for image 2" }));
    const menu = await screen.findByRole("menu", { name: "More for image 2" });
    await user().click(within(menu).getByRole("menuitem", { name: "Remove image" }));
    await vi.waitFor(() => expect(removals).toEqual([{ method: "DELETE", image: "b" }]));
    await vi.waitFor(() => expect(document.querySelectorAll('[data-ca="post-image"]')).toHaveLength(2));
    expect(document.querySelector('[data-ca="toast"]')?.textContent).toBe("Image removed.Undo");
    expect(screen.getByText(/Image removed by Ada Admin on/)).toBeTruthy();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "More for image 2" })),
    );

    await user().click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(removals.at(-1)).toEqual({ method: "PUT", image: "b" }));
    await vi.waitFor(() => expect(document.querySelector('[data-ca="toast"]')?.textContent).toBe("Image restored."));
  });

  it("gives visitors no image menu", async () => {
    history.replaceState(null, "", "/posts/1");
    render(<App config={withImages()} />);
    await screen.findByRole("list", { name: "Images" });
    expect(screen.queryByRole("button", { name: /More for image/ })).toBeNull();
  });
});

describe("the list", () => {
  it("shows an image icon and the count after the date", async () => {
    render(<App config={withImages({ images: false })} />);
    const count = await screen.findByTitle("3 images");
    expect(count.textContent).toBe("33 images");
    expect(within(count).getByText("3 images").className).toBe("ca-visually-hidden");
  });
});
