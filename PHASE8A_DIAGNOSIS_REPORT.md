# Phase 8A — Diagnosis: Note Editing / Typing Failure

**Status:** Read-only diagnosis. No source, CSS, editor, Electron-window, IPC or schema changes were made. No commits. Git state preserved.
**Baseline:** `eb7af2a87a0846267457883680132a1bd4a50274` on `main` (the Phase 7D6D commit).
**Symptom reported by the user:** they can no longer type into a note in Medieval Sticky Notes.

> Headline finding: **inside the renderer the edit chain is intact** (TipTap mounted, `isEditable` true, ProseMirror `contenteditable="true"`, click → focus → typing all work when input is injected over the DevTools Protocol). The failure is at the **operating-system window boundary**: the note window is created and re-parented as a **`WS_EX_NOACTIVATE`** child of `Progman`, so a real user click never makes it the foreground window and real keystrokes are not delivered to it. This mechanism is **long-standing** (introduced in the initial commit `776e58e`), so the "regression" framing is **not supported by the evidence gathered**. A second, unresolved confound (the note was covered by other windows in every position that could be tested) means the real-input result could not be fully isolated.

---

## 1. Reproduction steps and results

All reproduction ran against the **real built application** (`npx electron .`) driven over CDP, using the existing verification infrastructure (`scripts/verify/harness.mjs`, `scripts/verify/editor.mjs`). Five independent throwaway probes were run from outside the repo (`%TEMP%\msn_diag2.mjs` … `%TEMP%\msn_diag7.mjs`); no repository file was written.

### 1a. CDP-injected input (the states the brief lists)

`msn_diag2.mjs` drove each listed state over CDP and checked whether the characters arrived in the note:

| State | Result |
|---|---|
| Open an existing note, click its text area | `typed = true` |
| Create a new note and type | `typed = true` |
| Click an existing paragraph and insert text | `typed = true` |
| Select existing text | selection established |
| Keyboard shortcut `Ctrl+A` | `selected = 133` characters |
| Close the Quill dropdown, then type | `typed = true` |
| Open **and** close the Quill dropdown, then type | `typed = true` |
| Move the note, then type | `typed = true` |
| Resize the note, then type | `typed = true` |
| Open the dashboard, return to the note, type | `typed = true` |

Final state: `hasFocus = true`, `document.activeElement` inside `.ProseMirror` (`activeInProseMirror = true`). **Every CDP-driven state passed.** This is exactly the trap the brief warns about: a successful programmatic insertion does **not** prove real keyboard input works.

### 1b. Real OS input (click + keystroke, no CDP)

`msn_diag3.mjs` moved the real cursor (`SetCursorPos`) and synthesised a genuine click (`mouse_event`) and a genuine keystroke (`keybd_event`) at the note's screen rectangle:

```
foreground BEFORE click: 0x4905c2 (Chrome_WidgetWin_1) | note hwnd 0x31062c
note is foreground before click: false
AFTER REAL CLICK (renderer): {"hasFocus":false,"active":"","activeIsEditor":false}
foreground AFTER click:  0x420660 (Chrome_WidgetWin_1)
note is foreground after click: false
AFTER REAL KEYSTROKE 'Z' (no CDP): {"hasZ":false,"len":118}
CONTROL after CDP insertText 'Y':  {"hasY":true}
SUMMARY: realClickFocusedEditor=false realKeyLanded=false noteIsForeground=false
```

A genuine click did **not** focus the editor, and a genuine keystroke did **not** land — while a CDP-injected insertion still did. The real click moved the foreground to a *different* window, showing the click did not reach the note (the note was covered — see §4b).

### 1c. Editor harness blind spot (why `npm run verify` stays green)

`scripts/verify/editor.mjs` claims it drives "the editor by real key input", but its `focusEditor` (L261–268) focuses **programmatically**:

```js
const el = document.querySelector('.note-editor__content')
el.focus()
return document.activeElement === el
```

and all text is entered with CDP `Input.insertText` (`typeText`, L271–274); `pressPoint` / `pressElement` / `pressButton` / `pressSelector` / `pressKey` / `selectAll` all use CDP `Input.*`. Section 1's "the editor can be focused for typing" assertion therefore passes even when no real user could ever focus it. **The harness cannot detect an OS-level focus/activation failure.**

