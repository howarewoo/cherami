import { r as parseLocation } from "./location-CrVlNbII.js";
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
	searchLabel: "Search posts",
	searchPlaceholder: "Search posts",
	clearSearch: "Clear search",
	searchEmptyTitle: "No ideas match “{query}” yet",
	searchEmptyBody: "Try other words. If it’s new, post it so others can vote for it.",
	searchCount: {
		one: "{n} post matches “{query}”",
		other: "{n} posts match “{query}”"
	},
	searchCountMore: "Showing the first {n} posts that match “{query}”",
	notFoundTitle: "This post isn’t here",
	notFoundBody: "It may have been removed, or the link is wrong.",
	loadErrorTitle: "Couldn’t load the board",
	loadErrorBody: "Check your connection, then try again.",
	retry: "Try again",
	skipToPosts: "Skip to posts",
	postedBy: "Posted by",
	statusPrefix: "Status",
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
	launchNotice: "Signed in as {name}. Not you?",
	launchAnnounce: "Signed in as {name}. If that’s not you, sign out.",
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
	adminBadge: "Admin",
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
	hiddenNoticeBody: {
		one: "Only admins can see this post. Its {n} {votes} is kept and counts again once it’s back.",
		other: "Only admins can see this post. Its {n} {votes} are kept and count again once it’s back."
	},
	refusedTitle: "That change wasn’t saved",
	refusedBody: "Your account can’t manage this board any more. Ask the board’s owner if that’s a mistake.",
	recordStatus: "Set to {status} by {name} on {date}.",
	recordOpen: "{status} since it was posted.",
	recordHidden: "Hidden by {name} on {date}.",
	recordUnhidden: "Unhidden by {name} on {date}.",
	recordEdited: "Edited by {name} on {date}.",
	imagesLabel: "Images",
	addImages: "Add images",
	imagesHint: "Up to {max}: JPEG, PNG, WebP or GIF, {size} each at most.",
	imagesPasteHint: "You can also paste or drop images here.",
	imagesDrop: "Drop images to add them.",
	imagesFull: "{max} of {max} added. Remove one to add another.",
	imageUploading: "Uploading, {percent}%",
	imageUploaded: "Uploaded",
	imageFailedShort: "Didn’t upload",
	removeImage: "Remove {name}",
	retryUpload: "Retry",
	retryUploadFor: "Retry uploading {name}",
	imageTooLarge: "“{name}” is over {size}, so it wasn’t added.",
	imageWrongType: "“{name}” isn’t a JPEG, PNG, WebP or GIF image, so it wasn’t added.",
	imageHeic: "“{name}” is a HEIC photo, which can’t be added. Save it as a JPEG, then add it again.",
	imagesTooMany: "Only {max} images fit, so “{name}” wasn’t added.",
	imageFailed: "“{name}” didn’t upload. Retry, or remove it.",
	imagesAdded: {
		one: "{n} image added.",
		other: "{n} images added."
	},
	imageRemoved: "Removed “{name}”.",
	imagesStillUploading: "Finishing uploads…",
	imagesNotUploaded: "One image didn’t upload. Retry it or remove it, then post.",
	imagesHeading: "Images",
	openImage: "Image {i} of {n}, enlarge",
	viewerTitle: "Image {i} of {n}",
	viewerCount: "{i} of {n}",
	previousImage: "Previous image",
	nextImage: "Next image",
	closeImage: "Close",
	imageMenuFor: "More for image {i}",
	openFullSize: "Open full size",
	removeImageAction: "Remove image",
	imageRemovedToast: "Image removed.",
	imageRestoredToast: "Image restored.",
	recordImageRemoved: "Image removed by {name} on {date}.",
	imagesCount: {
		one: "{n} image",
		other: "{n} images"
	}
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
* The board's location from its config: `url`, or `origin` (the earlier setting, for a board at
* the root of its host). Null when the config sets neither.
*/
function configLocation(config) {
	if (config.url !== void 0 && config.origin !== void 0) throw new Error("cherami: set the board's address in `url` or `origin`, not both");
	if (config.url !== void 0) return parseLocation(config.url, "url");
	if (config.origin === void 0 || config.origin === "") return null;
	const location = parseLocation(config.origin, "origin");
	if (location.basePath) throw new Error(`cherami: \`origin\` can't have a path; to serve the board under one, set \`url: "${location.url}"\` instead`);
	return location;
}
/**
* Resolves a host config into the board config. `assetUrl` maps a config asset path to the URL
* it is served from (the build copies local assets under /brand/); a path from the root of the
* host is moved under the board's base path.
*/
function resolveConfig(config, assetUrl = (path) => path) {
	const labels = config.labels ?? {};
	const location = configLocation(config);
	const origin = location?.origin ?? null;
	const basePath = location?.basePath ?? "";
	const ignored = ignoredOptions(config);
	const asset = (path) => {
		const url = assetUrl(path);
		return url.startsWith("/") && !url.startsWith("//") ? `${basePath}${url}` : url;
	};
	return {
		origin,
		url: location?.url ?? null,
		basePath,
		host: config.host ? resolveHost(config.host, origin) : null,
		signIn: config.host && origin ? {
			appName: config.host.name ?? config.name,
			url: config.host.signInUrl,
			origin,
			...config.host.autoSignIn === true ? { auto: true } : {}
		} : null,
		theme: config.theme ? asset(config.theme) : null,
		customCss: config.customCss ? asset(config.customCss) : null,
		mcp: config.mcp ?? true,
		...ignored.length > 0 ? { ignored } : {},
		images: config.images ?? false,
		name: config.name,
		label: config.label ?? null,
		logo: config.logo ? {
			src: asset(config.logo.src),
			srcDark: config.logo.srcDark ? asset(config.logo.srcDark) : null,
			alt: config.logo.alt ?? ""
		} : null,
		favicon: config.favicon ? asset(config.favicon) : null,
		backLink: config.backLink ?? null,
		...config.newPostNote ? { newPostNote: checkNewPostNote(config.newPostNote) } : {},
		colorScheme: config.colorScheme ?? "system",
		labels: {
			...DEFAULT_LABELS,
			...withoutPoweredBy(labels),
			votes: {
				...DEFAULT_LABELS.votes,
				...labels.votes
			},
			imagesAdded: {
				...DEFAULT_LABELS.imagesAdded,
				...labels.imagesAdded
			},
			imagesCount: {
				...DEFAULT_LABELS.imagesCount,
				...labels.imagesCount
			},
			searchCount: {
				...DEFAULT_LABELS.searchCount,
				...labels.searchCount
			},
			hiddenNoticeBody: typeof labels.hiddenNoticeBody === "string" ? {
				one: labels.hiddenNoticeBody,
				other: labels.hiddenNoticeBody
			} : {
				...DEFAULT_LABELS.hiddenNoticeBody,
				...labels.hiddenNoticeBody
			},
			statuses: {
				...DEFAULT_LABELS.statuses,
				...labels.statuses
			}
		}
	};
}
function resolveHost(host, origin) {
	if (!origin) throw new Error("cherami: `host` needs `url`, the board's public address (the token audience)");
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
/** The New post note, as written, once its link is a full http(s) address. */
function checkNewPostNote(note) {
	const href = note.link?.href;
	if (href !== void 0 && !(URL.canParse(href) && /^https?:$/.test(new URL(href).protocol))) throw new Error("cherami: `newPostNote.link.href` must be a full http(s) address, such as https://example.com/issues");
	return note;
}
/** The subset of the board config sent to the browser. */
function publicConfig(board) {
	const { origin: _origin, url: _url, host: _host, theme: _theme, customCss: _customCss, mcp: _mcp, ignored: _ignored, ...rest } = board;
	return rest;
}
/** The deprecated `labels.poweredBy`, dropped: the notice's text is fixed. */
function withoutPoweredBy(labels) {
	const { poweredBy: _poweredBy, ...rest } = labels;
	return rest;
}
/** Options a config sets that no longer do anything (deprecated, kept so old configs still compile). */
function ignoredOptions(config) {
	return [...config.poweredBy !== void 0 ? ["poweredBy"] : [], ...config.labels?.poweredBy !== void 0 ? ["labels.poweredBy"] : []];
}
export { publicConfig as a, defineConfig as i, brandUrl as n, resolveConfig as o, configLocation as r, DEFAULT_LABELS as s, brandFiles as t };
