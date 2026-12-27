# Phase 12 — ManuscrIt: Final Windows Installer, Documentation Refresh and Release Preparation

> **Internal development evidence.** This report is a record of the Phase 12 release work. It is
> not user-facing documentation and should not be linked from the public README.

Phase 12 was the final phase of **ManuscrIt** (the official product name of the application
previously referred to as *Medieval Sticky Notes*). Its four goals were:

1. Build the actual Windows installer.
2. Install and thoroughly test the packaged application.
3. Refresh the documentation so it feels welcoming, natural and useful to ordinary users.
4. Prepare the GitHub release.

The feature set was frozen: no code cleanup, redesign or feature development was performed. All
new user-facing material uses **ManuscrIt**. Internal identifiers, package names, executable
names, storage folders, IPC channels and application-data paths were left unchanged — in
particular the existing `Documents/Medieval Sticky Notes/` storage path was preserved so that
existing users' notes keep loading.

---

## Release baseline

| Item | Value |
| --- | --- |
| Branch | `main` |
| Baseline commit | `8c9f88f14c3b2931a54f78fd043663fb84ca937b` |
| Baseline commit subject | `chore: cleanup codebase: remove dead code, fix docs, adjust exports` |
| Working tree before Phase 12 | Clean (Phase 11 committed) |

Baseline gates run **before** packaging:

| Gate | Result |
| --- | --- |
| `npm test` | **Initial run (before the assertion correction): 445 passed, 1 failed** — the stale packaging product-name assertion failed. **After correcting that assertion: 446 passed, 0 failed.** See *Fixes*. |
| `npm run typecheck` | Pass (part of `npm run build`) |
| `npm run build` | Pass — `out/main`, `out/preload`, `out/renderer` emitted |
| `npm run verify` | Pass — six installed-app harnesses, **424 passed, 0 failed** |

Tool versions recorded for this build:

| Tool | Version |
| --- | --- |
| Node | v24.22.1 |
| npm | 11.19.1 |
| Electron | 45.8.1 |
| electron-builder | 26.18.0 |
| electron-vite | 6.0.0 |
| Vite | 8.4.4 |
| TypeScript | 7.1.2 |

**Application identity (unchanged):** `build.appId = com.electron.medieval-sticky-notes`,
npm `name = medieval-sticky-notes`, executable/storage/IPC identifiers preserved. The only
identity change is the user-facing `build.productName = "ManuscrIt"`, decided with the user in
this phase.

**Final commit:** the Phase 12 changes are **not committed**. See *GitHub release* below — the
release commit is to be created only after review and approval.

---

## Installer

Built with the existing configuration (`npm run dist` → `electron-vite build` followed by
`electron-builder --win`). No `--dir`-only build was substituted; the real NSIS installer was
produced.

| Item | Value |
| --- | --- |
| Filename | `ManuscrIt Setup 0.1.0.exe` |
| Path | `dist\ManuscrIt Setup 0.1.0.exe` |
| Size | **130,899,062 bytes** (≈ 124.8 MiB) |
| SHA-256 | `089C1F6FAFF597675E3F0DA352ECD9B19416FD4C455776FDA29988D3C25EA918` |
| Target | NSIS, Windows x64, current-user install (`oneClick`, `perMachine=false` defaults) |

Packaging configuration preserved exactly as before:

- `build.files = ["out/**/*"]` — explicit allow-list, unchanged.
- Production dependencies collected by electron-builder; no dev dependency or source path
  packaged.
- Native `koffi` handling preserved (`app.asar.unpacked`).
- No code signing certificate was introduced.

### Packaged-content checks

| Check | Result |
| --- | --- |
| `dist\win-unpacked\ManuscrIt.exe` | 250,901,504 bytes (Electron launcher) |
| `dist\win-unpacked\resources\app.asar` | 28,962,994 bytes |
| Native koffi binary | `app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node` — 1,520,640 bytes (+ `koffi.lib`, 1,688 bytes) |
| Paper textures | **4 WebP** in `out/renderer/assets/`: `aged-parchment-BnVa8qIe.webp`, `vellum-bcXjOWEH.webp`, `weathered-parchment-6dq236we.webp`, `handmade-paper-0eKVR89Q.webp` |
| Font files | **14** `.woff`/`.woff2` files in `out/renderer/assets/` (EB Garamond, Cormorant Garamond, IM Fell English, MedievalSharp — 4 faces × woff/woff2 + the italic cuts) |
| Renderer entry points | `out/main/index.js`, `out/preload/index.js`, `out/renderer/index.html` all present |

