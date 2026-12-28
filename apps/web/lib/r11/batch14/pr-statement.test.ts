// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { preparePullRequest, verifyPullRequest } from "../../../../../scripts/r11-pr-provenance.mjs";
import { evaluate } from "./ai-provenance";

it("attests all Git paths, deletions and model hashes and requires fresh evidence after a real rebase", () => {
  const repo = mkdtempSync(join(tmpdir(), "r11-provenance-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8", stdio: "pipe" },
    ).trim();
  const write = (path: string, body: string) => writeFileSync(join(repo, path), body);
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "test");
    return git("rev-parse", "HEAD");
  };
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ format: "pem", type: "spki" });
  vi.stubEnv("R11_PROVENANCE_PRIVATE_KEY", privateKey.export({ format: "pem", type: "pkcs8" }).toString());
  try {
    git("init", "-qb", "base");
    write("old", "removed");
    const base = commit();
    git("switch", "-qc", "feature");
    git("rm", "-q", "old");
    mkdirSync(join(repo, "ci"));
    write("lib.ts", "export const answer = 42;\n");
    write("README", "One\nTwo");
    const files = [
      { path: "README", attribution: [{ start: 1, end: 2, author: "human" }] },
      {
        path: "lib.ts",
        attribution: [{ start: 1, end: 1, author: "ai", model: "example", modelHash: "a".repeat(64) }],
      },
    ];
    const manifest = (list: unknown) =>
      write(
        "ci/provenance.json",
        JSON.stringify({ schemaVersion: 2, files: list, components: [{ name: "demo", version: "1" }] }),
      );
    manifest(files.slice(1));
    expect(() => preparePullRequest(repo, base, commit())).toThrow(/Missing attribution/);
    manifest(files);
    const head = commit();
    const input = preparePullRequest(repo, base, head);
    expect(input.removed).toEqual(["old"]);
    expect(input.files.map((f) => f.path)).toEqual(["README", "lib.ts"]);
    const signed = evaluate(input, "team");
    if ("error" in signed) throw Error(signed.error);
    expect(signed.payload).toMatchObject({ lines: 3, aiLines: 1 });
    expect(verifyPullRequest(signed.payload, pem, input, "team")).toBe(signed.payload.commitTrailer);
    expect(() => verifyPullRequest(signed.payload, pem, input, "foreign")).toThrow();
    expect(() => verifyPullRequest(signed.payload, pem, { ...input, removed: [] }, "team")).toThrow();
    const bad = structuredClone(input);
    bad.files[1]!.attribution[0].modelHash = "invalid";
    expect(evaluate(bad, "team")).toMatchObject({ code: 400 });
    expect(evaluate({ ...input, files: input.files.concat(input.files) }, "team")).toMatchObject({
      code: 400,
    });
    git("switch", "-q", "base");
    write("upstream", "upstream");
    const nextBase = commit();
    git("switch", "-q", "feature");
    git("rebase", "base");
    const next = preparePullRequest(repo, nextBase, git("rev-parse", "HEAD"));
    expect(next.files).toEqual(input.files);
    expect(next.revision).not.toBe(head);
    expect(() => verifyPullRequest(signed.payload, pem, next, "team")).toThrow();
    const fresh = evaluate(next, "team");
    if ("error" in fresh) throw Error(fresh.error);
    expect(verifyPullRequest(fresh.payload, pem, next, "team")).toBe(fresh.payload.commitTrailer);
    expect(fresh.payload.commitTrailer).not.toBe(signed.payload.commitTrailer);
    git("update-index", "--add", "--cacheinfo", "120000," + git("rev-parse", "HEAD:README") + ",pointer");
    git("commit", "-qm", "unsafe entry");
    expect(() => preparePullRequest(repo, nextBase, git("rev-parse", "HEAD"))).toThrow(
      /Unsupported Git entry/,
    );
  } finally {
    vi.unstubAllEnvs();
    rmSync(repo, { recursive: true, force: true });
  }
});
