# ManuscrIt

ManuscrIt is a free desktop app for Windows that puts **parchment notes on your desktop**.
Each note is a small sheet of aged paper that lives on the desktop itself — behind your open
windows, alongside your icons — and you can move it, resize it and write on it just like a
real sticky note.

Everything stays on your own PC. There is no account, no cloud service, no database and no
internet connection required.

---

## What you can do with ManuscrIt

- **Keep notes on the desktop.** Notes sit on the desktop layer, so they are there whenever
  you show the desktop (`Win`+`D`). While you work they stay quietly behind your other
  windows, and they never clutter the taskbar.
- **Write with a small, focused editor.** Bold, italic, underline and strikethrough, bullet
  and numbered lists, five fonts and eight manuscript ink colours.
- **Make your notes look like a manuscript.** Turn on an *illuminated initial* — a decorated
  first letter — and choose one of four paper materials, from aged parchment to handmade
  paper.
- **Keep a library of notes.** The **Dashboard** lists every note, newest first, and lets you
  search the titles and the full text.
- **Never lose a note by accident.** Deleting a note does not throw it away: it moves to a
  **Deleted notes** area you can restore from. Notes also keep a short history of their
  previous versions.
- **Come back to the same desk.** Mark a note **Display on Startup** and it is put back on the
  desktop the next time ManuscrIt starts. You can also let Windows launch ManuscrIt for you
  when you sign in.

---

## Install

1. Run the installer, **`ManuscrIt Setup 0.1.0.exe`**, and follow the prompts. ManuscrIt
   installs for the current user only, so no administrator password is needed.
2. When it finishes, ManuscrIt is added to your **Start Menu** and a shortcut appears on your
   **Desktop**.
3. To remove it later, open **Settings → Apps → Installed apps**, find **ManuscrIt** and
   choose **Uninstall**. Your notes are **not** deleted when you uninstall.

## First launch

Start ManuscrIt from the Start Menu or the desktop shortcut. The **Dashboard** opens — an
ordinary Windows window listing your notes. Click **New note** to create your first parchment;
it appears on the desktop straight away. To see it, show the desktop with `Win`+`D` or
minimise your open windows.

---

## Learn more

- **[User guide](docs/USER_GUIDE.md)** — how to use every feature, step by step.
- **[Where your notes are stored](docs/USER_GUIDE.md#where-your-notes-are-stored)** — autosave,
  deleted notes and version backups.
- **[Troubleshooting](docs/USER_GUIDE.md#troubleshooting)** — answers to common questions.
- **[Credits and licences](CREDITS.md)** — paper textures, fonts and their attribution.

## Requirements

- **Windows 11 (x64).** ManuscrIt has been built and tested on Windows 11. Windows 10 and
  other platforms have **not** been verified.

---

## For developers

ManuscrIt is an Electron application written with React and TypeScript. Full setup,
architecture, security notes and testing instructions live in the
**[developer guide](docs/DEVELOPER_GUIDE.md)**. The essentials:

```powershell
npm install        # install dependencies
npm run dev        # run the app with hot reload
npm test           # unit tests
npm run typecheck  # TypeScript checks
npm run build      # type-check, then build main + preload + renderer into out/
npm run verify     # Windows integration harnesses (run a build first)
npm run dist       # build and package a Windows installer with electron-builder
```

**Tech stack:** Electron shell, React + TypeScript UI, TipTap rich text, `electron-vite`
build, plain CSS, and `koffi` for the Win32 desktop-layer integration.

---

## Licence

MIT — see [LICENSE](LICENSE). Copyright 2026 Futam0m0.

Bundled paper textures and fonts are third-party assets with their own licences; see
[CREDITS.md](CREDITS.md) for the full attribution.