The paper textures and fonts are reached through `app.asar` at runtime — the paper harness
confirmed each note paints its sheet from
`.../resources/app.asar/out/renderer/assets/<material>-<hash>.webp`, so the assets are genuinely
inside the package.

---

## Packaged-app verification

Every harness below was pointed at the **installed** executable
(`C:\Users\Thricey Leow\AppData\Local\Programs\medieval-sticky-notes\ManuscrIt.exe`) via
`MSN_APP_EXE`, not at a development build. Each harness ran against an isolated, throwaway
library under a fake `USERPROFILE`; the real `Documents\Medieval Sticky Notes\` library was never
touched (the startup harness prints an explicit "the real Documents library is untouched"
confirmation and removes its throwaway storage at the end).

### Desktop interaction — `desktop` harness: **44 passed, 0 failed**

- The note window attaches into the Windows desktop layer as a **Progman child**
  (`mode=progman-interactive`, `host=Progman`, `interactive=true`).
- The attached window has really rendered its editor.
- Note lifecycle: create → open → close → reopen; the file survives a close and the reopened
  window resolves to the same note.
- `moveBy` moves the window and writes the new position to the note file; another note is
  untouched.
- Resizing from the south-east grows the note and keeps the top-left corner fixed; a resize below
  the minimum clamps to **180 × 140** and is written to disk.
- Title, content and geometry all survive close + reopen.
- The renderer exposes exactly the documented `noteApi` surface and cannot reach Node.
- Per-note **Display on Startup** defaults to on, can be turned off, is per-note, and survives a
  close and reopen.

### Editor and appearance — `editor` harness: **142 passed, 0 failed**

- Typing reaches the note file as structured TipTap JSON (never an HTML string).
- **Bold, italic, underline and strikethrough** each store their mark and render as inline
  elements; the toolbar reports the active marks.
- **Bullet and numbered lists** are real `bulletList`/`orderedList` nodes and survive conversion.
- **Fonts** load and apply: Georgia (default, stored as "no font mark") plus EB Garamond,
  Cormorant Garamond, IM Fell English and MedievalSharp, each stored as its exact CSS stack and
  rendered on the text.
- **Ink colours** work independently: the whole-note ink is stored on the note and inherited by
  the text; a selection ink is stored as a colour mark on the text; a selection colour can be
  removed without touching the note ink.
- **Illuminated initials**: three modes (off / note / paragraph), four treatments, three sizes
  (small < medium < large, verified numerically), three decorative faces — the initial is drawn
  as an ordinary inline run and never duplicates the letter; settings persist across reopen.
- The whole editor state (words, marks, font, selection colour, note ink, illuminated initial)
  survives close + reopen, with no save or load failures reported.

### Dashboard / library — `dashboard` harness: **28 passed, 0 failed**

- The dashboard opens and draws the library; only lightweight `{ meta, excerpt }` summaries cross
  to the renderer — no note document and no file path.
- Creating a note from the dashboard opens its window straight away.
- **Search** filters by title and by full note text, case-insensitively, and clearing it restores
  the whole library.
- The `notes:changed` subscription refreshes the list with no dashboard action.
- Opening and closing a note from the dashboard works.
- **Deleting** shows a **native** confirmation: an unconfirmed deletion is refused and the note is
  kept; a confirmed deletion moves the note into **Deleted notes**; a restored note returns to the
  library.
- The Windows-startup switch reads the effective state and refreshes it when the window regains
  focus.

### Paper materials — `paper` harness: **146 passed, 0 failed**

- All **four materials** (Aged Parchment, Vellum, Weathered Parchment, Handmade Paper) paint four
  distinct bundled sheets; the default is Aged Parchment.
- Each material is an accessible radio in the quill palette, is keyboard-operable, repaints the
  note immediately and persists through the existing IPC/autosave without inventing legacy fields.
- The paper layer covers the whole window without tiling at the minimum (180 × 140) and maximum
  (900 × 700) sizes, and never intercepts input.
- The decorative paper layer and the eight resize grips coexist correctly; the palette stays
  inside `.note`, scrolls internally and leaves the grips usable.
- Legacy paper edge/detail fields still render as plain rectangles and are never rewritten by a
  material change.

### Desktop-layer smoke test — `smoke` harness: **38 passed, 0 failed**

- Win32 confirms Progman is the note window's parent; the note carries `WS_CHILD` and no
  `WS_POPUP`.
- The note is **not** `WS_EX_TOPMOST` (normal windows cover it) and **is** a `WS_EX_TOOLWINDOW`
  (kept out of the taskbar and alt-tab).
- The ordinary dashboard window sits **above** Progman, so it covers the note.
- The desktop icon host (`SHELLDLL_DefView`) and icon list (`SysListView32`) still exist — icons
  remain accessible; the note covers only part of the desktop.
- Real OS-level movement and resizing move the actual window (`GetWindowRect`) and write the
  result to the note file.
- Closing every note does **not** terminate the application; the dashboard survives.
- Closing the dashboard **minimises** it (restorable from the taskbar) rather than destroying it.

### Startup restoration — `startup-restore` harness: **26 passed, 0 failed**

- Notes marked **Display on Startup** are restored without being asked; a note with the flag off
  is not; no note is restored twice.
- Restored notes keep their saved position and dimensions and are re-attached into Progman, none
  `WS_EX_TOPMOST`, all `WS_EX_TOOLWINDOW`.
- Real Windows mouse + keyboard input into a restored note: a real click focuses the editor and
  the typed text is persisted to the note's file.
- The dashboard is present after startup.

### Storage and recovery — `phase12-extra` harness (temporary): **17 passed, 0 failed**

- A **corrupt** note file is reported as a load problem but does **not** stop other notes from
  loading; the application keeps working.
- **Version backups** are created and pruned to the **five most recent**, each a complete JSON
  copy.
- An **autosaved** change survives a real application restart.
- A second launch exits instead of starting a second copy (**single-instance protection**);
  exactly one dashboard exists afterwards.
- **Permanent deletion**: a note first moves into the delete area, then a **native confirmation**
  dialog (clicked with real mouse input) removes its file for good.

> This temporary harness was written for Phase 12 and has since been deleted along with its probe
> script; its result file remains in `scripts/verify/results/`.

### Installed-app harness totals

| Harness | Passed | Failed |
| --- | --- | --- |
| `desktop` | 44 | 0 |
| `editor` | 142 | 0 |
| `dashboard` | 28 | 0 |
| `paper` | 146 | 0 |
| `smoke` | 38 | 0 |
| `startup-restore` | 26 | 0 |
| **Subtotal (permanent harnesses)** | **424** | **0** |
| `phase12-extra` (temporary) | 17 | 0 |
| **Total** | **441** | **0** |

---

## Startup evidence

This section deliberately separates what was **actually** done from what was simulated.

- **Actual Windows sign-in / sign-out was *not* performed.** No reboot, sign-out or real Windows
  logon startup was carried out.
- Startup restoration was tested with a **simulated startup launch**: the installed executable was
  started with the `--startup` argument (the same code path a Windows logon triggers). The harness
  results above come from that simulated launch.
- The login-item settings (add/read/remove) **were** exercised against the real per-user Windows
  registry through the application's own `loginItem` code — the dashboard harness reads the
  effective login-item state and observes it change when the item is removed outside the app.
  This is a real registry interaction, but it is **not** a real sign-in.
- The application was otherwise launched by **direct application launches** and via the **Start
  Menu shortcut**.

No claim of a real Windows sign-in test is made.

---

## Installer behaviour

| Check | Result |
| --- | --- |
| Installation | Installed for the current user; per-user program directory created under `%LOCALAPPDATA%\Programs\medieval-sticky-notes\`; HKCU uninstall entry "ManuscrIt 0.1.0" created. |
| Start Menu shortcut | `ManuscrIt.lnk` created; launching it started the app and its dashboard window appeared. |
| Launch after close & reopen | The app can be closed (its windows) and launched again from the shortcut. |
| Uninstaller | `Uninstall ManuscrIt.exe /S` exited 0; the program directory, the Start Menu shortcut and the Desktop shortcut were all removed, and the HKCU uninstall entry was gone. |
| **User data preserved on uninstall** | `Documents\Medieval Sticky Notes\` remained intact — **16 notes**, `preferences.json` (unchanged, SHA-256 `6D04D4B0…`), and **16 version-backup folders**. Note data is *not* deleted by uninstall. |

**A note on the resident design:** ManuscrIt has **no in-app quit**. Closing the dashboard
minimises it; `window-all-closed` deliberately keeps the process resident so notes stay on the
desktop. Ending the process is a Windows-level action (Task Manager). This is intended behaviour,
not a packaging defect, and it is documented for users in the user guide and developer guide.

---

## Fixes and limitations

### Fixes (release blockers only)

1. **Packaging identity test asserted the old product name.** `src/main/packaging.test.mjs` still
   expected `productName === 'Medieval Sticky Notes'`, which contradicted the frozen Phase 12
   decision that the product name is **ManuscrIt**. `npm test` was therefore failing (445/446).
   The smallest necessary change was made — the test now expects `'ManuscrIt'`, with a comment
   recording that the appId and technical identity are unchanged. This is a **test-only** change;
   no application code, storage or installer configuration was altered.
   - **Regression result:** `npm test` → **446 passed, 0 failed**; `npm run build` → pass.

No other packaged-app test failed, so no other fix was required. No test was weakened, skipped or
removed to obtain a passing result.

### Known issues and unverified areas

- **Windows 10 — not verified.** The application was built and tested only on Windows 11 (x64).
- **Multiple monitors — not verified.** All testing used a single display.
- **Real Windows sign-in startup — not verified** (simulated `--startup` launch only; see above).
- **macOS / Linux — not supported.**
- **No code signing.** The installer is unsigned, so Windows SmartScreen may warn on first run.
- The dashboard window's internal title bar text remains `Medieval Sticky Notes` (an internal
  identifier preserved intentionally); product-name changes apply to user-facing docs, installer
  descriptions and shortcuts only.

---

## Documentation

All user-facing documentation now uses **ManuscrIt** as the product name. "Medieval Sticky Notes"
survives only as a technical storage-path identifier, clearly described as historical.

### Files created, modified or removed

| File | Change | Audience | Purpose |
| --- | --- | --- | --- |
| `README.md` | **Rewritten** | End users; developers (separated section) | Short, friendly front page: what ManuscrIt is, main features, install & first launch, links to the guides, requirements, and a clearly separated developer section. |
| `docs/USER_GUIDE.md` | **Created** | End users | Step-by-step guide: creating/opening/closing/deleting notes, moving/resizing on the desktop, formatting, fonts, ink colours, illuminated initials, the four paper materials, the quill menu vs the toolbar, searching/managing notes, restoring and permanently deleting, per-note Display on Startup, global Launch when Windows starts, where notes are stored, autosave, the five-version backups, and troubleshooting. |
| `docs/DEVELOPER_GUIDE.md` | **Created** | Developers | Technical setup, essentials commands, testing (unit + Windows harnesses), project layout, Win32 desktop integration, storage/autosave internals, IPC/windows, security, and known limitations. |
| `CREDITS.md` | **Modified** | Everyone (legal/attribution) | Readability improved; all paper-texture attributions retained (including the required **Meshy CC BY 4.0** attribution block), and a new **Fonts** section added listing the four decorative faces with their copyright lines and the **SIL Open Font License 1.1**. |

No documentation file was removed.

### Summary of the documentation improvements

- The README was cut from a long technical document to a welcoming product page (~444 lines
  removed) written for ordinary users, with the developer material moved out and separated.
- A dedicated end-user guide and a dedicated developer guide now exist, so the two audiences no
  longer share one document.
- Language was made natural, concise and practical; jargon and repetitive sections were removed.
- Attribution and licensing were **strengthened** (fonts explicitly credited; the Meshy CC BY 4.0
  block kept verbatim in substance) — never weakened or removed.
- No screenshots or unverified controls were invented; nothing is documented that does not exist.

### Naming, credits and consistency confirmations

- **ManuscrIt** is used consistently as the official product name across the README, user guide,
  developer guide and credits; the installer, executable, Start Menu shortcut and uninstall entry
  are all named **ManuscrIt**.
- The internal storage path `Documents\Medieval Sticky Notes\` and all technical identifiers were
  **left unchanged** to preserve existing users' data.
- Credits and licensing were preserved and improved, including the Meshy **CC BY 4.0** attribution
  and the **SIL Open Font License 1.1** notices for the bundled fonts.
- `PHASE11_REPORT.md`, `PHASE12_REPORT.md` and the other phase reports remain internal development
  evidence; they are **not** linked from the public README.

Documentation changes touched only Markdown files — no application behaviour, tests, storage or
installer configuration was modified by them.

**Final documentation-only correction pass (at review).** A last pass corrected wording without
changing any code, tests, packaging or installer configuration. It checked every Markdown link and
heading anchor (no malformed links; every anchor resolves), and reworded the descriptions of
keyboard focus (`WS_EX_NOACTIVATE` is *not* set; focus is requested only on a real click, while
opening/restoring notes is designed not to steal focus), startup restoration (notes marked
Display on Startup are restored during a startup launch, after storage initialisation; the
setting's off value is not restored), testing methods (CDP-driven harnesses and `koffi`/Win32
checks, with real-input steps described separately), force-termination versus autosave, and
version-backup creation (the previous contents are retained when an existing valid note is
actually changed; five versions kept; identical saves add nothing). The affected files were
`docs/USER_GUIDE.md` and `docs/DEVELOPER_GUIDE.md` (plus this report).

---

## GitHub release

> **Not published.** Nothing was uploaded, tagged or released. The material below is prepared for
> review and approval only.

### Proposed release title

**ManuscrIt 0.1.0**

### Proposed release description (user-facing)

```
ManuscrIt puts parchment notes on your Windows desktop.

