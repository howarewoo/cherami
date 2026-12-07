/**
 * The one place for request identity and permission checks. In this release every visitor is an
 * anonymous reader. The sign-in handoff (#2) resolves a signed-in host user here, and admin actions
 * (#3) go through `can`, so routes never inspect tokens or roles themselves.
 */
export type Viewer = { kind: "anonymous" };

export type Action = "read";

export function getViewer(_request: Request): Viewer {
  return { kind: "anonymous" };
}

export function can(_viewer: Viewer, action: Action): boolean {
  return action === "read";
}
