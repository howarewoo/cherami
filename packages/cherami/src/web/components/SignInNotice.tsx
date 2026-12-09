// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { Close } from "./icons";
import { SignInButton } from "./SignInSheet";

/**
 * The page-top message while signing in, when a sign-in didn't work, or when an admin action was
 * refused. Reading keeps working.
 */
export function SignInNotice() {
  const { labels } = useConfig();
  const auth = useAuth();
  if (!auth.notice) return null;
  if (auth.notice === "progress") {
    return (
      <div className="ca-notice-slot">
        <output data-ca="notice" data-tone="progress">
          <h2>{labels.signingIn}</h2>
        </output>
      </div>
    );
  }
  if (auth.notice === "refused") {
    return (
      <div className="ca-notice-slot">
        <div data-ca="notice" role="alert">
          <h2>{labels.refusedTitle}</h2>
          <button type="button" className="ca-icon-button" aria-label={labels.dismiss} onClick={auth.dismissNotice}>
            <Close />
          </button>
          <p>{labels.refusedBody}</p>
        </div>
      </div>
    );
  }
  const again = auth.notice === "again";
  return (
    <div className="ca-notice-slot">
      <div data-ca="notice" role="alert">
        <h2>{again ? labels.signInAgainTitle : labels.signInUnavailableTitle}</h2>
        <button type="button" className="ca-icon-button" aria-label={labels.dismiss} onClick={auth.dismissNotice}>
          <Close />
        </button>
        <p>{again ? labels.signInAgainBody : labels.signInUnavailableBody}</p>
        <div className="ca-notice-actions">
          {again ? (
            <SignInButton onClick={() => auth.startSignIn()} />
          ) : (
            <button type="button" className="ca-button" onClick={auth.retrySignIn}>
              {labels.retry}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
