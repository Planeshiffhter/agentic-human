import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, it, vi, expect } from "vitest";
import { TaskBoard } from "./task-board";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("keeps a lost enqueue key and removes rows when workspace access changes", async () => {
  const keys: string[] = [];
  let denied = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    if (init?.method === "POST") {
      keys.push(new Headers(init.headers).get("idempotency-key")!);
      if (keys.length === 1) throw Error("reply lost");
      return Response.json({ idempotentReplay: true });
    }
    if (denied) return new Response(null, { status: 403 });
    return Response.json({
      items: keys.length
        ? [
            {
              id: "1",
              status: "active",
              payloadJson: {
                taskTitle: "Compile",
                agentPool: "default",
                priority: "normal",
                lease: { expiresAt: 1700000000000, workerId: "runner" },
              },
            },
          ]
        : [],
    });
  });
  render(<TaskBoard endpoint="/tasks" />);
  await screen.findByText(/No tasks/);
  fireEvent.change(screen.getByLabelText("Task"), {
    target: { value: "Compile" },
  });
  fireEvent.click(screen.getByText("Queue task"));
  await screen.findByText(/No confirmation/);
  fireEvent.click(screen.getByText("Queue task"));
  await screen.findByText("Compile");
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toEqual(keys[1]);
  expect(screen.getByText(/runner/)).toBeVisible();
  denied = true;
  fireEvent.click(screen.getByText("Refresh board"));
  await screen.findByText("Workspace access required.");
  expect(screen.queryByText("Compile")).toBeNull();
});

it("keeps the draft on conflict, changes the key for new work and refreshes on denial", async () => {
  const posts: { key: string | null; payload: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    if (init?.method !== "POST")
      return posts.length === 3
        ? new Response(null, { status: 403 })
        : Response.json({ items: [] });
    posts.push({
      key: new Headers(init.headers).get("idempotency-key"),
      payload: JSON.parse(String(init.body)),
    });
    return new Response(null, {
      status: posts.length === 1 ? 409 : posts.length === 2 ? 503 : 403,
    });
  });
  render(<TaskBoard endpoint="/tasks" />);
  await screen.findByText(/No tasks/);
  const submit = screen.getByText("Queue task");
  const task = screen.getByLabelText("Task");
  fireEvent.change(task, { target: { value: "Compile" } });
  fireEvent.change(screen.getByLabelText("Pool"), {
    target: { value: "  linux  " },
  });
  fireEvent.change(screen.getByLabelText("Priority"), {
    target: { value: "high" },
  });
  fireEvent.click(submit);
  await screen.findByText(/key conflicts/);
  expect(task).toHaveValue("Compile");
  expect(posts[0]!.payload).toEqual({
    schemaVersion: 1,
    taskTitle: "Compile",
    agentPool: "linux",
    priority: "high",
  });
  fireEvent.change(task, { target: { value: "Publish" } });
  fireEvent.click(submit);
  await screen.findByText(/No confirmation/);
  expect(posts[1]!.key).not.toEqual(posts[0]!.key);
  fireEvent.click(submit);
  await screen.findByText("Operator access required.");
  await screen.findByText("Workspace access required.");
  expect(posts[2]!.key).toEqual(posts[1]!.key);
  expect(submit).toBeDisabled();
});
