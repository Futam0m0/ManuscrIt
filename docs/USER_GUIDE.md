# ManuscrIt — User Guide

ManuscrIt puts parchment notes on your Windows desktop. This guide explains how to use every
part of the app, in plain language. If you are looking for how the application is built, see
the [developer guide](DEVELOPER_GUIDE.md) instead.

**Contents**

- [Getting started](#getting-started)
- [Working with notes](#working-with-notes)
- [Writing and formatting](#writing-and-formatting)
- [Illuminated initials](#illuminated-initials)
- [Paper materials](#paper-materials)
- [The Quill menu and the toolbar](#the-quill-menu-and-the-toolbar)
- [Finding notes in the Dashboard](#finding-notes-in-the-dashboard)
- [Restoring and permanently deleting notes](#restoring-and-permanently-deleting-notes)
- [Display on Startup (per note)](#display-on-startup-per-note)
- [Launch when Windows starts (global)](#launch-when-windows-starts-global)
- [Where your notes are stored](#where-your-notes-are-stored)
- [Troubleshooting](#troubleshooting)

---

## Getting started

### Installing ManuscrIt

Run **`ManuscrIt Setup 0.1.0.exe`** and follow the prompts. ManuscrIt installs for the current
user only, so you do not need an administrator password. When setup finishes you will find
ManuscrIt in your **Start Menu**, and a shortcut on your **Desktop**.

To remove ManuscrIt later, open **Settings → Apps → Installed apps**, find **ManuscrIt** and
choose **Uninstall**. Uninstalling removes the app but **keeps your notes**.

### The Dashboard

When you start ManuscrIt, the **Dashboard** opens. It is an ordinary Windows window with:

- a **New note** button,
- a **search** box,
- a **Launch when Windows starts** setting,
- a list of all your notes, newest first,
- a **Deleted notes** area at the bottom.

The Dashboard remembers the size and position you leave it at. Clicking its **×** button
minimises it to the taskbar rather than closing the app — ManuscrIt is designed to keep running
so your notes stay on the desktop.

To stop ManuscrIt completely, open **Task Manager** (`Ctrl`+`Shift`+`Esc`), find **ManuscrIt**
in the list and choose **End task**. Changes autosave shortly after you edit, but ending the task
this way does not let ManuscrIt flush a save that is still pending, so pause for a moment after
your last edit before ending it.

---

## Working with notes

### Creating a note

In the Dashboard, click **New note**. A new parchment appears on the desktop immediately and is
saved automatically. You do not have to save it yourself.

### Opening a note

The Dashboard lists every saved note. Next to each one:

- **Open** (or **Bring to the front** if it is already open) shows the note on the desktop.
- **Close** hides the note's window but keeps the note in your library — its file is untouched.
- **Delete** moves the note to **Deleted notes** (see
  [Restoring and permanently deleting notes](#restoring-and-permanently-deleting-notes)).

### Moving and resizing a note

- **Move:** drag the note by its **title bar** (the header at the top). Dragging anywhere in the
  text would select text instead, so only the header moves the note.
- **Resize:** drag any **edge or corner** of the note. Notes can be made between about
  180×140 and 900×700 (these limits are in CSS pixels, so on a high-DPI screen the on-screen size
  may be larger than the raw pixel count suggests).

The new position and size are saved automatically.

### Seeing a note

Notes live on the desktop, under your windows. To bring them into view, show the desktop with
`Win`+`D`, or minimise the windows in the way. The note will also appear when you use the
Dashboard's **Open** action.

### Deleting a note

Deleting is **recoverable**. When you delete a note, ManuscrIt asks you to confirm, then moves
the note to the **Deleted notes** area. You can bring it back at any time. See
[Restoring and permanently deleting notes](#restoring-and-permanently-deleting-notes).

---

## Writing and formatting

Click a note to start writing. A formatting toolbar sits along the top of the note, and a
**writing-settings** button (the quill) opens a menu with the ink, initial and paper options.

### The formatting toolbar

| Button | What it does |
| --- | --- |
| **Bold** | Makes the selection bold (`Ctrl`+`B`) |
| **Italic** | Makes the selection italic (`Ctrl`+`I`) |
| **Underline** | Underlines the selection (`Ctrl`+`U`) |
| **Strikethrough** | Draws a line through the selection |
| **Bullet list** | Turns the selection into a bulleted list |
| **Numbered list** | Turns the selection into a numbered list |
| **Font** | Sets the font for the selection |

Select some text first, then click a button. If you have not selected anything, the choice
applies to the next words you type. ManuscrIt is a note editor, not a word processor — it
deliberately offers only these options.

### Fonts

ManuscrIt includes five fonts:

- **Georgia** — the default; clear and always available.
- **EB Garamond**
- **Cormorant Garamond**
- **IM Fell English**
- **MedievalSharp**

The four decorative fonts are built into the app, so they work even if you have never installed
them. Georgia is the default because it is the most readable for everyday notes.

---

## Illuminated initials

An **illuminated initial** is a decorated first letter, like the grand opening letter in a
medieval manuscript. ManuscrIt draws the decoration over a letter you have already typed — it
never changes your text, and you can turn it off again with no lasting effect.

Open the quill menu and look at **Illuminated initial**:

- **Which letters:** none, the first letter of the note, or the first letter of every paragraph.
- **Colour treatment:** the four manuscript combinations — red and gold, blue and gold, green
  and gold, or gold.
- **Size:** small, medium or large.
- **Lettering:** the decorative font used for the initial (MedievalSharp, IM Fell English or
  Cormorant Garamond).

Each note remembers its own initial settings.

---

## Paper materials

Each note can be written on one of four paper materials. Open the quill menu and choose from:

- **Aged Parchment** — the default, warm and slightly worn.
- **Vellum** — smooth and pale.
- **Weathered Parchment** — older and more mottled.
- **Handmade Paper** — with the uneven look of hand-made sheets.

A note written in an older version of the app keeps the look it always had, so nothing changes
behind your back.

---

## The Quill menu and the toolbar

Every note shows two sets of controls:

- the **permanent toolbar** along the top, with the text-formatting buttons and the font
  chooser;
- the **quill menu** (the writing-settings button), which opens the ink, illuminated-initial
  and paper options.

The two work together: the toolbar changes how the text is formatted, while the quill menu
changes the note's ink, initials and paper. Everything you choose is remembered per note.

### Ink colours

There are two kinds of ink colour, and they are independent:

- **Whole-note ink** — the main colour for the note. Anything you type without its own colour
  uses this.
- **Selection ink** — a colour applied only to the text you have selected.

Because they are stored separately, changing the whole-note ink never disturbs colours you have
already applied to individual selections, and vice versa. The palette has eight inks: iron-gall
black, dark brown, vermilion red, manuscript blue, malachite green, gold, purple, and faded
grey.

---

## Finding notes in the Dashboard

Type into the **search** box to filter the list. ManuscrIt searches both the **titles** and the
**full text** of every note, so a word from anywhere inside a note is enough to find it. Clear
the box to see everything again.

---

## Restoring and permanently deleting notes

These are two different things, and it helps to keep them apart:

- **Deleting a note** (from the Dashboard or a note's controls) is **recoverable**. The note
  moves to **Deleted notes**, where it waits until you decide what to do with it.
- **Restoring a note** brings a deleted note back into your library, exactly as it was.
- **Deleting permanently** removes the note's file for good and cannot be undone.

To restore or permanently remove a note, scroll to the **Deleted notes** area at the bottom of
the Dashboard:

- **Restore** returns the note to your library and removes it from the Deleted notes list.
- **Delete permanently** asks you to confirm, then removes the note for good.

If a file in Deleted notes cannot be read as a note at all, ManuscrIt still shows it so you can
clear it away, but it will not offer to restore it.

---

## Display on Startup (per note)

**Display on Startup** is a setting on an individual note. When it is on, that note is put back
on the desktop automatically the next time ManuscrIt starts. Turn it on from the note's own
controls (the toggle in the note's header).

This is separate from the global **Launch when Windows starts** setting described below:

- **Display on Startup** decides *whether this note* comes back.
- **Launch when Windows starts** decides *whether ManuscrIt itself* starts.

Opening or restoring a note is designed not to take the keyboard focus away from what you are
doing. When you want to type, click the note — that deliberately focuses its editor so your
keystrokes go into the note.

---

## Launch when Windows starts (global)

In the Dashboard there is a single **Launch when Windows starts** switch. Turn it on to have
Windows start ManuscrIt automatically when you sign in, so your notes are waiting for you.

The switch always shows the *real* state Windows reports. If you turn the setting off outside
ManuscrIt — for example in Windows' own **Task Manager → Startup apps** — the switch in the
Dashboard will show it as off too. A change is only shown as applied once Windows confirms it.

---

## Where your notes are stored

Everything ManuscrIt saves lives in a single folder in your **Documents** directory:

```
Documents\Medieval Sticky Notes\
├── Notes\                      one file per note
├── Settings\
│   └── preferences.json        your app preferences
└── Backups\
    ├── Deleted\                notes you have deleted (recoverable)
    └── Versions\               previous versions of your notes
```

> The folder is named `Medieval Sticky Notes` for historical reasons; the application you are
> using is ManuscrIt.

### Autosave

You never have to save a note by hand. Every change — typing, moving, resizing, changing the
ink, the initials or the paper — autosaves shortly after you stop editing. A normal shutdown
gives ManuscrIt the chance to flush a save that is still pending on the way out. Each note is
written to a temporary file first and then swapped into place, so an interrupted save cannot
leave a half-written note behind.

Because ManuscrIt has no in-app Quit command and stays running in the background (see
[Troubleshooting](#troubleshooting)), the way to stop it is to end the task from **Task
Manager**. That does not give ManuscrIt the same chance to flush a pending save, so allow a
moment after your last edit before ending the task.

If one note's file is ever damaged or unreadable, ManuscrIt reports it and carries on loading
your other notes. It never quietly deletes a file it cannot read.

### What happens when you delete a note

Deleting moves the note's file into the `Backups\Deleted\` folder. Nothing is erased, which is
what makes the deletion recoverable.

### Restoring a deleted note

Open the Dashboard, find the note under **Deleted notes**, and click **Restore**. The note's file
moves back into `Notes\` and the note reappears in your library, unchanged. If a note with the
same identity is somehow already present, ManuscrIt refuses to overwrite it rather than risk a
duplicate.

### Permanently deleting a note

In the **Deleted notes** area, click **Delete permanently** and confirm. The note's file is
removed from `Backups\Deleted\`, and the note is gone for good.

### Version backups

Separately from deleted notes, ManuscrIt keeps a short history of each note's **previous
contents**. When an existing, valid saved note is actually changed and the new version is saved,
the version it is replacing is kept under `Backups\Versions\<note>\`. Only the **five most
recent** versions of each note are kept — older ones are removed automatically. Saving the same
content again adds nothing.

This is a safety net for accidental edits: it holds the note as it was *before* your latest
change. It is **not** the same as the Deleted notes area:

- **Deleted notes** lets you bring a whole deleted note back.
- **Version backups** keep earlier versions of notes that are still in your library.

Backups are best-effort and bounded: they are not a full backup system, they are not guaranteed
if a write is interrupted, and migrating or repairing notes is not something the app does for
you. It is still worth keeping your own backups of anything important.

---

## Troubleshooting

**I started ManuscrIt but I cannot see my notes.**
The Dashboard is an ordinary window, and notes live on the desktop underneath it. Show the
desktop with `Win`+`D`, or minimise your open windows.

**I closed the Dashboard but ManuscrIt is still running.**
That is intended. Clicking the Dashboard's **×** minimises it to the taskbar so your notes stay
on the desktop. ManuscrIt is designed to stay running in the background; to stop it completely,
use **Task Manager → ManuscrIt → End task**. Allow a moment after your last edit first, so any
pending autosave can finish before the task ends.

**A note is not on the desktop when I start the app.**
Turn on **Display on Startup** for that note. Only notes with that setting on are restored
automatically.

**ManuscrIt does not start with Windows.**
Check the **Launch when Windows starts** switch in the Dashboard. If it is on but ManuscrIt
still does not start, look in **Task Manager → Startup apps** and make sure ManuscrIt is not
disabled there.

**I deleted a note by mistake.**
Open the Dashboard and look under **Deleted notes**. Click **Restore** to bring it back.

**I want to move my notes to another computer.**
Copy the whole `Documents\Medieval Sticky Notes\` folder to the same location on the other PC.
Your notes, preferences and backups travel with it.

**I uninstalled ManuscrIt but my notes are still in Documents.**
That is deliberate. Uninstalling removes the application only; your notes stay in
`Documents\Medieval Sticky Notes\` so you can reinstall and pick up where you left off.
