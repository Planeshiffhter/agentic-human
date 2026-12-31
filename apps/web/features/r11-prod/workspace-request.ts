import { getCurrentWsId } from "@multica/core/platform";

export function workspaceRequest(path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  const workspace = getCurrentWsId();
  if (workspace) headers.set("x-workspace-id", workspace);
  else headers.delete("x-workspace-id");
  if (/^\/api\/v2\/r11\/(sync-hub|co-editing-presence|crdt-multiplayer)(\?|$)/.test(path) && typeof document !== "undefined") {
    const read = (name: string) => document.cookie.split(/;\s*/).find(pair => pair.startsWith(name + "="))?.slice(name.length + 1);
    const csrf = read("multica_csrf_session") || read("multica_csrf");
    if (csrf) headers.set("x-csrf-token", csrf);
    return fetch(path, { ...init, credentials: "same-origin", headers, redirect: "error" });
  }
  return fetch(path, { ...init, credentials: "same-origin", headers });
}
