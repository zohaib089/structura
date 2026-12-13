/**
 * Memory held by the current isolate: its V8 heap plus its external memory (WASM linear memory, buffers).
 *
 * `process.memoryUsage().rss` is not usable for a per-worker budget. Inside a worker thread it reports the RSS of
 * the whole process: the main thread, every other worker and the accumulated graph. On a large repository the main
 * thread alone passes the 768 MiB default, so every later file was reported as `memory-limit` and the pool
 * recycled its worker after every file.
 */
export function isolateMemoryBytes(): number {
  const usage = process.memoryUsage()
  return usage.heapUsed + usage.external
}
