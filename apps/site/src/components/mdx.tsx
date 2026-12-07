import { DocsBody } from "fumadocs-ui/layouts/notebook/page";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

export function getMDXComponents(components?: MDXComponents) {
  return { ...defaultMdxComponents, ...components } satisfies MDXComponents;
}

// `wrapper` gives the content Fumadocs' prose styles.
export default getMDXComponents({ wrapper: DocsBody });
