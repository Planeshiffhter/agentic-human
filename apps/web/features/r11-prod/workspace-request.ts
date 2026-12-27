import { getCurrentWsId } from "@multica/core/platform";

export function workspaceRequest(path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  const workspace = getCurrentWsId();
  if (workspace) headers.set("x-workspace-id", workspace);
  else headers.delete("x-workspace-id");
  return fetch(path, { ...init, credentials: "same-origin", headers });
}
