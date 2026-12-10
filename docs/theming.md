# Theming Cher Ami

Every part of the board is styled through one contract: the `--ca-*` custom properties below. A host supplies one `theme.css` that sets any of them, and the board changes everywhere with no component edits. Stylelint enforces the contract: component CSS can only read these properties, never raw colours, lengths or fonts.

## How a theme loads

1. The contract defaults (`packages/cherami/src/theme/contract.css`), in the `cherami.theme` cascade layer.
2. The component styles, in the `cherami.components` layer.
3. The host's `theme.css` (brand config `theme`), not in a layer, so it always wins over the defaults whatever the load order.
4. The optional custom CSS (brand config `customCss`), loaded last, for changes the contract doesn't cover.

A theme sets properties on `:root`:

```css
:root {
  --ca-color-accent: light-dark(#3e6b4f, #8fc0a0);
  --ca-font-heading: Georgia, serif;
  --ca-radius-md: 0;
  --ca-space-unit: 5px;
}
```

`examples/demo-host/theme.css` is a complete example.

## Light and dark

The page follows the visitor's system setting by default (`color-scheme: light dark`). Write each colour once with `light-dark(<light>, <dark>)`. The brand config's `colorScheme` can force `"light"` or `"dark"`. For a dark-mode logo, set `logo.srcDark` in the brand config; with `colorScheme: "system"` the browser picks it when the visitor's system is dark.

To support higher contrast, a theme adds its own `@media (prefers-contrast: more)` block that sets stronger values. The defaults have none, so the board looks the same with or without the setting until a theme adds one:

```css
@media (prefers-contrast: more) {
  :root {
    --ca-color-border: var(--ca-color-border-strong);
    --ca-color-text-muted: var(--ca-color-text);
  }
}
```

## Fonts

Set font stacks through `--ca-font-body`, `--ca-font-heading`, `--ca-font-title`, `--ca-font-numeric`, `--ca-font-brand` and `--ca-font-code`.

A host's own font files live beside its config. List them in the brand config's `files`, and the build serves them from `/brand/` with the theme, the logo and the favicon. Every brand file keeps its file name, so the theme loads a font with a relative URL:

```ts
// cherami.config.ts
theme: "./theme.css",
files: ["./fonts/lantern-sans.woff2"],
```

```css
/* theme.css, served as /brand/theme.css */
@font-face {
  font-family: "Lantern Sans";
  src: url("./lantern-sans.woff2") format("woff2");
  font-display: swap;
}
:root {
  --ca-font-body: "Lantern Sans", system-ui, sans-serif;
}
```

Fonts on another server work too, with absolute URLs.

## From design tokens

A project whose design system is a W3C Design Tokens file (`tokens.json`) can generate `theme.css` instead of writing it. A small mapping file says which token sets each `--ca-*` property:

```json
{
  "properties": {
    "--ca-color-canvas": { "light": "{color.paper}", "dark": "{color.ink}" },
    "--ca-color-accent": { "light": "{color.lamp.600}", "dark": "{color.lamp.300}" },
    "--ca-font-body": "{font.family.sans}",
    "--ca-radius-md": "{radius.control}",
    "--ca-motion-duration": "{motion.duration.base}",
    "--ca-filter-current-indicator": "inset 0 -2px 0 {color.lamp.600}"
  },
  "contrast": {
    "--ca-color-border": "{color.ink}"
  }
}
```

```sh
pnpm exec cherami theme tokens.json --map theme.map.json --out theme.css
```

- A value is a token reference (`{group.token}`), a string with references in it, or a literal CSS value.
- `{ "light": …, "dark": … }` becomes `light-dark(<light>, <dark>)`.
- `contrast` sets properties again inside `@media (prefers-contrast: more)`.
- Several token files can be given (`cherami theme base.tokens.json lantern.tokens.json …`); later files win, so modes kept in separate files work too.
- Colours, dimensions, durations, font families, font weights, cubic Béziers, numbers and shadows are converted to CSS, including the object forms of the current format (`{ "value": 8, "unit": "px" }`). Aliases are followed.
- Only contract properties are accepted, so a typo fails instead of doing nothing.

