// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { APIRoute } from "astro";
import { createFromSource } from "fumadocs-core/search/server";
import { source } from "../../lib/source";

export const prerender = true;

const server = createFromSource(source, { language: "english" });

export const GET: APIRoute = () => server.staticGET();
