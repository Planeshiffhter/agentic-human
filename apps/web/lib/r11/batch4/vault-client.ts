// Web Crypto only. A saved recovery key is kept by the user, never the service.
export type Envelope = {
  objectId: string;
  epoch: number;
  keyId: string;
  algorithm: "A256GCM";
  iv: string;
  ciphertext: string;
};
function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function decode(text: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw Error("Invalid encoding");
  const out = Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  if (encode(out) !== text) throw Error("Invalid encoding");
  return out;
}
export function newRecoveryKey() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}
async function importKey(recovery: string) {
  const bytes = decode(recovery);
  try {
    if (bytes.length !== 32) throw Error("Invalid key");
    const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
    const keyId = encode(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    );
    return { key, keyId };
  } finally {
    bytes.fill(0);
  }
}
function aad(
  workspace: string,
  objectId: string,
  epoch: number,
  keyId: string,
) {
  return new TextEncoder().encode(
    JSON.stringify(["r11-vault-v1", workspace, objectId, epoch, keyId]),
  );
}
export async function seal(
  workspace: string,
  objectId: string,
  epoch: number,
  recovery: string,
  secret: string,
): Promise<Envelope> {
  const { key, keyId } = await importKey(recovery);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(secret);
  try {
    if (!plain.length || plain.length > 8000) throw Error("Invalid value");
    const data = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: aad(workspace, objectId, epoch, keyId),
      },
      key,
      plain,
    );
    return {
      algorithm: "A256GCM",
      objectId,
      epoch,
      keyId,
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(data)),
    };
  } finally {
    plain.fill(0);
  }
}
export async function unseal(
  workspace: string,
  envelope: Envelope,
  recovery: string,
) {
  const { key, keyId } = await importKey(recovery);
  const { objectId, epoch, iv, ciphertext, algorithm } = envelope;
  if (keyId !== envelope.keyId || algorithm !== "A256GCM")
    throw Error("Key mismatch");
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: decode(iv),
        additionalData: aad(workspace, objectId, epoch, keyId),
      },
      key,
      decode(ciphertext),
    ),
  );
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } finally {
    plain.fill(0);
  }
}
export async function rotate(
  workspace: string,
  previous: Envelope,
  oldKey: string,
  nextKey: string,
) {
  if (oldKey === nextKey) throw Error("A new key is required");
  const text = await unseal(workspace, previous, oldKey);
  return seal(workspace, previous.objectId, previous.epoch + 1, nextKey, text);
}