`examples/demo-host/tokens/` has an invented token set (Lantern) and its mapping. Projects on any other system write `theme.css` by hand.

## Properties

### Colour roles

| Property                     | Default                        | Use                                                          |
| ---------------------------- | ------------------------------ | ------------------------------------------------------------ |
| `--ca-color-canvas`          | `light-dark(#f7f7f5, #141516)` | Page background                                              |
| `--ca-color-surface`         | `light-dark(#ffffff, #1b1c1e)` | Header, post list and other raised surfaces                  |
| `--ca-color-surface-muted`   | `light-dark(#f0f0ed, #222326)` | Subtle fills: pressed sort option, default status badges     |
| `--ca-color-surface-hover`   | `light-dark(#f4f4f1, #26272a)` | Row hover                                                    |
| `--ca-color-text`            | `light-dark(#1d1e20, #e8e8e6)` | Primary text                                                 |
| `--ca-color-text-muted`      | `light-dark(#5f6166, #a3a5aa)` | Secondary text: intro, excerpts, meta, counts                |
| `--ca-color-border`          | `light-dark(#e3e3df, #2c2d31)` | Decorative separators and the post list edge                 |
| `--ca-color-border-strong`   | `light-dark(#c9c9c4, #44464b)` | Stronger boundary: empty-state outline                       |
| `--ca-color-accent`          | `light-dark(#3f5d78, #9dbad3)` | The one accent: current filter text, In progress, focus ring |
| `--ca-color-accent-contrast` | `light-dark(#ffffff, #141516)` | Text on a filled accent (primary buttons)                    |
| `--ca-color-accent-soft`     | `light-dark(#e9eef3, #232c35)` | Selected fills: current filter, highlighted menu option      |
| `--ca-color-link`            | `var(--ca-color-text)`         | Link text                                                    |
| `--ca-link-underline-offset` | `0.2em`                        | Underline offset for links                                   |
| `--ca-color-selection`       | `light-dark(#d6e1ea, #33475a)` | Text selection background                                    |
| `--ca-color-selection-text`  | `inherit`                      | Text selection colour                                        |
| `--ca-color-floating`        | `var(--ca-color-surface)`      | Menus and popovers (the phone status menu)                   |

### Status colours

| Property                             | Default                          | Use                                    |
| ------------------------------------ | -------------------------------- | -------------------------------------- |
| `--ca-color-status-text`             | `var(--ca-color-text-muted)`     | Default text for every status badge    |
| `--ca-color-status-surface`          | `var(--ca-color-surface-muted)`  | Default fill for every status badge    |
| `--ca-color-status-open`             | `var(--ca-color-status-text)`    | Open badge text                        |
| `--ca-color-status-open-surface`     | `var(--ca-color-status-surface)` | Open badge fill                        |
| `--ca-color-status-planned`          | `var(--ca-color-status-text)`    | Planned badge text                     |
| `--ca-color-status-planned-surface`  | `var(--ca-color-status-surface)` | Planned badge fill                     |
| `--ca-color-status-progress`         | `var(--ca-color-accent)`         | In progress badge text                 |
| `--ca-color-status-progress-surface` | `var(--ca-color-accent-soft)`    | In progress badge fill                 |
| `--ca-color-status-done`             | `var(--ca-color-status-text)`    | Done badge text                        |
| `--ca-color-status-done-surface`     | `var(--ca-color-status-surface)` | Done badge fill                        |
| `--ca-color-status-declined`         | `var(--ca-color-status-text)`    | Declined badge text                    |
| `--ca-color-status-declined-surface` | `transparent`                    | Declined badge fill                    |
| `--ca-color-status-border`           | `transparent`                    | Default outline for every status badge |
| `--ca-color-status-open-border`      | `var(--ca-color-status-border)`  | Open badge outline                     |
| `--ca-color-status-planned-border`   | `var(--ca-color-status-border)`  | Planned badge outline                  |
| `--ca-color-status-progress-border`  | `var(--ca-color-status-border)`  | In progress badge outline              |
| `--ca-color-status-done-border`      | `var(--ca-color-status-border)`  | Done badge outline                     |
| `--ca-color-status-declined-border`  | `var(--ca-color-border)`         | Declined badge outline                 |

