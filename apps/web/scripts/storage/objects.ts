import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath, unlink } from "node:fs/promises";
import { resolve, join } from "node:path";

const max = 16 * 1024 * 1024;

export async function privateObjects(root: string, key: string) {
  if (
    !/^[a-f0-9]{64}$/.test(key) ||
    !root ||
    root !== resolve(root) ||
    (await realpath(root)) !== root
  )
    throw Error("Invalid backup settings");
  const dir = await lstat(root);
  if (
    !dir.isDirectory() ||
    (dir.mode & 0o077) !== 0 ||
    dir.uid !== process.getuid?.()
  )
    throw Error("Private operator directory required");
  const bytes = Buffer.from(key, "hex");
  return (tenant: string, job: string, month: string, generation: string) => {
    const path = (page: string) => {
      const identity = Buffer.from(
        JSON.stringify(["r11-f17/v1", tenant, job, month, generation, page]),
      );
      const target = join(
        root,
        createHash("sha256").update(identity).digest("hex") + ".bin",
      );
      return { identity, target };
    };
    const created: string[] = [];
    return {
      async write(page: string, value: unknown) {
        const { identity, target } = path(page);
        const data = Buffer.from(JSON.stringify(value));
        if (data.length > max) throw Error("Oversized backup page");
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", bytes, iv);
        cipher.setAAD(identity);
        const body = Buffer.concat([
          iv,
          cipher.update(data),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
        const fd = await open(target, "wx", 0o600);
        created.push(target);
        try {
          await fd.writeFile(body);
          await fd.sync();
        } finally {
          await fd.close();
        }
      },
      async seal() {
        const fd = await open(root, "r");
        try {
          await fd.sync();
        } finally {
          await fd.close();
        }
      },
      async read(page: string): Promise<unknown> {
        const { identity, target } = path(page);
        const fd = await open(
          target,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const meta = await fd.stat();
          if (
            !meta.isFile() ||
            meta.nlink !== 1 ||
            meta.uid !== dir.uid ||
            (meta.mode & 0o077) !== 0 ||
            meta.size < 28 ||
            meta.size > max + 28
          )
            throw Error("Invalid private object");
          const body = await fd.readFile();
          const decipher = createDecipheriv(
            "aes-256-gcm",
            bytes,
            body.subarray(0, 12),
          );
          decipher.setAAD(identity);
          decipher.setAuthTag(body.subarray(-16));
          return JSON.parse(
            Buffer.concat([
              decipher.update(body.subarray(12, -16)),
              decipher.final(),
            ]).toString("utf8"),
          ) as unknown;
        } finally {
          await fd.close();
        }
      },
      async discard() {
        for (const file of created) await unlink(file);
      },
    };
  };
}
export type ObjectStore = Awaited<ReturnType<typeof privateObjects>>;
export type Generation = ReturnType<ObjectStore>;
