// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useRef } from "react";
import { useConfig } from "../config-context";
import { fill } from "../format";
import { Sheet } from "./Sheet";

/** "Sign in with <app>": the host's mark (the board logo) and name. */
export function SignInButton({
  onClick,
  buttonRef,
}: {
  onClick: () => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const config = useConfig();
  const appName = config.signIn?.appName ?? config.name;
  return (
    <button
      type="button"
      className="ca-button"
      data-kind="primary"
      data-ca="sign-in-button"
      onClick={onClick}
      ref={buttonRef}
    >
      {/* The logo as a silhouette in the button's text colour, so it reads on any accent. */}
      {config.logo ? (
        <span
          className="ca-brand-mark"
          aria-hidden="true"
          style={{ maskImage: `url("${config.logo.src.replace(/"/g, "%22")}")` }}
        />
      ) : null}
      {fill(config.labels.signInWith, { app: appName })}
    </button>
  );
}

/** Shown when a visitor without a session tries to vote or post. */
export function SignInSheet(props: {
  open: boolean;
  reason: "vote" | "post";
  onClose: () => void;
  onSignIn: () => void;
  /** The control that opened the sheet; focus returns to it. */
  returnFocus: () => HTMLElement | null;
}) {
  const config = useConfig();
  const { labels } = config;
  const signIn = useRef<HTMLButtonElement>(null);
  return (
    <Sheet
      open={props.open}
      title={props.reason === "vote" ? labels.signInToVote : labels.signInToPost}
      onClose={props.onClose}
      initialFocus={signIn}
      finalFocus={props.returnFocus}
    >
      <div data-ca="sign-in-prompt">
        <p>{fill(labels.signInPromptBody, { app: config.signIn?.appName ?? config.name })}</p>
        <div className="ca-prompt-actions">
          <SignInButton onClick={props.onSignIn} buttonRef={signIn} />
          <button type="button" className="ca-button" data-kind="quiet" onClick={props.onClose}>
            {labels.notNow}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
