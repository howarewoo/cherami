// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import assert from "node:assert/strict";
import { it } from "node:test";
import { docsUrl } from "../src/lib/docs-url.ts";

it("gives docs pages their canonical trailing-slash URLs", () => {
  assert.equal(docsUrl([]), "/docs/");
  assert.equal(docsUrl(["reference", "theme-variables"]), "/docs/reference/theme-variables/");
});
