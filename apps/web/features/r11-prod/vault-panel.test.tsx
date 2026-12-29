import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { VaultPanel } from "./vault-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});

vi.mock("../../lib/r11/batch4/vault-client", () => ({
  newRecoveryKey: () => "local-only",
  seal: async (_: string, objectId: string) => ({
    objectId,
    ciphertext: "encrypted",
  }),
  unseal: async () => "decrypted",
  rotate: async () => ({ ciphertext: "changed" }),
}));
const mount = () => render(<VaultPanel endpoint="/api" />);
const prepare = () => {
  fireEvent.change(screen.getByLabelText("Secret"), {
    target: { value: "never-share" },
  });
  fireEvent.click(screen.getByText("Generate new key"));
  fireEvent.click(screen.getByLabelText("I saved the new key"));
};
it("sends an envelope only and never reuses a plaintext value across workspaces", async () => {
  const row = {
    tenantId: "team",
    id: "row",
    version: 1,
    status: "sealed",
    payload: { objectId: "local", envelope: {} },
  };
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ tenantId: "team", record: row }))
    .mockResolvedValueOnce(Response.json({ tenantId: "team", records: [row] }));
  const view = mount();
  prepare();
  fireEvent.click(screen.getByText("Seal value"));
  await screen.findByText("sealed");
  const body = String(f.mock.calls[0]?.[1]?.body);
  expect(body).not.toContain("never-share");
  expect(body).not.toContain("local-only");
  expect(screen.getByLabelText("Secret")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Current recovery key"), {
    target: { value: "local-only" },
  });
  fireEvent.click(screen.getByText("Decrypt locally"));
  await screen.findByText("decrypted");
  state.ws = "other";
  view.rerender(<VaultPanel endpoint="/api" />);
  expect(screen.queryByText("decrypted")).toBeNull();
  expect(screen.getByLabelText("Current recovery key")).toHaveValue("");
});
it("replays one ciphertext after a lost reply, supports cancellation and clears secrets on denial", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("timeout"))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockImplementation(() => new Promise(() => {}));
  mount();
  prepare();
  for (const message of [
    /Cannot confirm/,
    /object changed/,
    /Vault unavailable/,
    /Access denied/,
  ]) {
    fireEvent.click(screen.getByText("Seal value"));
    await screen.findByText(message);
  }
  expect(f.mock.calls[0]?.[1]?.body).toBe(f.mock.calls[1]?.[1]?.body);
  expect(screen.getByLabelText("Secret")).toHaveValue("");
  fireEvent.click(screen.getByText("Refresh history"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(f.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
});
