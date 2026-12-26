# Phase 8B2 — Final Focus Safety Review

Read-only review of the completed Phase 8B implementation. No source files were modified and
nothing was committed. All findings below come from reading the current source and from a
`git status` / `git diff` inspection (read-only).

- Reviewed: [PHASE8B_REPORT.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE8B_REPORT.md)
- Inspected: [desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts),
  [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts),
  [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts),
  [preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts),
  [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx),
  [global.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts).

---

## 1. Findings — Win32 focus cleanup

The function under review is [`focusNoteWindow()`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L572-L614). Its current shape:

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

### 1a. Is `AttachThreadInput` always detached (including on failure/throw)?

**No — there is one gap.** The detach only runs on the normal path, after
`SetForegroundWindow` / `SetFocus` / `GetFocus` all return. If any of those three calls throws,
control jumps to the `catch` at
[line 607](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L607-L613)
and the threads are **left joined**. There is no detach in the `catch` and no `finally`.

Severity is low: these are simple integer/bool koffi calls that are very unlikely to throw, and
the attach guard (`attachedThread !== 0`) is correctly used so the detach only ever targets a
successful attach. But a throw is exactly the situation where leaving two input queues coupled
is least desirable, and the fix is small (see §4, correction #1).

### 1b. Are the return values of `SetForegroundWindow`, `SetFocus`, `AttachThreadInput` checked?

- **`AttachThreadInput`** — its boolean result **is** used: it decides whether `attachedThread`
  is set and therefore whether a detach is owed
  ([lines 591, 601](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L587-L601)).
  Correct.
- **`SetForegroundWindow`** and **`SetFocus`** — their results are **not** checked. This is
  acceptable because the function does not trust them: it verifies the *outcome* with `GetFocus()`
  instead (see 1c). A failed `SetForegroundWindow`/`SetFocus` therefore cannot be mistaken for
  success. The only downside is diagnosability: such a failure returns `focused: false` with no
  `error` string (see §4, correction #2).

### 1c. Is `GetFocus()` verified against the requested HWND?

**Yes.** The success flag is `toBig(focused) === toBig(hwnd)`
([line 604](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L603-L606)) —
the function reports `focused: true` only when the keyboard focus is literally the note's HWND.
`GetFocus()` is read **before** the detach (line 599) so it observes the joined queue's real
focus; this is correct and is called out in the code comment at lines 597–598. The `hwnd`
compared against is the same one validated by `IsWindow` at line 578, so there is no
HWND-confusion risk between notes.

### 1d. Are invalid, destroyed, or hidden HWNDs handled safely?

- **Invalid / destroyed** — handled: `isNull(hwnd) || !api.IsWindow(hwnd)` returns
  `{ focused: false, foreground: null, error: 'the note window is gone' }`
  ([lines 577–580](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L577-L580)).
  This also guards against a zero/garbage buffer handle.
- **Non-Windows platform** — handled: `if (!isSupported()) return { focused: false, foreground: null }`
  ([line 573](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L573)).
- **Hidden (valid but not visible)** — **not** explicitly checked; there is no `IsWindowVisible`
  test. A hidden-but-valid note would still be given the keyboard. This is **unreachable in
  practice** via the current call path: `note:focus` is sent only from a `pointerdown` inside an
  exposed note, and a hidden note cannot receive a pointer-down. Worth recording as a low-risk
  observation (see §4, correction #3), not a defect.

### 1e. Does the function report failure accurately rather than treating an attempted focus as a success?

**Yes.** There are three distinct non-success outcomes, none of which sets `focused: true`:
unsupported platform (`focused:false`), gone/invalid HWND (`focused:false` + `error`), and
focus-that-did-not-land (`focused:false` via the `GetFocus()` comparison). An *attempted* focus
is never reported as a *successful* one. The only nits are that the "focus did not land" case
carries no `error` message, and the caller discards the result (see §3/§4).

**Summary for §1:** the focus *logic* is sound and the success signal is trustworthy. The one
substantive correction is making the `AttachThreadInput` detach unconditional (a `finally`),
because the current code can leave the two input queues joined if a call throws between attach
and detach.

---

## 2. Findings — Pointer interaction scope

### What actually triggers `noteApi.focus()`

The handler is registered on the **capture** phase of the `.note` container:

- [`<div className="note" onPointerDownCapture={handleNotePointerDown}>`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L364)
- [`handleNotePointerDown`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L155-L157) → `window.noteApi.focus()`

Because a **capture**-phase listener on an ancestor fires *before* the event reaches the target
and before any child's *bubble*-phase handler, every `pointerdown` anywhere inside `.note` calls
`noteApi.focus()` — including children that call `stopPropagation()` in their own
`onPointerDown`. So the real scope is **every pointer-down in the note window**:

| Child interaction | Element | Triggers `focus()`? | Why |
| --- | --- | --- | --- |
| Editor text | `.note__body` → `NoteEditor` | **Yes** | inside `.note`; capture fires first |
| Title input | [`.note__title`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L378-L395) (`stopPropagation` on bubble) | **Yes** | capture already ran; the child stop only blocks bubbling |
| Basic formatting toolbar | `NoteEditor` toolbar (inside `.note__body`) | **Yes** | inside `.note` |
| Quill button + palette | [`.note__quill`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L402-L413) and `QuillPalette` (child of `.note`) | **Yes** | capture fires before the button's own stopPropagation |
| Resize handles | [`.note__handle--*`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L469-L479) | **Yes** | children of `.note`; their handlers are bubble-phase |
| Header drag area | [`.note__header`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L370-L377) | **Yes** | inside `.note` |

This full coverage is **intentional** and documented in the code comment at
[lines 147–154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L147-L154)
("the press still counts when a child … stops the event from bubbling … it is sent on
pointer-down only, never on show or open").

### Does focusing on resize / drag interactions cause undesirable behaviour?

**No.** `focusNoteWindow()` performs only `AttachThreadInput` → `SetForegroundWindow` →
`SetFocus` (+ detach). It does **not** call `SetWindowPos`, does not touch z-order, does not set
`HWND_TOPMOST`, and does not change the note's parent or styles. Therefore:

- Requesting focus at the start of a **header drag** cannot move the note in the z-order or
  bring it above other windows. The drag is driven by the renderer's `setPointerCapture` plus the
  existing `note:move-by` IPC; Win32 keyboard focus does not interact with pointer capture. Phase
  8B Test F verified a real header drag (`(1,0)→(106,75)`) and a real corner resize
  (`480×360→600×450`) still work.
- Requesting focus at the start of a **resize** is likewise inert with respect to geometry and
  z-order, and is arguably *desirable* (the note should own the keyboard once the user is
  interacting with it).
- Focus is **idempotent and cheap**: repeated `SetFocus` on the already-focused note is a no-op
  at the OS level, so the broad scope does not churn focus.
- Editor text selection and button interaction are **not** prevented: `handleNotePointerDown`
  only *sends an IPC message*; it does not call `preventDefault()` or `stopPropagation()`, so the
  default selection/click behaviour of every child is preserved.

### Recommended filtering strategy

**None is necessary.** A target-based filter (e.g. only fire when the target is the editor) would
be fragile — it would have to whitelist the toolbar, title, palette, and handles individually —
and would *reduce* the desired UX (clicking a resize handle or the title should also give the
note the keyboard). The capture-phase, whole-note scope is the minimal correct approach and
should be kept as-is.

The only refinement worth considering is **optional and cosmetic**: `handleNotePointerDown` does
not check `event.button`, so a *right-click* or *middle-click* inside the note also requests
focus. Granting the note keyboard focus on a secondary-button press is harmless (the note is
already the interaction target), so this is not a defect — it is listed only for completeness
(§4, correction #5).

---

## 3. Findings — IPC and lifecycle safety

### Can a renderer request focus for another note by supplying an arbitrary ID?

**No.** The identity is derived entirely from the IPC **sender**, never from client data:

- [`note:focus`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L135-L138) is an
  `ipcMain.on` handler that takes **no payload** — there is no ID for a renderer to supply.
- It resolves the note via
  [`noteIdForEvent(event)`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L68-L70)
  → `noteIdForWindow(BrowserWindow.fromWebContents(event.sender))` →
  [`findEntryByWindow`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L106-L112),
  which matches the sending window against the managed-note registry by object identity
  (`entry.window === window`).

Consequences: a renderer can only ever request focus for the note window it actually is. Any
window not in the registry (e.g. the dashboard) resolves to `null` and the handler returns
without doing anything. This is the strongest possible form of the check — no ID is accepted at
all, so there is nothing to forge.

### Can a destroyed or closing note receive a stale focus request?

**No.** There are two independent guards:

- [`focusNote()`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L311-L315)
  looks the note up and bails if it is missing **or** `entry.window.isDestroyed()`:
  ```ts
  const entry = windows.get(noteId)
  if (!entry || entry.window.isDestroyed()) return
  focusNoteWindow(hwndOf(entry))
  ```
- `focusNoteWindow` independently re-validates the native handle with `IsWindow`
  ([lines 578](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L577-L580)),
  covering any race between the two checks.

On close, the registry entry is removed in the window's `closed` handler
([line 232](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L232-L236)),
so a `note:focus` that arrives after close finds no entry and is a no-op. A `note:focus` that
arrives *during* the close (before `closed` fires) would at worst focus a window that is about
to disappear — harmless and self-correcting.

### Do focus requests change note z-order or bring notes above ordinary windows?

**No.** `focusNoteWindow` calls only `AttachThreadInput`, `SetForegroundWindow`, `SetFocus`,
`GetFocus`, `GetWindowThreadProcessId`, `GetCurrentThreadId` — there is **no `SetWindowPos`**,
no `HWND_TOPMOST`, and no style or parent change anywhere in the function or in `focusNote`.
Notes remain `WS_CHILD` of `Progman` and stay behind ordinary windows. Phase 8B Test E confirmed
a covering window still sat above the desktop (`dashboard z=44 < progman z=228`) after the note
had been interacted with.

### Result handling (observability)

`focusNote` returns `void` and discards the `FocusResult`; the IPC handler also ignores it.
Failures (`focused:false`, or the "window is gone" error) are therefore silent. This is not a
safety issue — a failed grant simply means the note did not get the keyboard — but logging the
`!focused` case would make field diagnosis easier (§4, correction #4).

---

## 4. Recommended corrections, ranked by importance

1. **[Low–moderate] Guarantee the `AttachThreadInput` detach on the throw path.** In
   `focusNoteWindow`, move the detach into a `finally` so the two input queues are always
   re-separated even if `SetForegroundWindow` / `SetFocus` / `GetFocus` throws between attach and
   detach. Smallest safe form: declare `attachedThread` before the `try` and `try { … focus … }
   finally { if (attachedThread !== 0) api.AttachThreadInput(attachedThread, currentThread, 0) }`.
   This is the only finding with any real (if low-probability) safety consequence.

2. **[Low] Make a failed grant explainable.** Optionally check `SetForegroundWindow`'s /
   `SetFocus`'s return values and, when `GetFocus() !== hwnd`, attach a short `error` string to
   the `FocusResult` instead of returning `focused:false` with no message. The current success
   signal is already correct; this only improves diagnostics.

3. **[Very low] Optionally guard against a hidden-but-valid HWND.** `focusNoteWindow` could add
   an `IsWindowVisible(hwnd)` check before focusing. Currently unreachable through `note:focus`
   (a hidden note cannot receive a pointer-down), so this is defensive only.

4. **[Very low] Log focus failures.** `focusNote` / the `note:focus` handler could log when the
   `FocusResult.focused` is false. Observability only; no behavioural change.

5. **[Informational] Optional `event.button` filter on the pointer handler.** `handleNotePointerDown`
   fires for all mouse buttons; restricting it to the primary button would avoid requesting focus
   on a right/middle-click. Harmless as-is; listed only for completeness.

6. **[Documentation] `PHASE8B_REPORT.md` §2 omits one changed file.** The actual change set also
   modifies [global.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts)
   (adds `focus: () => void` to the `NoteApi` interface). The Phase 8B report's "Exact files
   changed" table should list it for accuracy. No code impact.

**None of these block approval.** The core safety properties — focus granted only on real
user interaction, focus verified against the correct HWND, no z-order/always-on-top change,
sender-derived note identity, and safe handling of destroyed windows — all hold.

---

## 5. Confirmation that no source files were modified

This review was **read-only**. No files were created, edited, or deleted, and nothing was
committed or staged by this review.

`git status --short` (current working tree) shows only the pre-existing Phase 8B change set and
the three untracked Phase 8 report files; the review added nothing to it:

```
 M scripts/verify/desktop.mjs
 M src/main/index.ts
 M src/main/windows/desktopIntegration.ts
 M src/main/windows/noteManager.ts
 M src/preload/index.ts
 M src/renderer/src/components/NoteWindow.tsx
 M src/renderer/src/types/global.d.ts
?? PHASE8A2_REPORT.md
?? PHASE8A_DIAGNOSIS_REPORT.md
?? PHASE8B_REPORT.md
```

The required invariants remain true in the current code:

- **Notes remain `WS_CHILD` of `Progman`** — `SetParent(hwnd, target.host)` with the Progman host
  is unchanged ([desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L390)).
- **Normal windows cover notes** — no `SetWindowPos`/topmost is introduced by the focus path, and
  the note stays a desktop child (Phase 8B Test E: dashboard above the desktop).
- **`showInactive()` remains in use** — reveal is still non-activating; the focus grant is a
  separate, click-driven path.
- **Notes are not always-on-top** — no `HWND_TOPMOST` anywhere in the change set.
- **Real OS typing and autosave work** — Phase 8B Tests A–G (real `mouse_event` + `keybd_event`)
  passed, with autosave confirmed to the real note files.

This review document itself, `PHASE8B2_REVIEW.md`, is the only new artifact produced here.

---

## Status

Review complete. No fixes implemented, no cleanup performed, no commit made. Stopping for review.
