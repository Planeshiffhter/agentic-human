// MurmurHash3 x86_32 on UTF-8. Cohorts need a reproducible non-secret hash.
export function murmur32(value: string, seed = 0) {
  const bytes = new TextEncoder().encode(value);
  const data = new DataView(bytes.buffer);
  const mix = (word: number) => {
    const k = Math.imul(word, 0xcc9e2d51);
    return Math.imul((k << 15) | (k >>> 17), 0x1b873593);
  };
  let hash = seed;
  const end = bytes.length - (bytes.length % 4);
  for (let i = 0; i < end; i += 4) {
    hash ^= mix(data.getUint32(i, true));
    hash = (Math.imul((hash << 13) | (hash >>> 19), 5) + 0xe6546b64) | 0;
  }
  let tail = 0;
  for (let i = end; i < bytes.length; i++)
    tail |= data.getUint8(i) << ((i - end) * 8);
  if (end !== bytes.length) hash ^= mix(tail);
  hash ^= bytes.length;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

// A rollback changes eligibility only. Never incorporate a rule version,
// rollout percentage or the current replica into the subject's identity.
export function evaluateRollout(rule: {
  tenantId: string;
  flagKey: string;
  subjectKey: string;
  rolloutPercent: number;
  variants: readonly string[];
  disabled: boolean;
}) {
  const identity = JSON.stringify([
    rule.tenantId,
    rule.flagKey,
    rule.subjectKey,
  ]);
  const bucket = murmur32(identity) % 100;
  const enabled = !rule.disabled && bucket < rule.rolloutPercent;
  const index = enabled ? murmur32(identity, 1) % rule.variants.length : 0;
  return {
    bucket,
    enabled,
    assignedVariant: rule.variants[index] ?? "control",
  };
}
