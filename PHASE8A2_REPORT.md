# Phase 8A2 — Isolate Real Windows Input Failure

**Status:** diagnosis complete. No source changes, no CSS changes, no commits (verified: `HEAD = eb7af2a`, only untracked file is `PHASE8A_DIAGNOSIS_REPORT.md`).

**Verdict:** A note that is genuinely exposed on the Windows desktop **does** receive real mouse input (the click reaches the renderer and ProseMirror gains DOM focus), but it **never** receives real keyboard input as shipped. The note window is a `WS_CHILD` of `Progman` carrying `WS_EX_NOACTIVATE`; a click on it therefore activates the **desktop** (or nothing), not the note. Because real keystrokes are delivered by Windows to the foreground/active window, they never reach the note. Clearing `WS_EX_NOACTIVATE` alone is **not** sufficient. The behaviour is caused by the combination of the `Progman`-child re-parenting plus the no-activate extended style, and can be fixed without turning notes into ordinary floating windows.

---

## 1. Test setup and screen coordinates

- **Application:** the real built Electron app (`electron .`), launched via the repository verify harness ([harness.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/harness.mjs)) with `--remote-debugging-port`, exactly as `scripts/verify/editor.mjs` does.
- **Display:** primary display **2560 × 1440**, Windows scale factor **1.5** (the note window is 320 × 240 CSS px → **480 × 360 physical px**, matching the measured `GetWindowRect`).
- **Notes under test:** two freshly created notes (NOTE-1 and NOTE-2), opened on the desktop. The app loaded 16 stored notes into memory; the two test notes were deleted at the end of each run via `window.devApi.deleteNote(id, true)`.
- **Attachment:** every run logged `attachment: { attached: true, mode: 'progman-interactive', host: 'Progman', hostHandle: '0x100fe', interactive: true }`.

**Measured geometry (as shipped):**

| | NOTE-1 | NOTE-2 |
|---|---|---|
| Note HWND | `0x6a0628` | `0x7e062e` |
| Parent HWND | `0x100fe` (`Progman`) | `0x100fe` (`Progman`) |
| `GetWindowRect` (physical) | `{512, 273, 992, 633}` | `{566, 318, 1046, 678}` |
| Editor DOM rect (CSS) | `{x:10, y:100.67, w:300, h:129.33}` in a 320×240 window | same |
| `scale = (right-left)/innerWidth` | `1.5` | `1.5` |
| **Click target (screen px)** | **(752, 521)** | **(806, 566)** |

The click target is the centre of the TipTap editor's `.note-editor__content`, converted from CSS to physical screen coordinates with the measured scale factor.

---

## 2. Evidence that the note was exposed