### Type

| Property                      | Default                                                    | Use                                                                     |
| ----------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `--ca-font-body`              | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | Interface text                                                          |
| `--ca-font-heading`           | `var(--ca-font-body)`                                      | The board heading and other headings                                    |
| `--ca-font-numeric`           | `var(--ca-font-body)`                                      | Vote counts and filter counts (key figures)                             |
| `--ca-font-title`             | `var(--ca-font-heading)`                                   | Post titles in the list and on the post page                            |
| `--ca-font-brand`             | `var(--ca-font-body)`                                      | Product name in the header                                              |
| `--ca-font-code`              | `ui-monospace, "SF Mono", Menlo, Consolas, monospace`      | Code and commands, such as install lines in the docs                    |
| `--ca-font-weight-regular`    | `400`                                                      | Regular weight                                                          |
| `--ca-font-weight-medium`     | `500`                                                      | Medium weight: filter labels, badges                                    |
| `--ca-font-weight-strong`     | `600`                                                      | Strong weight: headings, vote counts                                    |
| `--ca-font-size-xs`           | `0.8125rem`                                                | Meta, badges, footer                                                    |
| `--ca-font-size-sm`           | `0.875rem`                                                 | Excerpts, controls, back links                                          |
| `--ca-font-size-md`           | `1rem`                                                     | Body and post titles in the list                                        |
| `--ca-font-size-lg`           | `1.125rem`                                                 | Vote counts, empty-state headings                                       |
| `--ca-font-size-xl`           | `1.375rem`                                                 | Post page title on phones                                               |
| `--ca-font-size-2xl`          | `1.75rem`                                                  | Post page title                                                         |
| `--ca-line-height-tight`      | `1.25`                                                     | Headings and figures                                                    |
| `--ca-line-height-body`       | `1.5`                                                      | Body text                                                               |
| `--ca-letter-spacing-heading` | `-0.01em`                                                  | Heading tracking                                                        |
| `--ca-font-weight-heading`    | `var(--ca-font-weight-strong)`                             | Board heading weight                                                    |
| `--ca-text-transform-heading` | `none`                                                     | Board heading case (for example uppercase). Post titles never transform |
| `--ca-font-size-heading`      | `var(--ca-font-size-2xl)`                                  | Board heading size                                                      |
| `--ca-font-weight-brand`      | `var(--ca-font-weight-strong)`                             | Product name weight                                                     |
| `--ca-font-size-brand`        | `var(--ca-font-size-md)`                                   | Product name size                                                       |
| `--ca-text-transform-brand`   | `none`                                                     | Product name case                                                       |

### Shape

| Property            | Default | Use                                         |
| ------------------- | ------- | ------------------------------------------- |
| `--ca-radius-sm`    | `6px`   | Small corners: inner controls, menu options |
| `--ca-radius-md`    | `8px`   | Controls: sort, menu button, vote box       |
| `--ca-radius-lg`    | `12px`  | Post list and empty states                  |
| `--ca-radius-pill`  | `999px` | Pill shapes                                 |
| `--ca-border-width` | `1px`   | Every border and outline width              |

### Space

