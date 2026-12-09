// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { type SerializedPageTree, useFumadocsLoader } from "fumadocs-core/source/client";
import type { TOCItemType } from "fumadocs-core/toc";
import { DocsLayout } from "fumadocs-ui/layouts/notebook";
import { DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/notebook/page";
import { FEEDBACK_URL, REPO_URL } from "../lib/site";
import { SchemeButton } from "./scheme-button";
import { Wordmark } from "./wordmark";
import { Provider, type ProviderProps } from "./provider";

export interface DocsProps extends ProviderProps {
  tree: SerializedPageTree;
  title: string;
  description?: string | undefined;
  toc: TOCItemType[];
}

/** The docs pages' React island; the article arrives as children, prerendered. */
export function Docs({ tree, title, description, toc, children, ...props }: DocsProps) {
  const data = useFumadocsLoader({ tree });
  return (
    <Provider {...props}>
      <DocsLayout
        tree={data.tree}
        nav={{ mode: "top", title: <Wordmark docs /> }}
        sidebar={{ collapsible: false }}
        slots={{ themeSwitch: SchemeButton }}
        links={[
          { text: "Home", url: "/", active: "none" },
          { text: "Source", url: REPO_URL, external: true },
          { text: "Ideas and requests", url: FEEDBACK_URL, external: true },
        ]}
      >
        <DocsPage toc={toc}>
          <DocsTitle>{title}</DocsTitle>
          <DocsDescription>{description}</DocsDescription>
          {children}
        </DocsPage>
      </DocsLayout>
    </Provider>
  );
}
