import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Checkpoints } from "./checkpoints";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("recovers from a lost response without duplicate saves and clears history on permission loss", async () => {
  const api = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce(Response.json({ item: { id: "one" } }))
    .mockResolvedValueOnce(
      Response.json({ items: [{ id: "one", payloadJson: { revision: 42, bytes: 50, stateSha256: "abc" } }] }),
    )
    .mockResolvedValueOnce(Response.json({ error: { code: "DOCUMENT_ACCESS_DENIED" } }, { status: 403 }));
  render(<Checkpoints endpoint="/sync" />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "document-id" } });
  const save = screen.getByText("Save checkpoint");
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost");
  fireEvent.click(save);
  expect(await screen.findByText(/Revision 42/)).toBeVisible();
  const key = (i: number) => new Headers(api.mock.calls[i]?.[1]?.headers).get("idempotency-key");
  expect(key(0)).toBeTruthy();
  expect(key(1)).toBe(key(0));
  fireEvent.click(screen.getByText("Read history"));
  await waitFor(() => expect(screen.queryByText(/Revision 42/)).toBeNull());
  expect(screen.getByRole("alert")).toHaveTextContent("DOCUMENT_ACCESS_DENIED");
});
