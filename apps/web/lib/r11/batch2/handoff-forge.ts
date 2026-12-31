import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
} from "../crypto";
import { digest } from "../release-artifact";

const repository = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9][a-z0-9_.-]{0,99}$/i);
const sha = z
  .string()
  .regex(/^[a-f0-9]{40}$/)
  .refine((s) => !/^0+$/.test(s));
export const handoff = z
  .strictObject({
    schemaVersion: z.literal(1),
    forge: z.literal("github"),
    sourceRepo: repository,
    targetRepo: repository,
    sourceSha: sha,
    targetBase: sha,
    summary: z.string().trim().min(1).max(2048),
  })
  .refine((x) => x.sourceRepo.toLowerCase() !== x.targetRepo.toLowerCase());
const envelope = z.strictObject({
  workspace: z.uuid(),
  actor: z.string().min(1),
  deliveryId: digest,
  input: handoff,
});
export const signed = z.strictObject({ body: envelope, signature: digest });
export type Transfer = z.infer<typeof signed>;
const configSchema = z.strictObject({
  workspace: z.uuid(),
  sourceRepo: repository,
  targetRepo: repository,
  token: z.string().min(1),
  key: z.string().min(32),
});
type Config = z.infer<typeof configSchema>;
export function configFor(workspace: string, input: z.infer<typeof handoff>) {
  const config = configSchema.parse(
    JSON.parse(process.env.R11_GITHUB_HANDOFF ?? "null"),
  );
  if (
    workspace !== config.workspace ||
    input.sourceRepo !== config.sourceRepo ||
    input.targetRepo !== config.targetRepo
  )
    return null;
  return config;
}
export function seal(body: Transfer["body"], key: string): Transfer {
  return {
    body,
    signature: hmacSha256Hex("handoff-v1/" + canonicalChecksum(body), key),
  };
}
// Verify a copy read from the recipient without trusting a sender-supplied destination.
export function verifyRecipient(
  value: unknown,
  expected: Transfer["body"],
  key: string,
) {
  const parsed = signed.safeParse(value);
  return (
    parsed.success &&
    canonicalChecksum(parsed.data.body) === canonicalChecksum(expected) &&
    constantTimeEqualHex(parsed.data.signature, seal(expected, key).signature)
  );
}
const ref = z.object({
  ref: z.string(),
  object: z.object({ type: z.literal("commit"), sha }),
});
const commit = z.object({ sha, tree: z.object({ sha }) });
const message = "Multica handoff v1\n\n";
export class DeliveryConflict extends Error {}
export async function deliver(
  record: Transfer,
  config: Config,
  signal: AbortSignal,
) {
  const { workspace, input, deliveryId } = record.body;
  if (
    workspace !== config.workspace ||
    input.sourceRepo !== config.sourceRepo ||
    input.targetRepo !== config.targetRepo ||
    !verifyRecipient(record, record.body, config.key)
  )
    throw new DeliveryConflict();
  const branch = "r11/handoff-" + deliveryId;
  const fullRef = "refs/heads/" + branch;
  const stop = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
  async function github(repo: string, path: string, data?: unknown) {
    const response = await fetch(
      "https://api.github.com/repos/" + repo + "/git/" + path,
      {
        method: data ? "POST" : "GET",
        cache: "no-store",
        redirect: "error",
        signal: stop,
        headers: {
          authorization: "Bearer " + config.token,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
        },
        body: data ? JSON.stringify(data) : undefined,
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 && path.startsWith("ref/")) return null;
      if (
        (response.status === 422 || response.status === 409) &&
        path === "refs"
      )
        return null;
      throw Error("Forge rejected request");
    }
    return await response.json();
  }
  const getRef = async () => {
    const result = await github(input.targetRepo, "ref/heads/" + branch);
    if (result === null) return null;
    const row = ref.parse(result);
    if (row.ref !== fullRef) throw new DeliveryConflict();
    return row.object.sha;
  };
  const source = commit.parse(
    await github(input.sourceRepo, "commits/" + input.sourceSha),
  );
  const base = commit.parse(
    await github(input.targetRepo, "commits/" + input.targetBase),
  );
  if (base.sha !== input.targetBase || source.sha !== input.sourceSha)
    throw new DeliveryConflict();
  let tip = await getRef();
  if (!tip) {
    // Leave the destination tree unchanged. Only create a new ref. Reconcile
    // a racing create or lost reply by reading the ref from the recipient.
    const created = commit.parse(
      await github(input.targetRepo, "commits", {
        tree: base.tree.sha,
        parents: [input.targetBase],
        message: message + JSON.stringify(record),
      }),
    );
    if (created.tree.sha !== base.tree.sha) throw new DeliveryConflict();
    await github(input.targetRepo, "refs", { ref: fullRef, sha: created.sha });
    tip = await getRef();
    if (!tip) throw Error("Unconfirmed destination");
  }
  const actual = commit
    .extend({ parents: z.array(z.object({ sha })), message: z.string() })
    .parse(await github(input.targetRepo, "commits/" + tip));
  if (
    actual.sha !== tip ||
    actual.parents.length !== 1 ||
    actual.parents[0]?.sha !== input.targetBase ||
    actual.tree.sha !== base.tree.sha ||
    !actual.message.startsWith(message)
  )
    throw new DeliveryConflict();
  let value: unknown;
  try {
    value = JSON.parse(actual.message.slice(message.length));
  } catch {
    throw new DeliveryConflict();
  }
  if (!verifyRecipient(value, record.body, config.key))
    throw new DeliveryConflict();
  return {
    branch,
    commit: tip,
    tree: base.tree.sha,
    signature: record.signature,
  };
}
