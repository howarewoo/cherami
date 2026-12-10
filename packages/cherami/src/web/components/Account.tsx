// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Menu } from "@base-ui/react/menu";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { fill } from "../format";
import { ChevronDown } from "./icons";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((word) => [...word][0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** The header's sign-in state: a quiet Sign in for visitors, the signed-in indicator otherwise. */
export function Account() {
  const { labels } = useConfig();
  const auth = useAuth();
  if (!auth.available) return null;
  if (!auth.viewer) {
    return (
      <button
        type="button"
        data-ca="sign-in-link"
        // After Sign out in the launch banner, focus lands here: the next step for someone who isn't them.
        ref={(button) => {
          if (button && auth.takeFocusSignIn()) button.focus();
        }}
        onClick={() => auth.startSignIn()}
      >
        {labels.signIn}
      </button>
    );
  }
  const name = auth.viewer.displayName;
  return (
    <div data-ca="account">
      <Menu.Root modal={false}>
        <Menu.Trigger data-ca="account-button">
          <span className="ca-avatar" aria-hidden="true">
            {initials(name)}
          </span>
          <span className="ca-account-name" aria-hidden="true">
            {name}
          </span>
          <span className="ca-visually-hidden">
            {labels.account}: {name}
          </span>
          <ChevronDown />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="ca-menu-positioner" align="end" sideOffset={4}>
            <Menu.Popup data-ca="account-menu">
              {/*
                The summary labels a group around Sign out, so moving to Sign out announces who is
                signed in. The label stays in the tree (Base UI hides it by default) so the visible
                "Admin" can be hidden from it and the full role read once instead.
              */}
              <Menu.Group className="ca-account-group">
                <Menu.GroupLabel data-ca="account-summary" aria-hidden={undefined}>
                  <span className="ca-avatar" aria-hidden="true">
                    {initials(name)}
                  </span>
                  <p className="ca-account-summary-text">
                    <span className="ca-account-summary-name">
                      <b>{name}</b>
                      {auth.viewer.admin ? (
                        <>
                          {" "}
                          <span className="ca-admin-badge">
                            <span className="ca-admin-badge-short" aria-hidden="true">
                              {labels.adminBadge}
                            </span>
                            <span className="ca-visually-hidden">{labels.adminRole}</span>
                          </span>
                        </>
                      ) : null}
                    </span>{" "}
                    <span className="ca-account-summary-via">{fill(labels.signedInWith, { app: auth.appName })}</span>
                  </p>
                </Menu.GroupLabel>
                <Menu.Separator className="ca-menu-separator" />
                <Menu.Item data-ca="sign-out" onClick={() => void auth.signOut()}>
                  {labels.signOut}
                </Menu.Item>
              </Menu.Group>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}
