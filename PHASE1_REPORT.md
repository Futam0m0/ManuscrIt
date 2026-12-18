# Phase 1 Report — Medieval Sticky Notes

**Scope:** prove (or disprove) that a frameless, interactive note window can be shown
**directly on the Windows desktop**, behind normal application windows, using only free
and open-source technology.

**Result: ✔ Proven on Windows 11 (24H2+).** A note window is re-parented into the
Windows desktop shell, renders on the desktop, stays behind ordinary windows, and
remains fully interactive (clickable, draggable, closable).

---

## 1. Objective

Display interactive, frameless note windows on the Windows desktop **behind normal
application windows** — explicitly **not** an always-on-top sticky-note app. The note
must remain interactive, desktop icons must remain usable, and Explorer must not be
interfered with.

---

## 2. Windows desktop hierarchy investigated

The Windows desktop is a window hierarchy owned by Explorer:

| Window | Role |
| --- | --- |
| `Progman` | The top-level desktop window. Sits at the **bottom of the z-order**, behind every normal application window. |
| `SHELLDLL_DefView` | The desktop **icon host**. |
| `SysListView32` | Full-screen icon list *inside* `SHELLDLL_DefView`; draws the icons and receives their mouse input. |
| `WorkerW` | Draws the **wallpaper**. |

### Raw evidence (`npm run probe`)

Run on the test machine (Windows 11 Home, kernel **10.0.26300**, x64):

```
Medieval Sticky Notes - desktop hierarchy probe
Platform : win32 x64   (node v24.22.1)
OS kernel: 10.0.26300
OS build : Windows 11 Home

=== BEFORE 0x052C ===
Progman            : 0x10164
Progman children   :
  - SHELLDLL_DefView 0x10168
  - WorkerW 0x2055c
Top-level window classes of interest:
  ...
  - Progman    0x10164  visible=yes  contains SHELLDLL_DefView=YES (icon host)
SHELLDLL_DefView found inside Progman: yes
  -> its parent class: Progman 0x10164
SHELLDLL_DefView reachable at all   : yes
```

This is the **Windows 11 24H2+ layout**: the icon host `SHELLDLL_DefView` is a *direct
child of `Progman`* (not a separate top-level `WorkerW` as on older builds), and a
wallpaper `WorkerW` also lives under `Progman`.

Sending the undocumented message `0x052C` (both the modern `wParam=0xD, lParam=1` form
and the classic `0,0` form) did **not** change this tree on this build — the wallpaper
`WorkerW` already exists under `Progman`.

---

## 3. Approaches tried

### Approach A — parent into the wallpaper `WorkerW` (behind the icons)

Send `Progman` the message `0x052C`, then `SetParent` the note into the wallpaper
`WorkerW` so it renders on the wallpaper *behind* the icon list.

**Result: placement works, but the note is NOT interactive.**
`SHELLDLL_DefView`/`SysListView32` is a full-screen window that sits above the
wallpaper and swallows every mouse message. Verified with `WindowFromPoint`: pointing at
the note's location returned `SysListView32` (the icon list), not the note.

### Approach B — `Progman` child raised above the icon list *(selected)*

`SetParent` the note directly to `Progman`, then raise it above the desktop icon list
with `SetWindowPos(HWND_TOP, ...)`.

**Result: placement works AND the note is interactive.** `WindowFromPoint` over the note
returns the note's own render widget (`Chrome_RenderWidgetHostHWND`). Clicks and drags
register, the note still lives inside the desktop window (behind every normal window),
and it is drawn on top of the icon list.

Approach B is the default. Approach A is retained behind
`MSN_DESKTOP_LAYER=behind-icons` for comparison only.

---

## 4. Does the note appear behind the icons? Behind windows?

- **Behind normal windows: YES.** The note's parent is `Progman`, the bottom-most
  top-level window, so any ordinary window covers it. Evidence: with the IDE open,
  `WindowFromPoint` at the note's location returned the **IDE's** `Chrome_RenderWidgetHostHWND`,
  not the note. A screenshot with the IDE restored showed the note hidden behind it.
- **Behind the desktop icons: NO (deliberately).** The note is raised above the icon
  list so it can receive input. Visually the note covers whatever icons lie under its
  rectangle (like a note taped to the desktop); icons outside the note are unaffected.

`SetWindowPos`/`SetParent` results were always verified (`GetParent`, `IsWindow`,
`WindowFromPoint`) rather than assumed.

---

## 5. Windows versions tested

| | |
| --- | --- |
| OS | Windows 11 Home |
| Kernel | `10.0.26300` (Windows 11 24H2 / build 26300) |
| Architecture | x64 (AMD64) |
| Display | 150% scaling (per-monitor DPI) |
| Node | v24.22.1 |
| Electron | 45.8.1 |
| koffi | 3.5.1 |

