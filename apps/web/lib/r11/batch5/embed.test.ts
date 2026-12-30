// @vitest-environment node
import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { embedSigner } from "./embed";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const signer = embedSigner(pem, "primary");
afterEach(() => vi.useRealTimers());

it("issues a standard RS256 signature and refuses tampering, key rotation and expiry", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(1800000000000));
  const value = { iss: "R11", aud: "R37", sub: "actor", tid: "ws", did: "workspace-usage",
    scope: "readonly", jti: "session", iat: 1800000000, exp: 1800000060 } as const;
  const token = signer.sign(value);
  const [first, second, signature] = token.split(".");
  expect(JSON.parse(Buffer.from(first!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT", kid: "primary" });
  expect(verify("RSA-SHA256", Buffer.from(first + "." + second), publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
  expect(signer.read(token)).toEqual(value);
  expect(signer.read(token + "=")).toBeNull();
  expect(signer.read(token + ".extra")).toBeNull();
  expect(signer.read(token.replace(second!, "other"))).toBeNull();
  expect(embedSigner(pem, "next").read(token)).toBeNull();
  expect(signer.read(signer.sign({ ...value, iat: value.iat + 1 }))).toBeNull();
  expect(signer.read(signer.sign({ ...value, exp: value.iat + 301 }))).toBeNull();
  vi.advanceTimersByTime(60000);
  expect(signer.read(token)).toBeNull();
});
