# Phase 6C8 Correction Report

## 1. Root Cause of the Transparency Defect
The transparency defect was caused by the combination of the `BrowserWindow`'s transparent composition and the SVG `mask-image` stretching mechanism. 
Because the note window is a transparent `WS_EX_LAYERED` window attached to `Progman`, any unpainted pixel within the window bounds directly reveals the desktop wallpaper. The irregular silhouettes for the paper were achieved by applying a `mask-image` to `.note__paper::before`. However, because the SVG masks stretched over a `0-100` viewBox and cut deeply into the bounding box, they deleted paper pixels inside the note's padding box. Specifically, the original Torn mask had notches that reached inward by up to 6.17% (inward depth of 5.53 viewBox units). At a normal window height of 320px, 6.17% equals ~20px, which exceeds the 12px `.stage` padding and the 8px `.note__header`/`.note__body` padding. This meant the mask deleted the paper background directly underneath the text and toolbar, leaving the text floating over a transparent cut-out that revealed the desktop.

Furthermore, the anti-aliased mask boundary and the fact that it masked away the `border` and `inset` box-shadows left the paper ending abruptly without any physical rim shading, contributing to the "transparent cut-out" appearance.

## 2. Opaque Irregular Paper Boundary
To fix the "transparent cut-out" appearance and restore the physical edge of an opaque sheet without making the entire Electron window opaque, a `drop-shadow` rim was added to the `.note__paper` filter. 
By applying `filter: drop-shadow(0 0 1px rgba(122, 86, 45, 0.55))` immediately before the main `drop-shadow`, we perfectly trace the irregular masked shape with a solid 1px coloured rim. This replaces the clipped CSS `border` and ensures the boundary looks like a sharp, physical edge of an opaque sheet, while preserving the transparent space outside the parchment silhouette and normal desktop attachment behaviour.

## 3. Changes to Torn and Deckled Silhouettes
The **Deckled** mask was left with its shape language intact but its filter was updated to use the new 1px `drop-shadow` rim to ensure an opaque physical boundary.
The **Torn** mask was completely redesigned. The original deep, destructive notches were replaced with a new SVG path that preserves the "coarse" shape language (straight lines and angular tears) but features much shallower, restrained notches. The inward excursions of the new Torn mask are strictly bounded between `0` and `1.5` viewBox units, ensuring that it suggests a slightly rough, hand-torn boundary rather than a heavily damaged sheet.

## 4. Protection of the Writing Area
The writing area is protected mathematically by the strict bounds on the new Torn mask. Because the new Torn mask's maximum inward excursion is limited to 1.5% of the element box, at the maximum 760x600 size, the deepest notch cuts inward by only `1.5% * 578px = 8.67px`. Since the `.stage` padding ensures `.note__paper` starts 11px away from the window edge, the notch never reaches the `.note` content box. 
This guarantees that the toolbar, editor text, paragraphs, lists, and illuminated initials remain comfortably inside the visible parchment at all supported sizes, without having to shrink the text or modify editor padding.

## 5. Footer Components and Styles Removed
The entire visible footer UI was removed to reclaim vertical space for the editor:
- **UI:** The `<div className="note__footer">` block was removed from `NoteWindow.tsx`, which included the status label ("On desktop"), the dimensions, the interaction count, the saved-at timestamp, and the startup toggle button.
- **CSS:** The `.note__footer` and `.note__footer span` styles, which reserved padding and applied a dashed border, were removed from `note.css`. The `.note__startup` button styles were also removed.
- **State:** The `interactions` and `size` React state variables, as well as the unused `handleToggleStartup`, `displayOnStartup`, `statusLabel`, and `attachment` derived properties in `NoteWindow.tsx`, were removed.
- The `interactions` drag-verification logic in the regression harnesses was replaced with window position (`window.screenX/Y`) checks to prove that dragging works without relying on the deleted footer.

## 6. Exact Files Changed
- `src/renderer/src/styles/note.css`: Removed footer CSS; added `drop-shadow` rim to `.paper-edge--deckled` and `.paper-edge--torn`; updated `--edge-mask` for `.paper-edge--torn`.
- `src/renderer/src/components/NoteWindow.tsx`: Removed footer markup and unused state variables/event listeners.
- `src/renderer/src/paperSurface.test.mjs`: Updated Torn spread assertion to expect a shallow spread (`<= 2.0`).
- `scripts/verify-phase6c4.mjs`: Updated interaction count tests to use window position checks; added assertion to verify footer is removed from DOM.
- `scripts/verify-phase6c5.mjs`: Updated interaction count tests to use window position checks.
- `scripts/verify-phase4.mjs`: Updated interaction count tests to use window position checks.
- `scripts/verify-phase5.mjs`: Updated interaction count tests to use window position checks.

## 7. Screenshot Paths
The before-and-after verification screenshots have been saved in `scripts/screenshots/phase6c8-correction/`:
- `straight-min-180x140.png`
- `straight-normal-360x320.png`
- `straight-large-760x600.png`
- `deckled-min-180x140.png`
- `deckled-normal-360x320.png`
- `deckled-large-760x600.png`
- `torn-min-180x140.png`
- `torn-normal-360x320.png`
- `torn-large-760x600.png`
- `text-near-bottom.png`
- `paragraphs-and-list.png`
- `toolbar-min-size.png`
- `popover-open.png`

## 8. Automated Test Results
- `npm test`: 357 passing (Exit Code: 0)
- `npm run typecheck`: 0 errors (Exit Code: 0)
- `npm run build`: built successfully (Exit Code: 0)
- `git diff --check`: 0 whitespace errors (Exit Code: 0)

## 9. Regression Harness Results
Each regression harness was run and reported its own exit code:
- Phase 6C4 harness: 61 passed, 0 failed (Exit Code: 0)
- Phase 6C5 harness: 93 passed, 0 failed (Exit Code: 0)
- Phase 6C3 harness: 22 passed, 0 failed (Exit Code: 0)
- Phase 6B3 harness: 38 passed, 0 failed (Exit Code: 0)
- Phase 6B2 harness: 68 passed, 0 failed (Exit Code: 0)
- Phase 5 harness: 108 passed, 0 failed (Exit Code: 0)
- Phase 4 harness: 77 passed, 0 failed (Exit Code: 0)
- Phase 3 harness: 67 passed, 0 failed (Exit Code: 0)

## 10. Remaining Limitations or Known Issues
- Because the `BrowserWindow` is fully transparent, the anti-aliased SVG mask creates a micro-level blend with the desktop wallpaper at the very edge of the pixels. The `drop-shadow` rim mitigates this effectively, making it look like a physical edge, but pixel-peepers might still notice slight blending at high magnification due to standard GPU anti-aliasing.
- The `SetParent` Progman attachment logic remains heavily dependent on Windows OS internals, meaning the transparent background behavior might differ or break in future Windows updates or if virtual desktops are heavily used.
- The illuminated initials remain basic as requested, pending a future medieval redesign phase.