**Conclusion of §1:** the failure is not reproducible with CDP input, and is reproducible (once) with real OS input — but that real-input run is confounded by window coverage (§4b).

---

## 2. Does the issue affect new and existing notes?

Over CDP, **both** new and existing notes behaved identically and correctly — no state in §1a failed. The evidence available **does not** distinguish new notes from existing notes as the trigger. `msn_diag3` (real input) failed for the one existing note it opened, but for a **window-level** reason (below), not because of the note's data. **The problem is not note-data-specific; it is a property of the note *window*.**

---

## 3. Exact observed editor state

Captured over CDP in `msn_diag2` with the editor on screen:

- **TipTap is mounted and the instance is available** — created in `NoteEditor.tsx` (`useEditor`, [NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L64-L78)) and handed up via `onEditorReady` ([NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L82-L85)) to `NoteWindow` ([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L252-L254)).
- **`editor.isEditable === true`** — `useEditor` is called with **no `editable` option** ([NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L64-L78)), so TipTap's default (`editable: true`) applies. **No effect or state anywhere sets it to `false`.**
- **ProseMirror `contenteditable === 'true'`** — TipTap sets the attribute on the `.note-editor__content` element ([NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L69-L74)).
- **`document.activeElement` inside `.ProseMirror`** after a CDP click: yes. After a **real** click: **no** (`active = ""`, `activeIsEditor = false` in `msn_diag3`).
- `editor.isFocused` true after CDP focus; the renderer never claims keyboard focus on its own without an input event.

**There is no renderer-side state that disables the editor** — `NoteWindow` manages `paletteOpen`, `editor`, `paperChoice`, `inkChoice`, `initialsChoice` and drag/resize refs only ([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L46-L101)); nothing toggles `editable` and nothing blurs the editor.

---

## 4. Focus and pointer-event findings

### 4a. The renderer chain is healthy

- A pointer press over the editable area selects/focuses `.ProseMirror` (CDP click → `activeInProseMirror = true`); `pointerdown` / `mousedown` / `focus` / `keydown` all reach the editor.
- The **earliest point where the chain fails** is therefore **above** the renderer: the OS never delivers the activation/keyboard messages to the note window.

### 4b. The OS window boundary (`msn_diag3`–`msn_diag7`)

`msn_diag4.mjs` inspected the live note window:

```
note hwnd = 0x61062e   rect = {"left":512,"top":273,"right":992,"bottom":633}  (480x360px)
WS_STYLE   = 0x54000000  -> ["WS_CHILD","WS_VISIBLE"]
WS_EXSTYLE = 0x08280080  -> ["WS_EX_LAYERED","WS_EX_NOACTIVATE","WS_EX_TOOLWINDOW"]
note parent chain = [Chrome_WidgetWin_1, Progman]
foreground = 0x7c0634 (Chrome_WidgetWin_1); is the note: false
WindowFromPoint over the note: 0 / 25 sample points land on the note
  covering window class: Chrome_RenderWidgetHostHWND (25/25)
```

`msn_diag5/6/7` moved the note to its default spot, four move deltas, six screen corners/edges, and with the app's own dashboard/panel windows closed. **In every case `exposed = 0 / 25`–`0 / 36`** — the note was always covered, by the app's own Chromium windows (`Chrome_RenderWidgetHostHWND`, `Chrome_WidgetWin_1`) or the user's browser (`MozillaWindowClass`). `msn_diag7` concluded: `the note cannot be exposed anywhere on screen - the desktop is covered.`

**Consequence:** the `msn_diag3` real-click did not necessarily land on the note (the hit-test says it landed on a covering window), so the real-input failure is **confounded by coverage** and could not be isolated in this environment.

### 4c. What the window flags mean

Two flags in the note-window path suppress activation:

- **`WS_EX_NOACTIVATE`** ([desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L72), applied at [L351–356](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L351-L356)) — "the window does not become the foreground window when the user clicks it." A window that is never foreground **does not receive real keyboard input**; keystrokes go to the foreground window.
- **`window.showInactive()`** ([noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L219-L229)) — deliberately reveals the note without stealing focus, so the Electron window is never focused either.
- The re-parent (`SetParent` to `Progman`, [L358](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L358)) and raise (`SetWindowPos(..., SWP_NOACTIVATE ...)`, [L385–391](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L385-L391)) also pass `SWP_NOACTIVATE`. `moveByNative`/`setBoundsNative` do the same ([L438](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L438), [L499](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L499)).