| Property          | Default                           | Use                                                                                     |
| ----------------- | --------------------------------- | --------------------------------------------------------------------------------------- |
| `--ca-space-unit` | `4px`                             | The spacing unit. Every --ca-space-N is N times this, so one value rescales all spacing |
| `--ca-space-1`    | `calc(var(--ca-space-unit) * 1)`  | 1 × the spacing unit                                                                    |
| `--ca-space-2`    | `calc(var(--ca-space-unit) * 2)`  | 2 × the spacing unit                                                                    |
| `--ca-space-3`    | `calc(var(--ca-space-unit) * 3)`  | 3 × the spacing unit                                                                    |
| `--ca-space-4`    | `calc(var(--ca-space-unit) * 4)`  | 4 × the spacing unit                                                                    |
| `--ca-space-5`    | `calc(var(--ca-space-unit) * 5)`  | 5 × the spacing unit                                                                    |
| `--ca-space-6`    | `calc(var(--ca-space-unit) * 6)`  | 6 × the spacing unit                                                                    |
| `--ca-space-8`    | `calc(var(--ca-space-unit) * 8)`  | 8 × the spacing unit                                                                    |
| `--ca-space-10`   | `calc(var(--ca-space-unit) * 10)` | 10 × the spacing unit                                                                   |
| `--ca-space-12`   | `calc(var(--ca-space-unit) * 12)` | 12 × the spacing unit                                                                   |

### Sizes and layout

| Property             | Default | Use                                              |
| -------------------- | ------- | ------------------------------------------------ |
| `--ca-size-control`  | `36px`  | Control height: filter tabs, sort, menu button   |
| `--ca-size-target`   | `44px`  | Minimum touch target: header links, menu options |
| `--ca-size-icon`     | `16px`  | Icons                                            |
| `--ca-size-logo`     | `24px`  | Logo height and width                            |
| `--ca-size-vote`     | `56px`  | Vote box width and height                        |
| `--ca-content-width` | `720px` | Width of the content column                      |
| `--ca-size-header`   | `56px`  | Header height                                    |

### Component recipes

| Property                        | Default                        | Use                                                                                                           |
| ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `--ca-filter-gap`               | `var(--ca-space-1)`            | Gap between status filter tabs                                                                                |
| `--ca-filter-padding`           | `var(--ca-space-3)`            | Inline padding of each tab                                                                                    |
| `--ca-filter-radius`            | `var(--ca-radius-pill)`        | Tab corners                                                                                                   |
| `--ca-filter-rule`              | `transparent`                  | Line under the tab row (transparent for none)                                                                 |
| `--ca-filter-current-surface`   | `var(--ca-color-accent-soft)`  | Current tab fill                                                                                              |
| `--ca-filter-current-text`      | `var(--ca-color-accent)`       | Current tab text                                                                                              |
| `--ca-filter-current-indicator` | `none`                         | Current tab indicator as a box-shadow, for example an underline: inset 0 -2px 0 currentColor                  |
| `--ca-filter-current-weight`    | `var(--ca-font-weight-medium)` | Current tab weight                                                                                            |
| `--ca-badge-radius`             | `var(--ca-radius-pill)`        | Status badge corners                                                                                          |
| `--ca-badge-padding`            | `0 var(--ca-space-2)`          | Status badge padding                                                                                          |
| `--ca-control-border`           | `var(--ca-color-border)`       | Functional edge of the sort control, menu button and menu                                                     |
| `--ca-segmented-radius`         | `var(--ca-radius-md)`          | Corners of the Top, Trending and New sort control. Set it and the option radius to the pill radius for a pill |
| `--ca-segmented-padding`        | `var(--ca-space-1)`            | Space between the sort control's edge and its options                                                         |
| `--ca-segmented-option-radius`  | `var(--ca-radius-sm)`          | Corners of each sort option, including the pressed one                                                        |
| `--ca-segmented-option-padding` | `var(--ca-space-3)`            | Inline padding of each sort option                                                                            |

### Sign-in, posting and voting

