/**
 * A debounced, serialised write queue.
 *
 * Autosave fires while a note is being dragged or resized, so the queue has two jobs:
 *
 *  - **Debounce.** Rapid changes to the same key collapse into a single write that runs
 *    once the changes stop (or as soon as `flushAll` / `writeNow` asks for one). Nothing
 *    touches the disk on every mouse movement.
 *  - **Serialise.** Writes for one key never overlap. A write is only started after the
 *    previous one for that key has settled, and it reads the state *as it is at that
 *    moment*, so an older snapshot can never land on disk after a newer one.
 *
 * This module deliberately imports nothing at all, so it can be exercised directly by
 * plain Node tests.
 */

export interface WriteQueueOptions {
  /** How long to wait after the last `schedule` before writing. */
  delayMs?: number
  /** Perform the write for one key. May return a promise; rejections go to `onError`. */
  write: (key: string) => void | Promise<void>
  /** Called for any error a write throws. Failures never reject a `flush`. */
  onError?: (key: string, error: unknown) => void
}

export interface WriteQueue {
  /** Ask for a write of `key` after the debounce delay. Repeated calls coalesce. */
  schedule(key: string): void
  /** Write `key` immediately, ignoring the debounce delay. Resolves when it is done. */
  writeNow(key: string): Promise<void>
  /** Write every key that has a pending, debounced write, then wait for all writes. */
  flushAll(): Promise<void>
  /** Drop any pending, debounced write for `key` without writing. */
  cancel(key: string): void
  /** Resolve once any write already in flight for `key` has finished. */
  settled(key: string): Promise<void>
  /** True while `key` has a pending timer or an unfinished write. */
  isPending(key: string): boolean
  /** Every key with a pending timer or an unfinished write. */
  pendingKeys(): string[]
  /** Drop every pending timer. Writes already in flight are not cancelled. */
  dispose(): void
}

export function createWriteQueue(options: WriteQueueOptions): WriteQueue {
  const delayMs = options.delayMs ?? 400
  const write = options.write
  const onError = options.onError ?? ((): void => undefined)

  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Tail of each key's write chain. Never rejects, so awaiting it is always safe. */
  const chains = new Map<string, Promise<void>>()

  function clearTimer(key: string): void {
    const timer = timers.get(key)
    if (timer === undefined) return
    clearTimeout(timer)
    timers.delete(key)
  }

  function runWrite(key: string): Promise<void> {
    return Promise.resolve()
      .then(() => write(key))
      .then(
        () => undefined,
        (error) => {
          onError(key, error)
        }
      )
  }

  /** Append a write for `key` to its chain, so writes for one key never overlap. */
  function enqueue(key: string): Promise<void> {
    const previous = chains.get(key) ?? Promise.resolve()
    const next = previous.then(() => runWrite(key))
    chains.set(key, next)
    void next.then(() => {
      // Only clear the entry if nothing newer was queued in the meantime.
      if (chains.get(key) === next) chains.delete(key)
    })
    return next
  }

  return {
    schedule(key) {
      clearTimer(key)
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key)
          void enqueue(key)
        }, delayMs)
      )
    },

    writeNow(key) {
      clearTimer(key)
      return enqueue(key)
    },

    async flushAll() {
      const pending = [...timers.keys()]
      for (const key of pending) clearTimer(key)
      const queued = pending.map((key) => enqueue(key))
      const inFlight = [...chains.values()]
      await Promise.all([...queued, ...inFlight])
    },

    cancel(key) {
      clearTimer(key)
    },

    settled(key) {
      return chains.get(key) ?? Promise.resolve()
    },

    isPending(key) {
      return timers.has(key) || chains.has(key)
    },

    pendingKeys() {
      return [...new Set([...timers.keys(), ...chains.keys()])]
    },

    dispose() {
      for (const key of [...timers.keys()]) clearTimer(key)
    }
  }
}
