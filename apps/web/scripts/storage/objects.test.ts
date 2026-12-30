// @vitest-environment node
import {
  chmod,
  mkdtemp,
  readdir,
  rm,
  symlink,
  copyFile,
} from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { privateObjects } from "./objects";

it("refuses unsafe roots, overwrites, links and swapped encrypted pages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "r11-snapshot-"));
  const key = randomBytes(32).toString("hex");
  try {
    await expect(privateObjects(dir, "bad")).rejects.toThrow();
    await chmod(dir, 0o755);
    await expect(privateObjects(dir, key)).rejects.toThrow();
    await chmod(dir, 0o700);
    const store = await privateObjects(dir, key);
    const a = store("a", "job", "2024-01", "gen"),
      b = store("b", "job", "2024-01", "gen");
    await a.write("0", ["private"]);
    await expect(a.write("0", ["overwrite"])).rejects.toThrow();
    expect(await a.read("0")).toEqual(["private"]);
    const first = (await readdir(dir))[0]!;
    await b.write("0", ["private"]);
    const second = (await readdir(dir)).find((n) => n !== first)!;
    await copyFile(join(dir, first), join(dir, second));
    await expect(b.read("0")).rejects.toThrow();
    await rm(join(dir, second));
    await symlink(join(dir, first), join(dir, second));
    await expect(b.read("0")).rejects.toThrow();
    await b.discard();
    expect(await a.read("0")).toEqual(["private"]);
    await a.discard();
    expect(await readdir(dir)).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
