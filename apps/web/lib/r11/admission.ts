import { randomUUID } from "node:crypto";
import { createClient } from "@redis/client";

// Redis supplies a single clock for all replicas. Each key pair shares a slot.
const admit = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - 30000)
if redis.call('ZCARD', KEYS[2]) >= 5 then return 503 end
local state = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = math.min(60, (tonumber(state[1]) or 60) + math.max(0, now - (tonumber(state[2]) or now)) / 1000)
if tokens < 1 then return 429 end
redis.call('HSET', KEYS[1], 'tokens', tokens - 1, 'at', now)
redis.call('PEXPIRE', KEYS[1], 60000)
return 200
`;

const fail = `
local t = redis.call('TIME')
redis.call('ZADD', KEYS[1], t[1] * 1000 + math.floor(t[2] / 1000), ARGV[1])
redis.call('PEXPIRE', KEYS[1], 30000)
return 1
`;

function connect() {
  const url = process.env.R11_REDIS_URL;
  if (!url || !/^rediss?:\/\//.test(url)) throw new Error("R11_REDIS_URL is required");
  const client = createClient({
    url, disableOfflineQueue: true,
    socket: { connectTimeout: 1500, reconnectStrategy: false },
  });
  client.on("error", () => console.error("R11 Redis connection error"));
  return client.connect();
}

let connection: ReturnType<typeof connect> | undefined;

async function redis() {
  const pending = connection ??= connect();
  try {
    const client = await pending;
    if (!client.isReady) throw new Error("R11 Redis unavailable");
    return client.withCommandOptions({ timeout: 1500 });
  } catch (error) {
    if (pending === connection) connection = undefined;
    throw error;
  }
}

export async function admitRequest(scope: string) {
  const client = await redis();
  const status = await client.eval(admit, { keys: [scope + ":tokens", scope + ":errors"] });
  if (status !== 200 && status !== 429 && status !== 503) throw new Error("Invalid admission result");
  return status;
}

export async function recordFailure(scope: string) {
  const client = await redis();
  await client.eval(fail, { keys: [scope + ":errors"], arguments: [randomUUID()] });
}

// Keep admission and performance summaries in distinct namespaces. Consumers
// only get the three commands needed for expiring, workspace-scoped summaries.
export const edgeSummaryStore = {
  async read(key: string) {
    return (await redis()).get(key);
  },
  async write(key: string, value: string, seconds: number) {
    await (await redis()).set(key, value, { EX: seconds });
  },
  async remove(key: string) {
    await (await redis()).del(key);
  },
};
