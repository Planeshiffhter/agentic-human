import { z } from "zod";
import { sha256Hex } from "../crypto";
import type { F19CreateSchema } from "./domain";

const field = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((x) => !x.includes("\0") && x.isWellFormed());
const item = z.strictObject({
  id: field(128),
  title: field(300),
  description: z
    .string()
    .max(10000)
    .refine((x) => !x.includes("\0") && x.isWellFormed())
    .default(""),
  priority: z.enum(["none", "low", "medium", "high", "urgent"]).default("none"),
});
export type Item = z.infer<typeof item>;
export type SourceRow = Item | { error: "INVALID_ROW" };
const invalid = { error: "INVALID_ROW" } as const;

// Parse quoted fields including newlines and doubled quotes. A malformed
// document cannot be resumed safely because its row boundaries are unknown.
function csv(content: string): unknown[] {
  const rows: string[][] = [];
  let fields: string[] = [],
    text = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!;
    if (quoted) {
      if (ch !== '"') text += ch;
      else if (content[i + 1] === '"') {
        text += ch;
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (ch === "," || ch === "\r" || ch === "\n") {
      fields.push(text);
      text = "";
      closed = false;
      if (fields.length > 4) throw Error("Too many columns");
      if (ch !== ",") {
        rows.push(fields);
        fields = [];
        if (ch === "\r" && content[i + 1] === "\n") i++;
        if (rows.length > 1001) throw Error("Too many rows");
      }
    } else if (closed) throw Error("Trailing quoted data");
    else if (ch === '"') {
      if (text) throw Error("Invalid quoting");
      quoted = true;
    } else text += ch;
  }
  if (quoted) throw Error("Missing closing quote");
  fields.push(text);
  rows.push(fields);
  const names = rows.shift()!.map((n) => n.trim().toLowerCase());
  if (
    new Set(names).size !== names.length ||
    !names.includes("id") ||
    !names.includes("title") ||
    names.some((n) => !["id", "title", "description", "priority"].includes(n))
  )
    throw Error("Invalid header");
  return rows.map((row) =>
    row.length === names.length
      ? Object.fromEntries(names.map((name, index) => [name, row[index]]))
      : null,
  );
}

function linear(row: unknown) {
  if (!row || typeof row !== "object") return null;
  const x = row as Record<string, unknown>;
  const priority = x.priority ?? 0;
  return {
    id: x.id ?? x.identifier,
    title: x.title,
    description: x.description ?? "",
    priority:
      typeof priority === "number" &&
      Number.isInteger(priority) &&
      priority >= 0 &&
      priority <= 4
        ? ["none", "urgent", "high", "medium", "low"][priority]
        : null,
  };
}

export function parseImport(
  input: z.infer<typeof F19CreateSchema>,
): SourceRow[] | null {
  try {
    const { content, sourceFormat } = input;
    let rows: unknown;
    if (sourceFormat === "csv") rows = csv(content);
    else if (sourceFormat === "markdown") {
      rows = content
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => {
          const match = /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
          if (!match) return null;
          const title = match[1]!.trim();
          return { id: sha256Hex(title), title };
        });
    } else {
      const data = JSON.parse(content);
      rows =
        sourceFormat === "linear" && !Array.isArray(data)
          ? data?.issues?.nodes
          : data;
    }
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 1000)
      return null;
    return rows.map((value) => {
      const parsed = item.safeParse(
        sourceFormat === "linear" ? linear(value) : value,
      );
      return parsed.success ? parsed.data : invalid;
    });
  } catch {
    return null;
  }
}