Windows 10 has **not** been tested on this machine. The classic (pre-24H2) layout is
handled in `resolveWallpaperHost()` for the wallpaper strategy, but the selected
(interactive) strategy only depends on `Progman` existing, which is true on Windows 10
as well. **Not yet verified on Windows 10.**

---

## 6. Problems encountered and how they were resolved

1. **`SetParent` rejected** (`attached: false`, error `SetParent did not reparent the
   window`). Cause: the Electron window was still a top-level popup. **Fix:** clear
   `WS_POPUP`, add `WS_CHILD | WS_VISIBLE` before `SetParent`; also capture
   `GetLastError` for diagnostics.
2. **Window jumped to `(0,0)` after re-parenting.** Cause: the frame-refresh
   `SetWindowPos` passed `x=0, y=0`. **Fix:** add `SWP_NOMOVE`.
3. **Clicks never reached the note** (interaction counter stayed `0`). Cause: the note
   was parented *behind* the full-screen icon list, which ate every mouse message.
   **Fix:** switch the default strategy to a `Progman` child raised with
   `SetWindowPos(HWND_TOP)` (Approach B). After the change, `WindowFromPoint` returned
   the note and clicks registered.
4. **`0x052C` appears to do nothing.** On 24H2+ the wallpaper `WorkerW` already exists
   under `Progman`; the modern form of the message is `wParam=0xD, lParam=1`. Handled,
   but not required by the selected strategy.
5. **Test-harness coordinate confusion.** The note correctly sits *behind* windows, so
   synthetic clicks landed on whatever window was on top. **Fix:** the test procedure
   minimizes all windows first (reveal the desktop) before clicking the note. Note: on
   a 150%-scaled display, PowerShell (DPI-unaware) reports *virtualized* coordinates,
   so the harness computes the close button's position as a fraction of the note's
   client rect rather than in absolute pixels.

---

## 7. Fallback solutions

- **If `Progman` cannot be found / Explorer is not running:** `attachToDesktop()`
  returns `attached: false, mode: 'failed'` with an error string; the note still shows
  as a normal window (and `unsupported-platform` on non-Windows).
- **If a future Windows build forbids child windows of `Progman`:** the same code path
  degrades to a normal window without crashing, and the isolated design means only
  `src/main/windows/desktopIntegration.ts` needs to change.
- **If "on the wallpaper, behind the icons" is ever required:** switch to
  `MSN_DESKTOP_LAYER=behind-icons`. Placement works there, but the note will not be
  interactive — the documented trade-off of that layout.

---

## 8. Test procedure and results

Reproducible procedure (Windows, PowerShell). The app must be running (`npm start`).

1. **App launches** → `npm start`. Observed: app starts.
2. **Parchment appears on the desktop** → reveal the desktop (`Win+D`, or minimize all
   windows). Observed: the parchment renders on the desktop over the wallpaper.
3. **Attaches to the desktop layer** → main-process log. Observed:
   ```
   [medieval-sticky-notes] desktop attachment: {
     attached: true, mode: 'progman-interactive',
     host: 'Progman', hostHandle: '0x10164', interactive: true
   }
   ```
4. **Normal windows cover the parchment** → with another window focused over the note,
   `WindowFromPoint` at the note's location returns that window, not the note. Observed:
   returns the covering app's `Chrome_RenderWidgetHostHWND`.
5. **Desktop icons remain usable** → `WindowFromPoint` over the icon area outside the
   note. Observed: `class='SysListView32'` (the icon list still receives input).
6. **Parchment is interactive** → click the note. Observed: the footer counter
   increments (`interactions: 1`) and `WindowFromPoint` over the note returns the note's
   render widget.
7. **Parchment can be moved** → press on the note body and drag. Observed: exact delta —
   `rect before=(341,182,664,422)` → `rect after=(461,262,784,502)`, **delta `(120,80)`**
   for a `(+120,+80)` drag.
8. **Closing the note does not crash** → click the `×` control. Observed: the window is
   destroyed (`note alive=False`), the app exits (`window-all-closed` → `app.quit()`),
   and no JavaScript exceptions appear in the log.

All eight checks passed. Features are reported as working **only** because they were
observed above.

---

## 9. Outstanding issues / notes for Phase 2

- Not verified on Windows 10 (24H2+ was the available test machine).
- Primary display only; multi-monitor and mixed-DPI placement is not handled.
- The note is a single hard-coded sample — no storage, startup restoration, dashboard,
  or rich-text editing (all deliberately out of Phase 1 scope).
- Custom resizing was investigated but not implemented.
- The renderer logs benign Chromium disk-cache warnings under the sandboxed test
  environment; these do not affect behaviour.

---

## 10. Files of interest

- `src/main/windows/desktopIntegration.ts` — the entire Win32 desktop strategy.
- `src/main/index.ts` — window creation, IPC, attachment call.
- `src/renderer/src/components/NoteWindow.tsx` — note UI, manual drag, close.
- `src/renderer/src/styles/note.css` — parchment visual design.
- `scripts/probe-desktop.cjs` — the hierarchy probe behind section 2.
