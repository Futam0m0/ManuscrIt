/**
 * The second-instance gate (Phase 9B1).
 *
 * Only one copy of the application may run (see `app.requestSingleInstanceLock()` in
 * `src/main/index.ts`). When the user - or the Windows login item, racing a manual launch -
 * starts a second copy, that copy forwards the launch to the instance that owns the lock, and
 * the owner receives Electron's `second-instance` event. Handling it by opening the dashboard
 * is how a second launch restores and focuses the library instead of producing a second one.
 *
 * There is one wrinkle: the event can arrive *before* the owner has finished starting up, while
 * there is not yet a dashboard to focus. This small gate remembers such a request and replays
 * it once startup completes, and coalesces several early requests into a single activation, so
 * the dashboard is never created twice.
 *
 * The gate holds no Electron reference, so its queueing behaviour is covered by plain unit
 * tests.
 */

export interface DeferredActivator {
  /** Handle a launch request: invoke now when ready, otherwise remember it. */
  request(): void
  /** Startup is complete; replay a request that arrived too early. */
  markReady(): void
  isReady(): boolean
  isPending(): boolean
}

/**
 * Build a gate in front of `activate`.
 *
 * `activate` is called at most once per early request: any number of `request()` calls made
 * before `markReady()` collapse into a single call when `markReady()` runs. After that, every
 * `request()` calls `activate` immediately.
 */
export function createDeferredActivator(activate: () => void): DeferredActivator {
  let ready = false
  let pending = false
  return {
    request(): void {
      if (ready) {
        activate()
        return
      }
      pending = true
    },
    markReady(): void {
      ready = true
      if (!pending) return
      pending = false
      activate()
    },
    isReady: () => ready,
    isPending: () => pending
  }
}
