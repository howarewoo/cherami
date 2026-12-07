import assert from "node:assert/strict";
import { it } from "node:test";
import { docsUrl } from "../src/lib/docs-url.ts";

it("gives docs pages their canonical trailing-slash URLs", () => {
  assert.equal(docsUrl([]), "/docs/");
  assert.equal(docsUrl(["reference", "theme-variables"]), "/docs/reference/theme-variables/");
});
