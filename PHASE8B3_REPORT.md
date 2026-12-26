# Phase 8B3 — Win32 Focus Cleanup Correction

Applied the two small corrections from [PHASE8B2_REVIEW.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE8B2_REVIEW.md)
to [`focusNoteWindow()`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L572-L630):
(1) guarantee the input-queue detach on every path, including a throw, and (2) report a focus
that did not take effect as a failure. No window styles, parent relationship, pointer handling,
IPC identity, or storage/autosave were touched. Nothing was committed.

---

## 1. Exact code change

Only one function changed, in one file. The success sequence is unchanged in order — attach →
`SetForegroundWindow` → `SetFocus` → `GetFocus` (verify) → detach — but the detach now lives in a
`finally`, and a non-landing focus is reported as a failure.

**Before**

```ts
export function focusNoteWindow(nativeHandle: Buffer): FocusResult {
  if (!isSupported()) return { focused: false, foreground: null }

  try {
    const api = loadWin32()
    const hwnd = bufferToHwnd(nativeHandle)
    if (isNull(hwnd) || !api.IsWindow(hwnd)) {
      return { focused: false, foreground: null, error: 'the note window is gone' }
    }

    const currentThread = api.GetCurrentThreadId()
    const foregroundBefore = api.GetForegroundWindow()

    let attachedThread = 0
    if (!isNull(foregroundBefore)) {
      const foregroundThread = api.GetWindowThreadProcessId(foregroundBefore, null)
      if (foregroundThread !== 0 && foregroundThread !== currentThread) {
        if (api.AttachThreadInput(foregroundThread, currentThread, 1)) attachedThread = foregroundThread
      }
    }

    api.SetForegroundWindow(hwnd)
    api.SetFocus(hwnd)
    const focused = api.GetFocus()

    if (attachedThread !== 0) api.AttachThreadInput(attachedThread, currentThread, 0)

    return {
      focused: toBig(focused) === toBig(hwnd),
      foreground: hex(api.GetForegroundWindow())
    }
  } catch (error) {
    return {
      focused: false,
      foreground: null,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
```

**After**

```ts
export function focusNoteWindow(nativeHandle: Buffer): FocusResult {
  if (!isSupported()) return { focused: false, foreground: null }

  // Both are needed by the `finally` below, so they are declared before the `try`: our queue
  // must be separated again on every path once it has been joined.
  let api: Win32 | null = null
  let currentThread = 0
  let attachedThread = 0

  try {
    api = loadWin32()
    const hwnd = bufferToHwnd(nativeHandle)
    if (isNull(hwnd) || !api.IsWindow(hwnd)) {
      return { focused: false, foreground: null, error: 'the note window is gone' }
    }

    currentThread = api.GetCurrentThreadId()
    const foregroundBefore = api.GetForegroundWindow()

    // ... Only when this actually succeeds is `attachedThread` set ...
    if (!isNull(foregroundBefore)) {
      const foregroundThread = api.GetWindowThreadProcessId(foregroundBefore, null)
      if (foregroundThread !== 0 && foregroundThread !== currentThread) {
        if (api.AttachThreadInput(foregroundThread, currentThread, 1)) attachedThread = foregroundThread
      }
    }

    api.SetForegroundWindow(hwnd)
    api.SetFocus(hwnd)
    const focused = api.GetFocus()

    // `SetForegroundWindow`/`SetFocus` were only *called*; `GetFocus` is the definitive check.
    const foreground = hex(api.GetForegroundWindow())
    return toBig(focused) === toBig(hwnd)
      ? { focused: true, foreground }
      : {
          focused: false,
          foreground,
          error: 'the note did not take the keyboard focus'
        }
  } catch (error) {
    return {
      focused: false,
      foreground: null,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    // Re-separate the queues whenever they were joined, even if one of the focus calls above
    // threw, so the two threads are never left attached.
    if (api && attachedThread !== 0) api.AttachThreadInput(attachedThread, currentThread, 0)
  }
}
```

Two structural moves make this work: `api`, `currentThread`, and `attachedThread` are declared
**before** the `try` (so the `finally` can see them), and the detach is the body of a `finally`
rather than a plain statement before the `return`.

---

## 2. How the `finally` cleanup works

- **Joined ⇒ detached, on every exit path.** The attach is recorded only on success:
  `if (api.AttachThreadInput(foregroundThread, currentThread, 1)) attachedThread = foregroundThread`.
  Because `attachedThread` stays `0` unless the join really happened, the `finally`
  (`if (api && attachedThread !== 0) …`) detaches **exactly the thread it joined, and only when a
  join occurred** — never a thread that was never attached.
- **Survives a throw.** If `SetForegroundWindow`, `SetFocus`, or `GetFocus` throws, control runs the
  `catch` (which returns a failure result) and then the `finally` — so the queues are still
  re-separated. Previously the detach existed only on the normal path and a throw left the two
  input queues joined.
- **Order preserved.** The `finally` executes *after* the `try`'s `return` expression is evaluated,
  i.e. after `GetFocus()` has already read the joined queue's focus. The order remains:
  attach → request foreground → request focus → verify focus → detach. The focus is therefore still
  measured while the queues are joined, which is what makes the check meaningful.
- **No detach when not attached.** On the invalid-HWND early return (`return` at the top of the
  `try`) `attachedThread` is still `0`, so the `finally` is a no-op — it does not call
  `AttachThreadInput(…, 0)` for a join that never happened.
