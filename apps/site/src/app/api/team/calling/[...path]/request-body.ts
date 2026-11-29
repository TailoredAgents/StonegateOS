export async function readBoundedTeamBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return "{}";
  let size = 0;
  const chunks: Uint8Array[] = [];
  const timeout = setTimeout(() => {
    void reader.cancel("deadline");
  }, 10000);
  const deadline = Date.now() + 10000;
  try {
    while (true) {
      const part = await reader.read();
      if (Date.now() >= deadline) throw new Error("Body read timed out");
      if (part.done) break;
      size += part.value.length;
      if (size > 131072) {
        await reader.cancel();
        throw new Error("Body too large");
      }
      chunks.push(part.value);
    }
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}