| Property                      | Default                                             | Use                                                     |
| ----------------------------- | --------------------------------------------------- | ------------------------------------------------------- |
| `--ca-color-error`            | `light-dark(#a3342b, #f2a49a)`                      | Field errors and an over-limit counter                  |
| `--ca-color-backdrop`         | `light-dark(rgb(20 20 22 / 28%), rgb(0 0 0 / 56%))` | Behind the New post and sign-in sheets                  |
| `--ca-vote-current-surface`   | `var(--ca-color-accent-soft)`                       | Vote button fill once the viewer has voted              |
| `--ca-vote-current-text`      | `var(--ca-color-accent)`                            | Vote button text and arrow once voted                   |
| `--ca-vote-current-border`    | `var(--ca-color-accent)`                            | Vote button edge once voted                             |
| `--ca-button-primary-surface` | `var(--ca-color-accent)`                            | New post, Post and "Sign in with <app>" buttons         |
| `--ca-button-primary-text`    | `var(--ca-color-accent-contrast)`                   | Text on those buttons                                   |
| `--ca-field-surface`          | `var(--ca-color-surface)`                           | Title and details fields                                |
| `--ca-field-border`           | `var(--ca-control-border)`                          | Field edges                                             |
| `--ca-size-avatar`            | `24px`                                              | The signed-in indicator's initials                      |
| `--ca-avatar-surface`         | `var(--ca-color-surface-muted)`                     | Initials fill                                           |
| `--ca-avatar-text`            | `var(--ca-color-text)`                              | Initials text                                           |
| `--ca-dialog-width`           | `560px`                                             | Sheet width on wide screens (phones use the full width) |

### Moderation

Seen only by admins.

| Property                    | Default                         | Use                                                 |
| --------------------------- | ------------------------------- | --------------------------------------------------- |
| `--ca-admin-surface`        | `var(--ca-color-surface-muted)` | Admin-only notices, such as on a hidden post's page |
| `--ca-hidden-text`          | `var(--ca-color-text-muted)`    | A hidden post's title and excerpt in the admin list |
| `--ca-hidden-badge-text`    | `var(--ca-color-text-muted)`    | Hidden badge text and icon                          |
| `--ca-hidden-badge-surface` | `transparent`                   | Hidden badge fill                                   |
| `--ca-hidden-badge-border`  | `var(--ca-color-border-strong)` | Dashed edge of the Hidden badge and hidden notice   |
| `--ca-changed-surface`      | `var(--ca-color-accent-soft)`   | Brief wash on a post an admin just changed          |

### Images

Seen only when the host turns on image uploads.

| Property                         | Default                                         | Use                                                           |
| -------------------------------- | ----------------------------------------------- | ------------------------------------------------------------- |
| `--ca-image-radius`              | `var(--ca-radius-md)`                           | Corners of post images and the New post sheet's previews      |
| `--ca-image-surface`             | `var(--ca-color-surface-muted)`                 | Fill behind an image while it loads                           |
| `--ca-image-border`              | `var(--ca-color-border)`                        | Edge around post images and previews                          |
| `--ca-image-preview-height`      | `calc(var(--ca-size-target) * 4)`               | Height of each image in the post page's preview row on phones |
| `--ca-image-preview-height-wide` | `calc(var(--ca-size-target) * 5)`               | Height of each image in the preview row on wider screens      |
| `--ca-size-image-preview`        | `calc(var(--ca-size-vote) + var(--ca-space-4))` | Width and height of a preview in the New post sheet           |
| `--ca-image-viewer-surface`      | `var(--ca-color-canvas)`                        | Behind the enlarged image                                     |
| `--ca-progress-fill`             | `var(--ca-color-accent)`                        | Filled part of an upload's progress bar                       |
| `--ca-progress-track`            | `var(--ca-color-border)`                        | Unfilled part of an upload's progress bar                     |

### Elevation, focus and motion