- **`api` may be null.** If `loadWin32()` itself throws, `api` is still `null`; the `finally` guard
  `if (api && …)` prevents a null dereference. (That path is unreachable in practice because
  `isSupported()` guards non-Windows first.)

---

## 3. How failed focus is reported

- **`GetFocus() === hwnd` remains the definitive success check.** The result is
  `toBig(focused) === toBig(hwnd)`, exactly as before — nothing relies on the return values of
  `SetForegroundWindow`/`SetFocus`.
- **A call that did not take effect is a failure.** When the note did not end up holding the
  keyboard, the function now returns `{ focused: false, foreground, error: 'the note did not take
  the keyboard focus' }` instead of a bare `{ focused: false, foreground }`. Calling
  `SetForegroundWindow`/`SetFocus` is never reported as success on its own.
- **Success is unchanged:** `{ focused: true, foreground }` with no error field, exactly the shape
  the Phase 8B callers already expect.
- **Invalid-HWND handling preserved:** the `isNull(hwnd) || !api.IsWindow(hwnd)` early return still
  yields `{ focused: false, foreground: null, error: 'the note window is gone' }`, and the platform
  guard (`!isSupported()`) and the `catch` fallback are unchanged.

`FocusResult` was not changed (`focused: boolean; foreground: string | null; error?: string`), so
no other module needed touching.

---

## 4. Test results and individual harness counts

| Check | Command | Result |
| --- | --- | --- |
| TypeScript typecheck | `npm run typecheck` | **0 errors** |
| Unit tests | `npm test` | **359 passed / 0 failed** |
| Production build | `npm run build` (typecheck + `electron-vite build`) | **0 errors** |
| Verification harnesses | `npm run verify` | **exit 0** |

Individual harness counts from `npm run verify`:

| Harness | Passed | Failed |
| --- | --- | --- |
| `desktop.mjs` | 44 | 0 |
| `editor.mjs` | 142 | 0 |
| `dashboard.mjs` | 21 | 0 |
| `paper.mjs` | 146 | 0 |
| `smoke.mjs` | 38 | 0 |
| **Total** | **391** | **0** |

---

## 5. Real Windows input results

Re-ran the Phase 8B real-input probe (throwaway script, `%TEMP%\phase8b_probe.mjs`) against the
**rebuilt** application. The probe delivers **real Windows mouse** (`SetCursorPos` + `mouse_event`)
and **real Windows keyboard** (`keybd_event` + `VkKeyScanW`); CDP is the control plane only. It
temporarily minimises covering windows to expose the desktop and restores them afterwards.

**Result: 32 passed, 0 failed** (`%TEMP%\phase8b_probe.txt`, `date: 2026-12-26T09:07:55.110Z`).

| Required re-test | Evidence | Result |
| --- | --- | --- |
| Click + type in the **first** note | `keyboardFocus=0xb60534` (the note) while `foreground=0x100fe` (Progman by design); real-typed `"arkfirst8"` landed (`len 118->127`); autosaved (`contains token=true`) | **PASS** |
| Click + type in the **second** note | `keyboardFocus=0xa4045a` (note B); real-typed `"borksecond8"` landed; did **not** receive note A's text; autosaved | **PASS** |
| **Switching** between notes | A tail `…switcha8twoswitcha8rkfirst8` (only its own); B tail `…bswitchb8orksecond8` (only its own); files hold only their own text | **PASS** |
| **Opening** a note without stealing focus | dashboard focused (`foreground=0x1f0674 dashboard=0x1f0674`); opening a note left it focused; then a real click + typing still lands | **PASS** |
| **Normal windows covering** notes | dashboard `z=45` < progman `z=230`; a click over the covered note went to the covering window; the note received no keystrokes and did not rise | **PASS** |

Also re-confirmed in the same run: header drag moves the note (`(1,0)→(106,75)`), a corner drag
resizes it (`480×360→600×450`), typing still works after move+resize, and note focus/typing/autosave
still work after a dashboard round-trip (Test G).

**Autosave evidence:** the typed tokens were read back from the real note files after each step —
`contains token=true` for note A and note B, and again after the dashboard round-trip. Files used
this run:

- Note A: `C:\Users\Thricey Leow\Documents\Medieval Sticky Notes\Notes\note-640f3cbc-1015-46bc-a760-07d54f723e50.note.json`
- Note B: `C:\Users\Thricey Leow\Documents\Medieval Sticky Notes\Notes\note-a52868ff-eb9e-4d37-93b9-37071124c723.note.json`

The focusing behaviour is unchanged from Phase 8B (as expected — the correction only affects the
cleanup path and the failure message, not the successful sequence), so real typing and autosave
still work while the OS foreground stays the desktop.

---

## 6. Exact files changed (by Phase 8B3)

- [src/main/windows/desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L572-L630) — **only** `focusNoteWindow()`; the detach moved into a `finally`, and a non-landing focus now returns a descriptive `error`. Nothing else in the file was modified.

No other source file was touched by this phase. The other modified files in the working tree
(`index.ts`, `noteManager.ts`, `preload/index.ts`, `NoteWindow.tsx`, `global.d.ts`,
`scripts/verify/desktop.mjs`) are the pre-existing Phase 8B change set and were left as-is.

---

## Status

Corrections applied and verified (typecheck, `npm test` 359/0, production build, `npm run verify`
391/0, and the real Windows input probe 32/0). **No commit was made.** Stopping for review.
