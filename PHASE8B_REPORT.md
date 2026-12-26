# Phase 8B — Restore Real Keyboard Input

Implementation of the confirmed fix so that a user can click an exposed desktop note and
immediately type with a physical keyboard, while the existing desktop integration is preserved.

This report follows the required 10-section structure. It is based on the Phase 8A and
Phase 8A2 diagnosis (real-input experiments), the implementation on `main`, and a mandatory
verification pass driven by **real Windows mouse and keyboard input** against the built
Electron application.

---

## 1. Root cause addressed

A note is attached to the Windows desktop as a `WS_CHILD` window of `Progman`
(`mode: 'progman-interactive'`). That is what keeps notes behind ordinary windows and makes the
desktop icons remain usable — but it has a consequence for input:

- When the user clicks an exposed note, `WindowFromPoint` routes the mouse message into the
  note, so the renderer really does receive the click and the ProseMirror editor receives DOM
  focus (`ProseMirror-focused`).
- However, **because the note is a child of the desktop window, the OS does not make the note
  the active/foreground window.** With the old `WS_EX_NOACTIVATE` style the click activated
  nothing at all; even with that flag cleared, Windows activates `Progman` (the desktop), not
  the note.
- Windows delivers **real keystrokes to the foreground / active window only**. So although the
  click reached the note, nothing the user typed did — the exact failure Phase 8A2 isolated.

Phase 8A2 proved the missing ingredient: a note that stays a `Progman` child receives working
keyboard input once it is **explicitly activated and focused** with the Win32 sequence
`SetForegroundWindow` + `SetFocus`; un-parenting the note was *not* required. It also showed
that simply clearing `WS_EX_NOACTIVATE` is not sufficient on its own (the click then activates
`Progman`).

Root cause, in one line: **the click never granted the note the keyboard, because a desktop
child is not activated by a click; the fix grants focus explicitly, in response to the click,
without changing the parent, the z-order or the window styles that keep the note a desktop
child behind normal windows.**

---

## 2. Exact files changed

| File | Change |
| --- | --- |
| [desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts) | Core fix: `Win32` interface and koffi bindings gained `SetForegroundWindow`, `GetFocus`, `GetWindowThreadProcessId`, `GetCurrentThreadId`, `AttachThreadInput` (lines ~132–139, ~200–209). `attachToDesktop` now **clears** `WS_EX_NOACTIVATE` when it writes the extended style (lines ~383–388). New `FocusResult` type (line 535) and new exported `focusNoteWindow()` (line 572). |
| [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) | Imports `focusNoteWindow` (line 23); new `focusNote(noteId)` (line 311) resolves the note's HWND and calls `focusNoteWindow(hwndOf(entry))`. Only ever called from `note:focus`. |
| [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) | New IPC listener `ipcMain.on('note:focus', …)` (lines 135–138) resolving the note id from the sender and calling `focusNote(noteId)`. |
| [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) | `noteApi.focus()` (lines 58–60) sends `ipcRenderer.send('note:focus')`. |
| [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) | `handleNotePointerDown` (lines 155–157) calls `window.noteApi.focus()`; wired as `onPointerDownCapture` on `.note` (line 364). Capture phase so the press still counts when a child (title field, palette, resize handle) stops propagation. |
| [desktop.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/desktop.mjs) | `NOTE_API_KEYS` gained `'focus'` so the desktop harness covers the new API surface. |

No changes were made to the note JSON schema, storage format, autosave architecture, TipTap
editing, paper appearance, toolbar, dashboard, or startup preferences. No unrelated cleanup or
refactoring.

---

## 3. Exact Win32 style / focus changes

**Extended window style (written in `attachToDesktop`).** The note keeps
`WS_EX_LAYERED | WS_EX_TOOLWINDOW` and now has `WS_EX_NOACTIVATE` **cleared**:

```ts
const exStyle = toBig(api.GetWindowLongPtrW(hwnd, GWL_EXSTYLE))
api.SetWindowLongPtrW(
  hwnd,
  GWL_EXSTYLE,
  (exStyle & ~BigInt(WS_EX_NOACTIVATE)) | BigInt(WS_EX_LAYERED) | BigInt(WS_EX_TOOLWINDOW)
)
```

- `WS_EX_NOACTIVATE` (0x08000000) — **removed** (bit cleared). Kept as a named constant so a
  stale value on a previously shown window is guaranteed cleared.
- `WS_EX_LAYERED` (0x00080000) — retained (unchanged).
- `WS_EX_TOOLWINDOW` (0x00000080) — retained (keeps notes out of the taskbar/alt-tab; unchanged).