| Property                         | Default                                                       | Use                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `--ca-shadow-sm`                 | `0 1px 2px light-dark(rgb(20 20 22 / 6%), rgb(0 0 0 / 30%))`  | Post list shadow                                                                                                              |
| `--ca-shadow-md`                 | `0 6px 20px light-dark(rgb(20 20 22 / 8%), rgb(0 0 0 / 40%))` | Menu shadow                                                                                                                   |
| `--ca-focus-ring-color`          | `var(--ca-color-accent)`                                      | Keyboard focus ring colour                                                                                                    |
| `--ca-focus-ring-width`          | `2px`                                                         | Focus ring width                                                                                                              |
| `--ca-focus-ring-offset`         | `2px`                                                         | Focus ring offset                                                                                                             |
| `--ca-motion-duration`           | `200ms`                                                       | How long data changes take: rows after a sort or filter change, vote counts, a new post, sheets. Instant under reduced motion |
| `--ca-motion-ease`               | `cubic-bezier(0.2, 0.8, 0.2, 1)`                              | Easing for that movement                                                                                                      |
| `--ca-motion-duration-list`      | `var(--ca-motion-duration)`                                   | Rows moving after a sort or filter change                                                                                     |
| `--ca-motion-duration-count`     | `var(--ca-motion-duration)`                                   | A vote count rolling to its new number                                                                                        |
| `--ca-motion-duration-sheet`     | `var(--ca-motion-duration)`                                   | The New post and sign-in sheets opening and closing                                                                           |
| `--ca-motion-duration-feedback`  | `var(--ca-motion-duration)`                                   | Toasts and the sign-in notice appearing, and the vote button changing colour                                                  |
| `--ca-motion-duration-highlight` | `calc(var(--ca-motion-duration) * 6)`                         | How long a new post stays highlighted                                                                                         |
| `--ca-motion-duration-viewer`    | `var(--ca-motion-duration-sheet)`                             | The enlarged image view opening and closing                                                                                   |

## Stable data attributes

Each main part of the page carries a `data-ca` attribute that custom CSS can target. These names are a public interface; renaming one is a breaking change.

