// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * The "your colours" demo: one example board, four looks. Default is the package's default theme;
 * Fernway, Sumwise and Puddle are invented apps, each a small design system of its own (a theme in
 * ./themes plus the name, mark, words and ideas here). None of them copies a real company's look.
 * Every look shares the same votes, statuses and dates, so only the look and the words change.
 */
export const STATUSES = ["open", "planned", "in_progress", "done", "declined"] as const;
export type Status = (typeof STATUSES)[number];
export type BrandId = "default" | "fernway" | "sumwise" | "puddle";

export interface Post {
  id: number;
  status: Status;
  votes: number;
  /** Votes in the last 7 days: the Trending order. */
  week: number;
  author: string;
  created: string;
}

export const POSTS: Post[] = [
  { id: 2, status: "in_progress", votes: 214, week: 3, author: "Jonas P.", created: "2026-08-19" },
  { id: 6, status: "done", votes: 158, week: 0, author: "Chris D.", created: "2026-05-04" },
  { id: 1, status: "planned", votes: 128, week: 9, author: "Maya R.", created: "2026-10-02" },
  { id: 4, status: "open", votes: 73, week: 12, author: "Tom W.", created: "2026-11-21" },
  { id: 5, status: "planned", votes: 61, week: 2, author: "Ana L.", created: "2026-09-30" },
  { id: 11, status: "open", votes: 27, week: 19, author: "Nora B.", created: "2026-12-04" },
  { id: 10, status: "declined", votes: 12, week: 0, author: "Rob M.", created: "2026-07-08" },
];

type Ideas = Record<number, [title: string, excerpt: string]>;

export interface Brand {
  id: BrandId;
  /** The switch button. */
  label: string;
  name: string;
  /** The SVG paths of the brand's mark, drawn in a 24 by 24 box, and their stroke width. */
  mark: string;
  stroke: number;
  back: string;
  intro: string;
  caption: string;
  statuses: Record<Status, string>;
  ideas: Ideas;
}

export const BRANDS: Brand[] = [
  {
    id: "default",
    label: "Default",
    name: "Example",
    mark: '<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M8.5 12h7M12 8.5v7"/>',
    stroke: 1.6,
    back: "Back to Example",
    intro: "Ideas from people who use Example, and where each one stands.",
    caption: "The default theme, before any changes.",
    statuses: { open: "Open", planned: "Planned", in_progress: "In progress", done: "Done", declined: "Declined" },
    ideas: {
      2: [
        "Sync workouts with my phone’s health app",
        "Workouts logged here should show up in my phone’s health app, so I don’t log them twice.",
      ],
      6: [
        "Dark mode follows the system setting",
        "The app should switch to dark when my phone does, instead of a separate toggle.",
      ],
      1: [
        "Export workout history as CSV",
        "An export of every logged set, with date, exercise, weight and reps, would let me keep my spreadsheet in sync.",
      ],
      4: [
        "Plate calculator for barbell lifts",
        "Show which plates to load on each side for the target weight, using the plates my gym actually has.",
      ],
      5: [
        "Supersets: group two exercises together",
        "Let me link two exercises so the rest timer starts after the second one, not after each set.",
      ],
      11: [
        "Choose kilograms or pounds per exercise",
        "My gym's dumbbells are in pounds but the plates are in kilograms. A per-exercise unit would fix my logs.",
      ],
      10: ["Social feed of friends' workouts", "A feed of what friends trained today."],
    },
  },
  {
    id: "fernway",
    label: "Fernway",
    name: "Fernway",
    mark: '<path d="M5 19c0-8.2 5-13.2 14-14-0.6 9-5.6 14-14 14Z"/><path d="M5 19l8-8"/>',
    stroke: 1.6,
    back: "Back to Fernway",
    intro: "Ideas from Fernway gardeners, and where each one stands.",
    caption: "Fernway, a made-up plant-care app.",
    statuses: { open: "Suggested", planned: "Planned", in_progress: "Growing", done: "Done", declined: "Not now" },
    ideas: {
      2: [
        "Watering reminders that follow the weather",
        "Skip the reminder when it has rained, so I don't drown the tomatoes on the balcony.",
      ],
      6: [
        "Dark mode follows the system setting",
        "Fernway should switch to dark when my phone does, instead of a separate toggle.",
      ],
      1: ["Export my plant journal", "A file with every note and photo date per plant, so I can keep my own records."],
      4: ["Identify a plant from a photo", "Point the camera at a leaf and get a likely name and care tips."],
      5: [
        "Group plants by room",
        "Let me sort the list into kitchen, bedroom and balcony, each with its own reminders.",
      ],
      11: [
        "Choose centimetres or inches per plant",
        "My seed packets use inches but my pots are measured in centimetres.",
      ],
      10: ["Sell cuttings to other users", "A marketplace for swapping and selling cuttings."],
    },
  },
  {
    id: "sumwise",
    label: "Sumwise",
    name: "Sumwise",
    mark: '<path d="M6 18v-5M10 18V8M14 18v-3M18 18V5"/>',
    stroke: 1.8,
    back: "Back to Sumwise",
    intro: "Requests from Sumwise users, and where each one stands.",
    caption: "Sumwise, a made-up budgeting app.",
    statuses: { open: "Open", planned: "On the roadmap", in_progress: "Building", done: "Shipped", declined: "Closed" },
    ideas: {
      2: [
        "Import transactions from my bank",
        "Pull in new transactions automatically instead of uploading a file each month.",
      ],
      6: [
        "Dark mode follows the system setting",
        "Sumwise should switch to dark when my phone does, instead of a separate toggle.",
      ],
      1: ["Export a year of spending as CSV", "Every transaction with date, category and amount, for my tax return."],
      4: ["Split a bill with a housemate", "Mark a payment as shared and track who owes what."],
      5: ["Budgets that roll over", "Unspent money in a category should carry into next month."],
      11: ["Show two currencies side by side", "I'm paid in euros but spend in pounds; seeing both would help."],
      10: ["Share my budget publicly", "A public page showing my budget to friends."],
    },
  },
  {
    id: "puddle",
    label: "Puddle",
    name: "Puddle",
    mark: '<path d="M3.5 6.5c3-1.2 5.8-1 8.5 1 2.7-2 5.5-2.2 8.5-1v11.5c-3-1.2-5.8-1-8.5 1-2.7-2-5.5-2.2-8.5-1Z"/><path d="M12 7.5v11.5"/>',
    stroke: 1.7,
    back: "Back to Puddle",
    intro: "Ideas from Puddle readers and parents, and what we’re doing about them.",
    caption: "Puddle, a made-up reading app for kids.",
    statuses: {
      open: "New idea",
      planned: "Coming soon",
      in_progress: "Working on it",
      done: "Ready",
      declined: "Not this time",
    },
    ideas: {
      2: [
        "Read-aloud with the words lighting up",
        "Highlight each word as it's read, so my daughter can follow along.",
      ],
      6: ["Dark mode for bedtime reading", "A dimmer look in the evening, following the phone's setting."],
      1: ["A reading log for parents", "See which books were finished this week and for how long."],
      4: ["Bigger letters for early readers", "A setting for extra-large text in every book."],
      5: ["Books in Spanish", "We're a bilingual family and would love stories in both languages."],
      11: ["Let two children share one tablet", "Separate shelves and progress for each child on the same device."],
      10: ["Chat with other readers", "A chat room for kids to talk about books."],
    },
  },
];