Both flags make the note, by design, a desktop-layer widget that never takes focus. That is compatible with "always clickable but never steals focus" — and **incompatible** with typing into it.

---

## 5. Overlay / CSS interference

**None found.** The layers that sit over the editable area cannot block input:

- **Paper layer** — `.note__paper` is `z-index: -1; pointer-events: none` ([note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L71-L79)). It never intercepts pointer or keyboard events.
- **Quill palette** — `.quill-palette` is rendered **only while `paletteOpen`** (`{paletteOpen && state && editor ? <QuillPalette …/> : null}`, [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L444-L455)). It is `position: absolute; z-index: 4`, bounded inside `.note` by `top/right/bottom/left` insets ([note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L338-L346)). When closed it is **not in the DOM**, so it cannot block typing. The close effect ([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L133-L145)) only hides the palette — the note stays editable.
- **Format toolbar** — commands use `editor.chain().focus()`; it disables nothing and overlays nothing over the body.
- **`.note`** — `position: relative; isolation: isolate` ([note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L45-L54)); `.note__body` uses `overflow: clip` ([note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L173)), which neither hides nor disables the editor.

No `z-index`, `pointer-events`, `opacity`, transform or positioning rule was found that could sit over the editable area and swallow input while the palette is closed.

---

## 6. Relevant code paths