Each note is a small sheet of aged paper that lives on the desktop itself — behind your open
windows, alongside your icons. Move it, resize it and write on it just like a real sticky note.

Everything stays on your own PC: no account, no cloud service, no database, no internet
connection required.

Highlights
- Parchment notes that sit on the desktop layer (show them with Win+D) and never clutter the
  taskbar.
- A small, focused editor: bold, italic, underline, strikethrough, bullet and numbered lists,
  five fonts and eight manuscript ink colours.
- Illuminated initials and four paper materials, from aged parchment to handmade paper.
- A Dashboard that lists every note (newest first) and searches titles and full text.
- Deleting a note is recoverable, and notes keep a short history of previous versions.
- Mark a note "Display on Startup" and have Windows launch ManuscrIt when you sign in.

Install
1. Download "ManuscrIt Setup 0.1.0.exe" and run it. It installs for the current user only — no
   administrator password needed.
2. Launch ManuscrIt from the Start Menu; the Dashboard opens. Click "New note" to create your
   first parchment.

Uninstalling does not delete your notes.

Requirements: Windows 11 (x64). Windows 10 and other platforms are not verified.

Documentation: see the README and the user guide. Paper textures and fonts are third-party assets
with their own licences (see CREDITS.md).
```

### Release assets prepared

| Asset | Status |
| --- | --- |
| `ManuscrIt Setup 0.1.0.exe` (`dist\ManuscrIt Setup 0.1.0.exe`, 130,899,062 bytes, SHA-256 `089C1F6F…A918`) | Built and ready to attach (not uploaded) |
| Release notes | The description above |
| `README.md`, `docs/USER_GUIDE.md`, `docs/DEVELOPER_GUIDE.md`, `CREDITS.md` | Ready in the working tree |

### Git state for the release

The Phase 12 changes are **uncommitted**, pending review:

- Modified: `README.md`, `CREDITS.md`, `package.json`, `src/main/packaging.test.mjs`
- Untracked: `docs/` (`docs/USER_GUIDE.md`, `docs/DEVELOPER_GUIDE.md`)
- Baseline (unchanged HEAD): `8c9f88f14c3b2931a54f78fd043663fb84ca937b`

The final release commit is to be created **after** approval; per the brief, nothing was
committed automatically and the release was not published.

---

## Status

Phase 12 is complete up to the review gate. The installer is built and installed, the packaged
application was verified against the installed executable (441 harness checks, 0 failures; 446
unit tests, 0 failures), the documentation has been refreshed for ordinary users under the
**ManuscrIt** name, and the GitHub release material is prepared.

**Stopping for review and approval. No commit was made and no release was published.**