The base style is unchanged: the note stays `WS_CHILD | WS_VISIBLE` of `Progman`, raised with
`SetWindowPos(HWND_TOP, …, SWP_NOACTIVATE | SWP_FRAMECHANGED)`. It is **not** made topmost, its
parent is **not** changed, and it is **not** re-created as an ordinary floating window. Desktop
reveal still uses `showInactive()`.

**Focus sequence (new `focusNoteWindow`).** On demand only:

```ts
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
const focused = api.GetFocus()          // read while queues are still joined
if (attachedThread !== 0) api.AttachThreadInput(attachedThread, currentThread, 0)
```

Why the extra `AttachThreadInput`: `SetForegroundWindow` normally fails unless the calling
process already owns the foreground. Joining our input queue to the foreground window's thread
for the duration of the two calls is the documented way to lift that restriction. The
attachment is undone immediately afterwards, so the two threads are never left coupled. Reading
`GetFocus()` *before* detaching is required — it reports the desktop queue's real focus; after
detaching it would report our own thread's (empty) focus. The note's parent, z-order and styles
are untouched by this function.

---

## 4. How focus is granted on user interaction

1. A genuine press on an exposed note produces a `pointerdown` on `.note`
   ([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L364)).
   It is registered on the **capture** phase, so it still fires when a child (the title field,
   the writing-settings palette, a resize handle) stops the event from bubbling.
2. `handleNotePointerDown` calls `window.noteApi.focus()`.
3. The preload sends `note:focus`; the main process resolves the note id from the sender event
   and calls `focusNote(noteId)`.
4. `focusNote` looks up **that note's** HWND and calls `focusNoteWindow(hwnd)`, which runs the
   `AttachThreadInput` → `SetForegroundWindow` → `SetFocus` → `GetFocus` → detach sequence above.

Because the sender event identifies the note, multiple notes each grant focus to **their own**
HWND; no global "last focused" state is shared, so HWNDs and focus state cannot be confused
between notes.

Focus is granted **only** on pointer-down inside a note — never on show/open, never during
drag, resize, close, or dashboard interactions. Clicking a normal application window or a
desktop icon never reaches `noteApi.focus()`, so those interactions steal no focus.

---

## 5. How opening a note avoids stealing focus

- `noteApi.focus()` is called from a `pointerdown` handler only. There is no focus call on
  mount, on show, on open, or on restore.
- Notes continue to be revealed with `window.showInactive()` and raised with
  `SWP_NOACTIVATE | SWP_FRAMECHANGED`, so the act of creating/showing a note never activates it
  or moves the foreground.
- This was verified with real input in Test D: with the dashboard (an ordinary window) focused,
  closing a note left the dashboard focused, and **opening a note did not steal focus**
  (`foreground == dashboard`). Only a subsequent *click on the exposed note* moved keyboard focus
  into the note.

---

## 6. Results for Tests A–G

All tests used **real Windows mouse** (`SetCursorPos` + `mouse_event`) and **real Windows
keyboard** (`keybd_event` + `VkKeyScanW`) against the built Electron application. CDP was used
only as the control plane (create/open/close notes, read editor text, flush autosave) — never to
deliver the input under test. Final probe run: **32 passed, 0 failed**.

| Test | Description | Result |
| --- | --- | --- |
| **A** | First note: expose, real-click the editing area, real-type a unique string | **PASS** — note A fully exposed (64/64 grid); DOM focus `ProseMirror-focused`; **OS keyboard focus** on the note (`keyboardFocus` = note hwnd, `foreground` = `Progman` by design); real-typed `"arkfirst8"` landed (len 118→127); autosaved. |
| **B** | Second note: same procedure | **PASS** — note B exposed; DOM focus; OS keyboard focus on note B; real-typed `"borksecond8"` landed; note B did **not** receive note A's text; autosaved. |
| **C** | Switch A→B→A, typing each time | **PASS** — A holds only `switcha8` / `switcha8two` (not `switchb8`); B holds only `switchb8`; each note's file holds only its own switching text. |
| **D** | Open/restore a note while another app is active | **PASS** — real click focuses the dashboard; closing a note left the dashboard focused; **opening a note did not steal focus** (`foreground == dashboard`); after reopening, a real click + typing still landed in the note. |
| **E** | Ordinary window placed over a note | **PASS** — the window covers the note at the note's click point; the ordinary window sits above the desktop (`z=44` vs progman `z=228`); a click over the covered note went to the covering window; the covered note received no keystrokes; the note did not rise. |
| **F** | Desktop interaction, drag, resize | **PASS** — `SysListView32` desktop icon list still valid; a desktop point beside the note is not covered by it; a **real header drag moves** the note `(1,0)→(106,75)`; a **real corner drag resizes** `480×360 → 600×450`; typing still works after move + resize. |
| **G** | Dashboard round-trip | **PASS** — dashboard takes/keeps focus; after the dashboard round-trip, note focus + keyboard typing still work; the note autosaved again. |