| Concern | Location |
|---|---|
| TipTap editor creation (no `editable:false`) | [NoteEditor.tsx L64–78](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L64-L78) |
| Editor handed up to the window | [NoteEditor.tsx L82–85](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L82-L85) |
| Note body renders the editor | [NoteWindow.tsx L425–437](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L425-L437) |
| Palette open/close (visibility only) | [NoteWindow.tsx L133–145](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L133-L145) |
| Toolbar (focus-only commands) | [FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx) |
| Paper layer (`pointer-events:none`) | [editor.css / note.css L71–79](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L71-L79) |
| Palette CSS | [note.css L338–346](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L338-L346) |
| **Note window creation** | [noteManager.ts L187–212](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L187-L212) |
| **`ready-to-show` → attach + `showInactive()`** | [noteManager.ts L219–229](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L219-L229) |
| **`WS_EX_NOACTIVATE` const** | [desktopIntegration.ts L72](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L72) |
| **extended style applied** | [desktopIntegration.ts L351–356](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L351-L356) |
| **`SetParent` + `SetWindowPos(SWP_NOACTIVATE)`** | [desktopIntegration.ts L358–391](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L358-L391) |
| Native move / resize (`SWP_NOACTIVATE`) | [desktopIntegration.ts L438](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L438), [L499](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L499) |
| Harness blind spot | [editor.mjs L261–274](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/editor.mjs#L261-L274) |

---

## 7. Most likely root cause (with supporting evidence)

**The note window never becomes the OS foreground window, so real keyboard input is not delivered to it.**

Supporting evidence:

1. The window's extended style is `WS_EX_NOACTIVATE` ([desktopIntegration.ts L351–356](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L351-L356)) and it is revealed with `showInactive()` ([noteManager.ts L227](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L227)). Per Win32, a `WS_EX_NOACTIVATE` window "does not become the foreground window when the user clicks it."
2. In the live app the note was **never** the foreground window (`msn_diag3`: `noteIsForeground = false`; `msn_diag4`: `is the note: false`).
3. A **real** click + keystroke produced no focus and no character (`msn_diag3`), while **CDP-injected** input (which bypasses OS activation) worked in every state (`msn_diag2`).
4. Inside the renderer the chain is intact — `isEditable === true`, `contenteditable === 'true'`, no disabling effect, no blocking overlay (§3, §5). So the failure is above the renderer, at the window boundary.

**Caveat (honesty):** `WS_EX_NOACTIVATE` and `showInactive` both originate in the **initial commit** `776e58e` (`git log -S "WS_EX_NOACTIVATE"` → `776e58e`; `git log -S "showInactive"` → introduced in `776e58e`). They are **not** recent. So while this is the most plausible mechanism for "cannot type", the evidence **does not** establish a recent regression, and the single real-input failure was **confounded by coverage** (§4b). It may be that the user's window arrangement (notes covered by other windows, or focus expectations) changed rather than the code.

---

## 8. Other possible causes not yet ruled out

1. **Window-coverage confound** — the real-input test could not be isolated: after creation the note was `0/25` exposed, and at every position tried `0/25`–`0/36` exposed (§4b). A real click lands on the covering window; the failure may be partly or wholly this, not the note itself.
2. **Mouse-message delivery to a `WS_CHILD` of `Progman`** — it is not yet proven that a real `WM_LBUTTONDOWN` reaches the renderer of a layered `WS_CHILD` of `Progman`. `msn_diag2` proved the *renderer* handles a synthetic click, but not that the OS routes one to it.
3. **Chromium-level focus vs OS focus** — the renderer can hold DOM focus after a CDP click while the OS window is unactivated; it is unverified which level a real user's click would reach.
4. **`WS_EX_LAYERED` / transparency interaction** — layered child windows can differ in hit-testing/activation behaviour; not yet isolated.
5. **Environment** — the test machine's desktop was crowded with the app's own Chromium windows and the user's browser; a clean desktop might behave differently and has not been tested.
6. **Timing** — every probe waited for `.note-editor__content`; a focus race immediately after `showInactive()` was not specifically stressed.

---

## 9. Recommended minimal fix (for a later phase — NOT applied here)

Do **not** change editor/CSS/state — the renderer is healthy. Target the window boundary so a real user click can focus the note and deliver keystrokes.

**Primary option:** allow the note window to activate on click — e.g. stop applying `WS_EX_NOACTIVATE` (and drop `SWP_NOACTIVATE` where a user interaction is being handled), and reveal the window in a way that can take foreground when the user clicks it, rather than `showInactive()`. This is the smallest change that matches the evidence.

**Alternative / adjunct:** handle `WM_MOUSEACTIVATE` to return `MA_ACTIVATE` for the note, or explicitly bring the note to the foreground on a real press, so click-to-type works while preserving desktop-layer placement.

Whichever option is chosen, it must be validated with **real** input and must not regress the "never steal focus on open" behaviour the app currently has by design.

---

## 10. Tests required to verify the fix

The existing harness cannot detect this class of bug; the fix must be validated with **real OS input** and OS-level focus assertions.

1. **OS-focus assertion** — after a **real** click ( `SetCursorPos` + `SendInput`/`mouse_event` ) over the note: assert `GetForegroundWindow()` equals the note's HWND **and** the renderer reports `document.activeElement` inside `.ProseMirror`.
2. **Real-keystroke assertion** — after that click, synthesise `keybd_event`/`SendInput` for a known text string and assert the characters appear in the **note file the app wrote** (`readNoteFile`), not just in the DOM.
3. **Coverage control** — the test must guarantee the note is the topmost window under the cursor (move/close other windows, or use a dedicated desktop), so a pass/fail is about the note, not about coverage. Without this, the current confound (§4b) recurs.
4. **State matrix (real input)** — repeat 1–2 for: new note, existing note, after the Quill palette open/close, after a move, after a resize, and after visiting the dashboard and returning.
5. **No-regression of open behaviour** — assert the note still opens **without** stealing focus when the user is elsewhere (the current `showInactive` intent), so the fix does not simply trade one bug for another.
6. **Keep the existing CDP suite green** — `npm test` and `npm run verify` (desktop, editor, dashboard, paper, smoke) must still pass; the new real-input test is **additional**, not a replacement.

---

### Summary

- Renderer edit chain: **healthy** (TipTap mounted, editable, `contenteditable`, click/focus/typing all work under CDP).
- Failure locus: **the OS window boundary**, because the note is `WS_EX_NOACTIVATE` (and shown inactive), so it is never foreground and real keystrokes are not delivered.
- Regression claim: **not evidenced** — the flags are long-standing (`776e58e`); no Phase 7D4/7D5/7D6B/7D6D change disabled editing or altered window focus (7D4's paper layer is `pointer-events:none; z-index:-1`; 7D5/7D6B/7D6D touched neither editor editing nor window activation).
- Open confound: the note was covered in every testable position, so the single real-input failure could not be isolated.
- No code was changed; no commits were made. **Stopping here per the brief.**