The probe minimises every visible top-level window covering the target rectangle (skipping the shell's own `Progman` / `WorkerW` / `Shell_TrayWnd` / `Shell_SecondaryTrayWnd`), then re-samples an **8 × 8 grid** of `WindowFromPoint` calls across the note rectangle and counts how many land on the note or one of its descendants.

- NOTE-1: a single top-level window titled **"Medieval Sticky Notes"** (the app's own dashboard/dev window, `0x620660`) covered the target point before exposure. After minimising it: **exposed 64/64**.
- NOTE-2: no top-level window covered the target point (`[]`); already **exposed 64/64**.
- A real-input test was only run when **exposure was 64/64 AND `WindowFromPoint` at the click point was a descendant of the note**. (The brief's rule — "Do not continue a real-input test if another window covers the target coordinates" — was enforced programmatically.)

> Note: the app's own Chromium window(s) (dashboard / dev panel) are ordinary top-level windows and are the usual thing that covers a note on this busy desktop; they were minimised for the test and restored afterwards.

---

## 3. Foreground window before and after click

| | NOTE-1 | NOTE-2 |
|---|---|---|
| Foreground **before** click | `0x70290` (a top-level `Chrome_WidgetWin_1`) | `0x0` (none) |
| Foreground **after** click | **`0x0` (none)** | **`0x0` (none)** |
| Is the note the foreground window? | **No** | **No** |
| `GetGUIThreadInfo` for the note's thread (active / focus) | `hwndActive = 0x0`, `hwndFocus = 0x0` | `hwndActive = 0x0`, `hwndFocus = 0x0` |
| `GetFocus()` (our thread) | `0x0` | `0x0` |

**Key point:** a real click inside the fully exposed note does **not** make the note (nor anything) the foreground window. The note's GUI thread reports neither an active window nor a focus window. This is the OS-level focus failure.

---

## 4. `WindowFromPoint` result

At the exact click coordinate, `WindowFromPoint` returned the note's own Chromium render widget, i.e. the click target **is** the note:

- NOTE-1: `WindowFromPoint(752,521) = 0x7d062e (Chrome_RenderWidgetHostHWND)`
  chain → `0x7d062e → 0x6a0628 (Chrome_WidgetWin_1, the note) → 0x100fe (Progman)`. `isDescendantOf(note) = true`.
- NOTE-2: `WindowFromPoint(806,566) = 0x6b0628 (Chrome_RenderWidgetHostHWND)`
  chain → `0x6b0628 → 0x7e062e (the note) → 0x100fe (Progman)`. `isDescendantOf(note) = true`.

So the hit-test unambiguously resolves to the note itself, not to a covering window.

---

## 5. Mouse and keyboard message observations

The note window lives in the Electron renderer process, so its `WndProc` cannot be subclassed from the diagnostic process and `WM_*` messages cannot be intercepted directly. The observations below are therefore derived from the observable state each message produces.

**Mouse (`WM_LBUTTONDOWN` and friends) — received:**
- After the real OS click (`SetCursorPos` + `mouse_event(LEFTDOWN/LEFTUP)`), the renderer's `document.activeElement` is:
  `{ tag: "DIV", cls: "tiptap ProseMirror note-editor__content ProseMirror-focused", inProse: true }`.
- For Chromium to hand the click to the DOM and focus the `.ProseMirror` element, the window must have received the OS mouse message. The click therefore **reached the note** even though the window is a `WS_CHILD` of `Progman` with `WS_EX_NOACTIVATE`. **Mouse input is not blocked.**

**Window activation (`WM_SETFOCUS` / foreground) — NOT granted:**
- `GetForegroundWindow` after the click is `0x0`, and `GetGUIThreadInfo` reports `hwndActive = 0x0`, `hwndFocus = 0x0`.
- Clicking a `WS_EX_NOACTIVATE` window does not activate it (documented behaviour: "the window does not become the foreground window when the user clicks it"), and because it is a `WS_CHILD` of `Progman`, the click instead resolves to the desktop. No Win32 keyboard focus is established.

**Keyboard — NOT delivered:**
- Real keystrokes were synthesised with `keybd_event` + `VkKeyScanW` (with Shift handling) — identical to a physical keyboard at the OS level.
- The unique token typed did **not** appear in the editor for either note (`landed in editor: false`).

**Interpretation:** Windows delivers `WM_KEYDOWN`/`WM_CHAR` to the thread that owns the **foreground/active** window. The note is never made foreground/active, so the keystrokes go elsewhere (the desktop/no window) and are lost. The mouse path is unaffected because `WindowFromPoint` routes the click to the deepest child window under the cursor regardless of activation.

---

## 6. Did real typing succeed? (as shipped)

**No.** As shipped, with the note fully exposed (64/64), real OS typing failed for both notes:

```
NOTE-1: real-typed "shipone8a2" landed in editor: false
NOTE-2: real-typed "shiptwo8a2" landed in editor: false
SUMMARY (as shipped): note1={typed:false, foregroundIsNote:false}  note2={typed:false, foregroundIsNote:false}
```

This confirms the Phase 8A finding under a *valid* test environment (the note was genuinely exposed, unlike the inconclusive Phase 8A attempt).

---

## 7. Did autosave succeed?

**Autosave itself works; the earlier "false" was a bug in the diagnostic script, not the app.**

Phase 8A2's first autosave checks reported `note file has token: false` while `main-process content has token: true`. Root cause of the discrepancy:

- The scripts resolved the notes folder with
  `paths?.notesDir ?? Object.values(paths).find(v => typeof v === "string" && v.includes("Notes"))`.
- [NotePaths](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts#L100-L106) has **no** `notesDir` field, and the **first** value — `root` = `…\Documents\Medieval Sticky Notes` — contains the substring `"Notes"`. So the fallback matched `root`, not `notes`, and the scripts read `…\Medieval Sticky Notes\<id>.note.json` (nonexistent) instead of `…\Medieval Sticky Notes\Notes\<id>.note.json`.

Re-run with the correct path (`paths.notes`) and the candidate fix applied to make typing land:

```
notesDir: C:\Users\Thricey Leow\Documents\Medieval Sticky Notes\Notes
NOTE-1: file exists & has token: true   main-process content has token: true
NOTE-2: file exists & has token: true   main-process content has token: true
SUMMARY: note1={typed:true,fileSaved:true,mainSaved:true}  note2={typed:true,fileSaved:true,mainSaved:true}
```

So the debounced-autosave chain ([note:set-content](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L154-L160) → [setNoteContent](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L383-L385) → [repository.update](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L152-L159) → debounced [WriteQueue](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L107-L124)) persists to disk correctly. **Autosave is not broken.** The only reason it looked broken is that the keyboard input never landed in the first place (root cause above), plus the wrong-path read in the harness.

---

## 8. Window-style / behaviour comparison (which property blocks keyboard input)

A controlled experiment isolated the cause. `WS_EX_NOACTIVATE` was changed on the **live** window at runtime (via `SetWindowLongPtrW(GWL_EXSTYLE)` + `SetWindowPos(..., SWP_FRAMECHANGED)`), then a real click + real typing was attempted.

| Variant | `WS_CHILD` of Progman? | `WS_EX_NOACTIVATE` | Explicit focus given? | Foreground after click | Real typing lands? |
|---|---|---|---|---|---|
| **A — as shipped** | yes | **present** | no | none / Progman | **No** |
| **B — clear `WS_EX_NOACTIVATE` only** | yes | cleared | no | **Progman** becomes foreground | **No** |
| **C — clear flag + explicit focus** (`SetForegroundWindow`+`SetFocus`, still a Progman child) | yes | cleared | yes | (set explicitly) | **Yes** |
| **D — unparented** (`SetParent(null)`, restored as `WS_POPUP`, flag cleared) | **no** | cleared | no | **the note** | **Yes** |

```
SUMMARY: asShipped=false  noactivateClearedStillChild=true  unparentedTopLevel=true
```

**Findings — which properties actually block input:**

- **`WS_EX_NOACTIVATE` is necessary but not sufficient.** Clearing it alone (variant B) does not help: the click then activates **`Progman`** (the desktop), so keyboard focus is still elsewhere.
- **The `WS_CHILD`-of-`Progman` relationship is the other half of the cause.** A Progman child cannot own the foreground/active state on its own; with the flag cleared, the click "falls through" to the desktop. Explicitly focusing it (variant C) or removing the child relationship (variant D) makes typing work.
- **`WS_EX_LAYERED` and `WS_EX_TOOLWINDOW` are not the cause** — they are present in all variants, including the ones where typing succeeds.
- **`SWP_NOACTIVATE` / `showInactive()`** are consistent with the intent ("never steal focus from the user") and do **not** by themselves prevent typing *once the window can be focused*; they only prevent the note from grabbing focus on show. They are not the blocking factor.
- **A Progman child *can* hold keyboard focus when focused explicitly** (variant C): `SetForegroundWindow` returned `true` and `SetFocus` returned the note HWND even though `GetForegroundWindow` still reported `Progman`. So the constraint is *activation routing*, not an absolute inability to focus.

---

## 9. Confirmed root cause

**Confirmed:** With the note as a `WS_CHILD` of `Progman` carrying `WS_EX_NOACTIVATE`:

1. A real mouse click on the exposed note **is delivered** to the note (renderer `activeElement` becomes `ProseMirror-focused`; `WindowFromPoint` resolves to the note).
2. The click does **not** activate the note — `WS_EX_NOACTIVATE` forbids it, and the `Progman`-child parenting routes activation to the desktop. `GetForegroundWindow`/`GetGUIThreadInfo` show no active/focus window.
3. Windows delivers real keyboard messages to the **foreground/active** window only, so keystrokes never reach the note → the user "cannot type".

Clearing `WS_EX_NOACTIVATE` alone (variant B) is **not** sufficient because the click then activates `Progman`. The defect is the **combination** of the no-activate extended style and the `Progman`-child re-parenting.

This is **not** a renderer/editor regression: under CDP the whole edit chain is healthy, and once the OS focus problem is removed (variants C/D, and the fix simulation) typing and autosave both work end-to-end. It is also **not** related to the Phase 7D4/7D5/7D6B/7D6D changes — the relevant window styles are long-standing (introduced with the desktop-attachment work, `776e58e`) and were not touched by those phases.

**Remaining uncertainty:**
- The exact wording of the Win32 messages could not be captured directly (the note's `WndProc` lives in another process); mouse/keyboard conclusions are inferred from the resulting focus state and rendered text, which are unambiguous.
- `SWP_NOACTIVATE` / `showInactive()` were not individually toggled in isolation; they are not implicated by the variants, but a follow-up could confirm.
- Whether the desktop icon list (`SHELLDLL_DefView`/`WorkerW`) is *above* the note in z-order varies with desktop churn (observed both exposed 64/64 and fully covered states). This affects only test exposure, not the root cause.

---

## 10. Recommended minimal fix (if one is justified)

A fix **is** justified: notes are expected to be interactive when the desktop is exposed (Phase 8A2 §4).

**Do not** convert notes into ordinary floating windows — that breaks "attached to the desktop", "behind normal windows", and "desktop icons accessible".

Minimal fix that preserves the product design (validate before shipping):

1. **Keep the `Progman`-child, layered, tool-window, behind-normal-windows behaviour** exactly as it is — including `WS_EX_LAYERED`, `WS_EX_TOOLWINDOW`, the `SWP_NOACTIVATE` raise, and `showInactive()`.
2. **Make the note focusable on demand instead of never:** stop setting `WS_EX_NOACTIVATE` as a permanent "never focus" flag (or clear it when the note is shown). Let the note become the foreground/active window **when the user clicks it**, while still not stealing focus on *show* (keep `showInactive()` so opening/restoring notes does not grab focus from the user).
3. On a real pointer-down inside the note, **explicitly grant it focus** — the exact sequence proven in variant C (`SetForegroundWindow` + `SetFocus`, with `AttachThreadInput` around it), which works **without** un-parenting the note from `Progman`. This is the smallest change that makes typing work while keeping the desktop attachment.

In short: **keep the window attached to `Progman`, but allow it to be activated/focused when clicked (variant C), rather than being permanently non-activatable.** Variant D (unparent) also works but is a larger behavioural change and is not required to satisfy the requirement.

Verification required after any fix (must use **real** OS input — `SetCursorPos`+`mouse_event` and `keybd_event`/`SendInput`, never CDP `.focus()` or `Input.insertText`):
- note exposed 64/64, `WindowFromPoint` = note descendant, then real click → note becomes foreground/active (`GetForegroundWindow` = note) and `GetGUIThreadInfo.hwndFocus` = note;
- real typing appears in the editor and (after the debounce/`dev:flush`) in `Notes\<id>.note.json`;
- typing still works after clicking the dashboard and returning, and after a move/resize;
- opening/restoring a note still does **not** steal focus from the user's current app;
- notes remain **behind** normal application windows and the desktop icons remain clickable.

---

## Appendix — evidence provenance

| Run | Purpose | Result |
|---|---|---|
| `msn_diag16.mjs` (this session) | clean **as-shipped** exposed real-input test, both notes | exposed 64/64; click reaches renderer; `foregroundIsNote = false`; typing `false` |
| `msn_diag13.mjs` (this session) | candidate fix applied + correct autosave path | typed `true`; `fileSaved = true`; `mainSaved = true` (both notes) |
| `msn_diag10.mjs` (this session) | style/behaviour variants A–D | `asShipped=false`; clear-flag-still-child `=true` (typing works); unparented `=true` |
| `msn_diag9.mjs` (this session) | clear `WS_EX_NOACTIVATE` only | typing still `false`; click activates `Progman` |
| `msn_diag8/11/12.mjs` (this session) | first real-input probes | exposure achievable (64/64); typing fails as shipped |

All probes are throwaway scripts under `%TEMP%`; **no repository file was modified**. Repo state: `HEAD = eb7af2a`, working tree clean apart from the two untracked report files.