Notably, the earlier iterations of this probe failed *for real* (e.g. a drag that actually hit
the west resize handle, and a focus-measurement that could not see the desktop queue's focus);
those were fixed in the probe and re-run until the behaviour above held, so the passes above are
not merely "CDP green".

---

## 7. Real OS keyboard-input evidence

The critical evidence is that a string produced by **physical-key-equivalent OS input**
(`keybd_event` via `VkKeyScanW`) reached the note's editor, while the same probe shows the OS
foreground window remaining the **desktop** — exactly the situation in which keystrokes were
previously lost:

- Test A: `[focus A] foreground=0x100fe (note=false) keyboardFocus=0xa405ac (note=true)`, then
  real-typed `"arkfirst8"` appears in note A's editor (`len 118->127`) and autosaves.
- Test B: `foreground=0x100fe … keyboardFocus=0x60674 (note=true)`, real-typed `"borksecond8"`
  lands in note B only.
- The `keyboardFocus` value is the note's own HWND, read from the **desktop/foreground thread's
  input queue** (via `AttachThreadInput` + `GetFocus`). A plain `GetFocus()` on our own thread
  returns `0` in this situation even while real keystrokes are arriving — which is why the probe
  measures focus through the foreground thread's queue.

This distinguishes the result from a CDP-only pass: `Input.insertText` / `Input.dispatchKeyEvent`
inject into the renderer directly and would pass even if the OS never gave the note the keyboard.

---

## 8. Autosave evidence and the exact note-file path used

After each real-typed string, the probe flushed autosave and read the note file back; the typed
token was present in every case (Tests A, B, C, G). Exact note-file paths used in the run:

- Note A: `C:\Users\Thricey Leow\Documents\Medieval Sticky Notes\Notes\note-8bd7821c-9e44-46d8-9c7e-4ea656288314.note.json`
- Note B: `C:\Users\Thricey Leow\Documents\Medieval Sticky Notes\Notes\note-5fa76367-186e-46ac-87d1-6574071a79d6.note.json`

Storage format and the autosave architecture were not changed; the real keyboard text simply
flows through the existing editor → autosave path.

---

## 9. Regression test results

| Check | Command | Result |
| --- | --- | --- |
| Unit tests | `npm test` | **359 passed / 359** |
| TypeScript typecheck | `npm run typecheck` | **0 errors** |
| Production build | `npm run build` | **0 errors** |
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

The `desktop.mjs` count includes the new `focus` key added to `NOTE_API_KEYS`. As required, the
green CDP `editor.mjs` result is **not** treated as proof of real Windows keyboard input — that
proof is the real-OS probe in §6–§8.

---

## 10. Remaining limitations or failures

- **Real-OS focus measurement is indirect.** A `Progman` child does not become
  `GetForegroundWindow()` by design; keyboard focus for such a window can only be observed by
  joining the desktop/foreground thread's input queue (`AttachThreadInput` + `GetFocus`). The
  probe does this, but it is an inherent property of the desktop-child model, not a defect.
- **The real-OS probe is a throwaway script** (under `%TEMP%`), not part of the repository's
  committed harnesses, because it synthesises OS input and manipulates other windows
  (temporarily minimising coverers, then restoring them). It is not suitable as an automated CI
  gate; the repository harnesses cannot exercise a real OS input queue.
- **Environment dependence.** The verified run assumed a clean desktop at the moment of the
  real click: other windows (Firefox, TRAE, Windows Settings, the transparent "Windows Input
  Experience" overlay) were temporarily minimised and restored so the note was genuinely exposed.
  The note's own behaviour (focus on click, no focus theft on open, cover-by-normal-windows) held
  regardless, but a real user's result depends on the note actually being visible and uncovered at
  the click point — as it must be for any desktop child.
- **`SetForegroundWindow` is subject to OS foreground-lock heuristics.** The `AttachThreadInput`
  workaround is the documented mitigation and the orchestration above implements it; there is no
  platform-independent guarantee for a desktop child, so this is documented rather than
  eliminated.
- No other failures were observed; all required behaviours (1–11 from the brief) passed, and no
  source changes beyond the minimum focus-related ones were made.

---

## Status

Implementation and real-OS verification are complete. **No commit was made.** Stopping here for
review before proceeding.