| Attribute                      | Part                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------- |
| `data-ca="skip-link"`          | Skip link                                                                               |
| `data-ca="header"`             | Page header                                                                             |
| `data-ca="brand"`              | Logo, product name and label (links to the board)                                       |
| `data-ca="logo"`               | Logo image                                                                              |
| `data-ca="brand-name"`         | Product name                                                                            |
| `data-ca="brand-label"`        | Label beside the name                                                                   |
| `data-ca="back-link"`          | "Back to <app>" link                                                                    |
| `data-ca="main"`               | Main content                                                                            |
| `data-ca="board"`              | Board page                                                                              |
| `data-ca="board-title"`        | Board heading                                                                           |
| `data-ca="board-intro"`        | Board introduction                                                                      |
| `data-ca="board-controls"`     | Filter and sort row                                                                     |
| `data-ca="status-filter"`      | Status tabs (wider screens)                                                             |
| `data-ca="status-menu"`        | Status menu (phones)                                                                    |
| `data-ca="status-menu-button"` | Status menu button                                                                      |
| `data-ca="status-menu-list"`   | Status menu list                                                                        |
| `data-ca="status-menu-option"` | One status option                                                                       |
| `data-ca="sort-menu"`          | Sort menu (phones)                                                                      |
| `data-ca="sort-menu-button"`   | Sort menu button                                                                        |
| `data-ca="sort-menu-list"`     | Sort menu list                                                                          |
| `data-ca="sort-menu-option"`   | One sort option                                                                         |
| `data-ca="sort-menu-hint"`     | The line under a sort option saying what it means                                       |
| `data-ca="sort"`               | Top, Trending and New (wider screens)                                                   |
| `data-ca="post-list"`          | Post list                                                                               |
| `data-ca="post-item"`          | One post in the list; also has `data-status` and `data-post-id`                         |
| `data-ca="post-title"`         | Post title                                                                              |
| `data-ca="post-excerpt"`       | Post excerpt                                                                            |
| `data-ca="post-meta"`          | Status, author and date                                                                 |
| `data-ca="vote-count"`         | Vote count; `data-size="inline"` on the compact form                                    |
| `data-ca="status-badge"`       | Status badge; also has `data-status`                                                    |
| `data-ca="show-more"`          | Show more button row                                                                    |
| `data-ca="loading"`            | Loading message                                                                         |
| `data-ca="empty"`              | Empty board, or a filter with no posts                                                  |
| `data-ca="load-error"`         | Load error with Try again                                                               |
| `data-ca="post"`               | Post page; also has `data-status`                                                       |
| `data-ca="post-back"`          | Link back to the board                                                                  |
| `data-ca="post-details"`       | Post details                                                                            |
| `data-ca="not-found"`          | Missing or hidden post                                                                  |
| `data-ca="footer"`             | Footer, with the "Powered by Cher Ami" notice                                           |
| `data-ca="powered-by"`         | The "Powered by Cher Ami" link. Restyle it, but keep it visible (LICENSE, section 7(b)) |
| `data-ca="sign-in-link"`       | "Sign in" in the header, for visitors                                                   |
| `data-ca="account"`            | Signed-in indicator                                                                     |
| `data-ca="account-button"`     | Its button (initials and display name)                                                  |
| `data-ca="account-menu"`       | Its menu, with Sign out                                                                 |
| `data-ca="account-summary"`    | The menu's summary: initials, name, an Admin badge for admins, and "Signed in with …"   |
| `data-ca="sign-out"`           | Sign out                                                                                |
| `data-ca="notice"`             | Page-top message; `data-tone="progress"` while signing in, `"hidden"` on a hidden post  |
| `data-ca="toast"`              | Short confirmations and refusals near the bottom of the page                            |
| `data-ca="vote"`               | Vote button; `aria-pressed` once voted, `data-size="pill"` on phones' post page         |
| `data-ca="new-post-button"`    | New post                                                                                |
| `data-ca="sheet"`              | The New post and sign-in sheets (a dialog on wide screens)                              |
| `data-ca="sheet-backdrop"`     | Behind a sheet                                                                          |
| `data-ca="sign-in-prompt"`     | "Sign in to vote" or "Sign in to post" content                                          |
| `data-ca="sign-in-button"`     | "Sign in with <app>"                                                                    |
| `data-ca="post-form"`          | New post form, and the admin's Edit post form                                           |
| `data-ca="row-admin"`          | An admin's More button in a post's meta line                                            |
| `data-ca="admin-menu"`         | The More menu: status, Edit post, Hide or Unhide, and the record                        |
| `data-ca="admin-menu-item"`    | One item in it; `data-checked` on the current status                                    |
| `data-ca="moderation-record"`  | Who last changed the status or visibility, and when (admins only)                       |
| `data-ca="hidden-badge"`       | Hidden badge on a hidden post (admins only)                                             |
| `data-ca="image-count"`        | A list row's image icon and count, after the date                                       |
| `data-ca="image-field"`        | The New post sheet's Images field; `data-dragover` while files are dragged over it      |
| `data-ca="image-add"`          | Add images                                                                              |
| `data-ca="image-picks"`        | The sheet's image previews                                                              |
| `data-ca="image-pick"`         | One preview; `data-state` is `uploading`, `done` or `failed`                            |
| `data-ca="post-images"`        | The post page's images, under the details                                               |
| `data-ca="image-previews"`     | Their scrolling row; `data-more-start` and `data-more-end` when more are that way       |
| `data-ca="post-image"`         | One image in the row                                                                    |
| `data-ca="image-admin"`        | An admin's More button on an image                                                      |
| `data-ca="image-viewer"`       | The enlarged image view                                                                 |
| `data-ca="viewer-close"`       | Its Close button                                                                        |

`data-status` values are `open`, `planned`, `in_progress`, `done` and `declined`.
