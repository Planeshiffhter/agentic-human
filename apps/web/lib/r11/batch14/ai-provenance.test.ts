import { expect, it, vi } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { evaluate } from "./ai-provenance";

it("binds attribution, inventory, workspace, commit and source to a verifiable public signature", () => {
  const report = {
    schemaVersion: 1, revision: "a".repeat(40), artifact: { revision: "a".repeat(40), path: "math.mjs",
      bytes: "ZXhwb3J0IGNvbnN0IHggPSAxOwpleHBvcnQgY29uc3QgeSA9IDI7Cg==",
      sha256: "ce762e375989b96dce8b33cdbb9abe355a86b018515fcfc770f9416b19712a24" },
    components: [{ name: "sample", version: "1.0" }],
    attribution: [{ start: 1, end: 1, author: "human" }, { start: 2, end: 2, author: "ai", model: "tool-v1" }],
  };
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  try {
    vi.stubEnv("R11_PROVENANCE_PRIVATE_KEY", "");
    expect(evaluate(report, "w")).toMatchObject({ code: 503 });
    vi.stubEnv("R11_PROVENANCE_PRIVATE_KEY", privateKey.export({ format: "pem", type: "pkcs8" }).toString());
    const decision = evaluate(report, "w");
    if ("error" in decision) throw Error(decision.error);
    const raw = Buffer.from(String(decision.payload.statementBase64), "base64");
    const signature = Buffer.from(String(decision.payload.signature), "base64");
    expect(verify(null, raw, publicKey, signature)).toBe(true);
    expect(JSON.parse(raw.toString()).predicate).toMatchObject({ revision: report.revision, workspace: "w", lines: 2, aiLines: 1 });
    expect(verify(null, Buffer.concat([raw, Buffer.from(" ")]), publicKey, signature)).toBe(false);
    expect(evaluate({ ...report, revision: "f".repeat(40) }, "w")).toMatchObject({ code: 409 });
    expect(evaluate({ ...report, attribution: report.attribution.slice(1) }, "w")).toMatchObject({ code: 400 });
    report.artifact.bytes = "ZGlmZg==";
    expect(evaluate(report, "w")).toMatchObject({ code: 400 });
  } finally { vi.unstubAllEnvs(); }
});
