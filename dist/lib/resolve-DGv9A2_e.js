// src/config/defaults.ts
const DEFAULT_LABELS = {
	boardTitle: "Feedback",
	boardIntro: "Ideas and requests, and where each one stands.",
	allStatuses: "All",
	statusFilter: "Status",
	sortTop: "Top",
	sortTrending: "Trending",
	sortNew: "New",
	sortTopHint: "Most votes",
	sortTrendingHint: "Most votes this week",
	sortNewHint: "Newest first",
	sortLabel: "Sort posts",
	votes: {
		one: "vote",
		other: "votes"
	},
	backToBoard: "All feedback",
	showMore: "Show more",
	loading: "Loading posts",
	emptyTitle: "No feedback yet",
	emptyBody: "Ideas will show up here once people share them.",
	filterEmptyTitle: "Nothing in {status} right now",
	filterEmptyAction: "Show every status",
	notFoundTitle: "This post isn’t here",
	notFoundBody: "It may have been removed, or the link is wrong.",
	loadErrorTitle: "Couldn’t load the board",
	loadErrorBody: "Check your connection, then try again.",
	retry: "Try again",
	skipToPosts: "Skip to posts",
	postedBy: "Posted by",
	statusPrefix: "Status",
	poweredBy: "Feedback board by Cher Ami",
	statuses: {
		open: "Open",
		planned: "Planned",
		in_progress: "In progress",
		done: "Done",
		declined: "Declined"
	},
	signIn: "Sign in",
	signInWith: "Sign in with {app}",
	signInToVote: "Sign in to vote",
	signInToPost: "Sign in to post",
	signInPromptBody: "Use your {app} account. You’ll come straight back here.",
	notNow: "Not now",
	account: "Account",
	signedInWith: "Signed in with {app}",
	signOut: "Sign out",
	signedIn: "Signed in as {name}",
	signedOut: "Signed out.",
	signingIn: "Signing you in…",
	signInAgainTitle: "Please sign in again",
	signInAgainBody: "That sign-in link expired or was already used.",
	signInUnavailableTitle: "Sign-in isn’t available right now",
	signInUnavailableBody: "You can keep reading. Try again in a moment.",
	dismiss: "Dismiss",
	newPost: "New post",
	newPostTitle: "Suggest an idea",
	titleLabel: "Title",
	titlePlaceholder: "A short summary",
	detailsLabel: "Details",
	detailsPlaceholder: "What are you trying to do? What gets in the way?",
	optional: "optional",
	postingAs: "Posting as {name}",
	post: "Post",
	posting: "Posting…",
	cancel: "Cancel",
	posted: "Posted. Thanks for the idea.",
	titleRequired: "Add a title.",
	titleTooLong: "Shorten the title to {max} characters. It has {n}.",
	detailsTooLong: "Shorten the details to {max} characters. They have {n}.",
	postRateLimited: "You’ve posted several ideas in a short time. You can post again in {wait}.",
	voteRateLimited: "You’re voting quickly. Wait a few seconds, then try again.",
	voteFailed: "Couldn’t save your vote. Check your connection, then try again.",
	postFailed: "Couldn’t post. Check your connection, then try again.",
	voteFor: "Vote for",
	voted: "Voted. {n} votes.",
	unvoted: "Vote removed. {n} votes.",
	adminRole: "Admin on this board",
	hidden: "Hidden",
	hiddenEmptyTitle: "Nothing hidden",
	hiddenEmptyBody: "Posts you hide show up here, and you can bring them back.",
	moreFor: "More for {title}",
	editPost: "Edit post",
	editPostAction: "Edit post…",
	hidePost: "Hide from the board",
	unhidePost: "Unhide",
	editNote: "Edits keep {author} as the author.",
	save: "Save",
	saving: "Saving…",
	saved: "Saved.",
	saveFailed: "Couldn’t save your changes. Check your connection, then try again. Your edits are still here.",
	moderationFailed: "Couldn’t save that change. Check your connection, then try again.",
	statusChanged: "Status changed to {status}.",
	hiddenToast: "Hidden from the board.",
	unhiddenToast: "Back on the board.",
	undo: "Undo",
	hiddenNoticeTitle: "Hidden from the board",
	hiddenNoticeBody: "Only admins can see this post. Its {n} {votes} are kept and count again once it’s back.",
	refusedTitle: "That change wasn’t saved",
	refusedBody: "Your account can’t manage this board any more. Ask the board’s owner if that’s a mistake.",
	recordStatus: "Set to {status} by {name} on {date}.",
	recordOpen: "{status} since it was posted.",
	recordHidden: "Hidden by {name} on {date}.",
	recordUnhidden: "Unhidden by {name} on {date}.",
	recordEdited: "Edited by {name} on {date}."
};
// src/config/resolve.ts
const DEFAULT_ALGORITHMS = ["RS256", "ES256"];
const ASYMMETRIC = /^(RS|PS|ES)(256|384|512)$|^EdDSA$|^Ed25519$/;
const isUrl = (path) => /^(https?:)?\/\//.test(path) || path.startsWith("data:");
/** Where brand files are served from: local files in the config's folder are copied here. */
const BRAND_PREFIX = "/brand/";
/**
* The public URL of a brand asset in the config: an absolute URL stays as it is, and a local file
* is served from /brand/ under its file name (the build copies it there).
*/
function brandUrl(path) {
	return isUrl(path) ? path : `${BRAND_PREFIX}${path.split(/[\\/]/).pop()}`;
}
/** The local files a config asks to serve from /brand/: logo, favicon, theme, custom CSS and `files`. */
function brandFiles(config) {
	return [
		config.logo?.src,
		config.logo?.srcDark,
		config.favicon,
		config.theme,
		config.customCss,
		...config.files ?? []
	].filter((path) => typeof path === "string" && !isUrl(path));
}
/** Type helper for `cherami.config.ts`. */
function defineConfig(config) {
	return config;
}
/**
* Resolves a host config into the board config. `assetUrl` maps a config asset path to the URL
* it is served from (the build copies local assets under /brand/).
*/
function resolveConfig(config, assetUrl = (path) => path) {
	const labels = config.labels ?? {};
	const origin = config.origin ? config.origin.replace(/\/+$/, "") : null;
	return {
		origin,
		host: config.host ? resolveHost(config.host, origin) : null,
		signIn: config.host && origin ? {
			appName: config.host.name ?? config.name,
			url: config.host.signInUrl,
			origin
		} : null,
		theme: config.theme ? assetUrl(config.theme) : null,
		customCss: config.customCss ? assetUrl(config.customCss) : null,
		mcp: config.mcp ?? true,
		name: config.name,
		label: config.label ?? null,
		logo: config.logo ? {
			src: assetUrl(config.logo.src),
			srcDark: config.logo.srcDark ? assetUrl(config.logo.srcDark) : null,
			alt: config.logo.alt ?? ""
		} : null,
		favicon: config.favicon ? assetUrl(config.favicon) : null,
		backLink: config.backLink ?? null,
		colorScheme: config.colorScheme ?? "system",
		poweredBy: config.poweredBy ?? true,
		labels: {
			...DEFAULT_LABELS,
			...labels,
			votes: {
				...DEFAULT_LABELS.votes,
				...labels.votes
			},
			statuses: {
				...DEFAULT_LABELS.statuses,
				...labels.statuses
			}
		}
	};
}
function resolveHost(host, origin) {
	if (!origin) throw new Error("cherami: `host` needs `origin`, the board's public URL (the token audience)");
	if (!host.signInUrl.includes("{returnTo}")) throw new Error("cherami: `host.signInUrl` must contain {returnTo}, where the board puts its return URL");
	if (host.jwksUrl !== void 0 && !URL.canParse(host.jwksUrl)) throw new Error("cherami: `host.jwksUrl` is not a valid URL");
	const algorithms = host.algorithms ?? DEFAULT_ALGORITHMS;
	const unsafe = algorithms.filter((alg) => !ASYMMETRIC.test(alg));
	if (algorithms.length === 0 || unsafe.length > 0) throw new Error(`cherami: \`host.algorithms\` accepts public-key algorithms only (got ${unsafe.join(", ") || "none"})`);
	return {
		jwksUrl: host.jwksUrl ?? null,
		issuer: host.issuer ?? null,
		algorithms,
		adminUserIds: host.adminUserIds ?? []
	};
}
/** The subset of the board config sent to the browser. */
function publicConfig(board) {
	const { origin: _origin, host: _host, theme: _theme, customCss: _customCss, mcp: _mcp, ...rest } = board;
	return rest;
}
export { resolveConfig as a, publicConfig as i, brandUrl as n, DEFAULT_LABELS as o, defineConfig as r, brandFiles as t };
