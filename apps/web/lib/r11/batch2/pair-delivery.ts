import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
} from "../crypto";
import { computeDeterministicBackoffMs } from "./domain";

const table = "agentic_human_core_f07_state_f07";
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const envelope = z.strictObject({
  specversion: z.literal("1.0"),
  id: digest,
  source: z.literal("urn:kestrel:r11:r11-f07"),
  type: z.literal("com.kestrel.r11.voice_screen_share_pair_mode.v1"),
  time: z.iso.datetime(),
  datacontenttype: z.literal("application/json"),
  subject: z.string(),
  data: z.strictObject({
    sessionId: z.uuid(),
    version: z.number().int().positive(),
    status: z.enum(["invited", "connected", "ended"]),
    mediaMode: z.enum(["voice", "voice+screen"]),
    expiresAt: z.number().int(),
    auditChecksum: digest,
    checksum: digest,
  }),
});
type Lease = {
  id: string;
  version: number;
  idempotency_key: string;
  payload_json: unknown;
  audit_checksum: string;
};
type Result = {
  id: string;
  version: number;
  state: "sent" | "pending" | "failed";
  delay: number;
};
type DeliveryConfig = {
  workspace: string;
  endpoint: string;
  signingKey: string;
  webhookKey: string;
};

// The operator configures exactly one destination per instance. This worker
// never interprets a delivery URL or credential supplied by a caller.
export class PairDelivery {
  private failures: number[] = [];
  private blockedUntil = 0;
  private readonly config: DeliveryConfig;
  constructor(
    private readonly pool: Pool,
    config: DeliveryConfig,
  ) {
    const target = new URL(config.endpoint);
    if (
      (target.protocol !== "https:" &&
        !(target.protocol === "http:" && target.hostname === "127.0.0.1")) ||
      target.username ||
      target.password ||
      target.hash ||
      target.search ||
      !z.uuid().safeParse(config.workspace).success ||
      config.webhookKey.length < 32 ||
      config.signingKey.length < 32 ||
      config.webhookKey === config.signingKey
    )
      throw Error("Invalid pair delivery configuration");
    this.config = { ...config, endpoint: target.href };
  }

  private async scoped<T>(work: (db: PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT set_config('r11.workspace_id',$1,true)", [
        this.config.workspace,
      ]);
      const value = await work(db);
      await db.query("COMMIT");
      return value;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }

  private async deliver(row: Lease): Promise<Result> {
    const { id, version } = row;
    const failed: Result = { id, version, state: "failed", delay: 0 };
    const { workspace, endpoint, signingKey, webhookKey } = this.config;
    const parsed = envelope.safeParse(row.payload_json);
    if (!parsed.success) return failed;
    const event = parsed.data;
    const seal = hmacSha256Hex(
      canonicalChecksum(["pair/outbox/v1", workspace, event]),
      signingKey,
    );
    if (
      !constantTimeEqualHex(row.audit_checksum, seal) ||
      event.subject !== workspace + "/" + event.data.sessionId ||
      row.idempotency_key !== "pair/outbox/" + event.id ||
      event.data.auditChecksum !== event.id
    )
      return failed;
    const text = JSON.stringify(event);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(1500),
        headers: {
          "content-type": "application/cloudevents+json",
          "idempotency-key": event.id,
          "x-pair-signature": "sha256=" + hmacSha256Hex(text, webhookKey),
        },
        body: text,
      });
      await response.body?.cancel();
      if (response.ok) return { id, version, state: "sent", delay: 0 };
      if (response.status !== 429 && response.status < 500) return failed;
    } catch {
      // A reply lost after delivery must reuse the signed event and receipt ID.
    }
    const now = Date.now();
    this.failures = this.failures.filter((t) => t > now - 30000);
    this.failures.push(now);
    if (this.failures.length >= 5) this.blockedUntil = now + 30000;
    // Version 2 is the first attempt. Never send more than three retries.
    if (version >= 5) return failed;
    return {
      id,
      version,
      state: "pending",
      delay: computeDeterministicBackoffMs(version - 2, 250, 5000, event.id),
    };
  }

  async dispatch() {
    if (Date.now() < this.blockedUntil)
      return { claimed: 0, sent: 0, blocked: true };
    const { workspace } = this.config;
    const claimed = await this.scoped(
      async (db) =>
        (
          await db.query<Lease>(
            `WITH due AS (
       SELECT id FROM ${table}
       WHERE tenant_id=$1 AND idempotency_key LIKE 'pair/outbox/%'
         AND status IN ('pending','leased') AND updated_at<=now()
       ORDER BY updated_at,id LIMIT 32 FOR UPDATE SKIP LOCKED
     ) UPDATE ${table} AS q SET status='leased',version=q.version+1,updated_at=now()+interval '15 seconds'
       FROM due WHERE q.id=due.id AND q.tenant_id=$1
       RETURNING q.id,q.version,q.idempotency_key,q.payload_json,q.audit_checksum`,
            [workspace],
          )
        ).rows,
    );
    if (!claimed.length) return { claimed: 0, sent: 0, blocked: false };
    // Release all locks before making an HTTP request.
    const results = await Promise.all(
      claimed.map((r) =>
        r.version > 5
          ? { id: r.id, version: r.version, state: "failed", delay: 0 }
          : this.deliver(r),
      ),
    );
    const sent = await this.scoped(
      async (db) =>
        (
          await db.query<{ status: string }>(
            `UPDATE ${table} AS q SET status=r.state,updated_at=now()+r.delay*interval '1 millisecond'
    FROM jsonb_to_recordset($2::jsonb) AS r(id uuid,version int,state text,delay int)
    WHERE q.tenant_id=$1 AND q.id=r.id AND q.version=r.version
      AND q.status='leased' AND q.idempotency_key LIKE 'pair/outbox/%' RETURNING q.status`,
            [workspace, JSON.stringify(results)],
          )
        ).rows.filter((r) => r.status === "sent").length,
    );
    return { claimed: claimed.length, sent, blocked: false };
  }
}
