import { expect, it } from "vitest";
import { parseImport } from "./import-source";
import type { F19CreateSchema } from "./domain";
import type { z } from "zod";
const parse = (
  sourceFormat: z.infer<typeof F19CreateSchema>["sourceFormat"],
  content: string,
) =>
  parseImport({
    templateName: "test",
    sourceId: "docs",
    sourceFormat,
    content,
  });
it("supports quoted CSV, JSON, Linear exports and deterministic Markdown IDs", () => {
  expect(
    parse(
      "csv",
      'id,title,description\r\na,"one, two","first\n""second"""\r\nb,short',
    ),
  ).toEqual([
    {
      id: "a",
      title: "one, two",
      description: 'first\n"second"',
      priority: "none",
    },
    { error: "INVALID_ROW" },
  ]);
  expect(
    parse("json", '[{"id":"a","title":"task"},{"id":"bad","title":" "}]'),
  ).toMatchObject([{ title: "task" }, { error: "INVALID_ROW" }]);
  expect(
    parse(
      "linear",
      '{"issues":{"nodes":[{"id":"A","title":"open","priority":2},{"title":"bad"}]}}',
    ),
  ).toMatchObject([{ id: "A", priority: "high" }, { error: "INVALID_ROW" }]);
  expect(parse("markdown", "- [ ] One")).toEqual(parse("markdown", "* One"));
  expect(parse("markdown", "- One\nmalformed")).toMatchObject([
    { title: "One" },
    { error: "INVALID_ROW" },
  ]);
});
it("rejects malformed or excessive files and untrusted fields", () => {
  for (const csv of [
    'id,title\na,"unclosed',
    'id,title\na,"closed"x',
    'id,title\na,b"d',
    "id,id\na,b",
    "id,unknown\na,x",
    "id,title,description,priority,extra\na,x,a,b,c",
  ])
    expect(parse("csv", csv)).toBeNull();
  for (const s of [
    "{}",
    "[]",
    "no",
    "null",
    JSON.stringify(Array(1001).fill({})),
  ])
    expect(parse("json", s)).toBeNull();
  expect(
    parse(
      "json",
      JSON.stringify([
        { id: "a", title: "bad", workspace_id: "other" },
        { id: "b", title: "no\0" },
      ]),
    ),
  ).toEqual([{ error: "INVALID_ROW" }, { error: "INVALID_ROW" }]);
});
