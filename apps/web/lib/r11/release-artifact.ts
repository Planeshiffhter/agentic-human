import { z } from "zod";

export const revision = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/).refine(s => !/^0+$/.test(s));
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const artifactLimit = 2 * 1024 * 1024;

// Count streamed bytes too. Content-Length is optional and does not bound decoded data.
export async function readArtifact(request: Request) {
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get("content-length")) > artifactLimit) return;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, 10000);
  const started = performance.now();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (request.signal.aborted || performance.now() - started >= 10000) return;
      if (chunk.done) return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
      bytes += chunk.value.length;
      if (bytes > artifactLimit) {
        void reader.cancel().catch(() => {});
        return;
      }
      chunks.push(chunk.value);
    }
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
