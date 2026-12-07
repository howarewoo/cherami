import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { Close } from "./icons";
import { SignInButton } from "./SignInSheet";

/** The page-top message while signing in, or when a sign-in didn't work. Reading keeps working. */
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
