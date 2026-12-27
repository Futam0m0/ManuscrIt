# Credits

ManuscrIt is built with, and ships, a number of third-party assets. This page credits them and
records their licences. The application's own code is licensed under the MIT licence — see
[`LICENSE`](./LICENSE).

---

## Paper textures

The four paper materials used by the note windows are kept as PNG originals in `assets/paper/`
and packaged into the renderer as WebP derivatives in
`src/renderer/src/assets/paper/materials/`.

### Handmade Paper — `handmade-paper.png`

- **Source:** Handmade Cotton Paper, Meshy —
  <https://www.meshy.ai/textures/paper/handmade-cotton-paper>
- **Obtained:** downloaded using the Meshy Free plan.
- **Licence:** Creative Commons Attribution 4.0 International (CC BY 4.0) —
  <https://creativecommons.org/licenses/by/4.0/>
- **Attribution (as displayed with the asset):**

  > Handmade Cotton Paper — created with Meshy. Licensed under Creative Commons Attribution 4.0
  > International (CC BY 4.0).

### Vellum — `vellum.png`

- **Source:** ambientCG Paper001 — <https://ambientcg.com/view?id=Paper001>
- **Licence:** CC0 1.0 Universal (Public Domain Dedication) —
  <https://creativecommons.org/publicdomain/zero/1.0/>
- Attribution is not required for CC0 assets.

### Aged Parchment — `aged-parchment.png`

- **Source:** procedurally generated with a Python script written with Claude (Anthropic)
  assistance on 24 December 2026.
- **Third-party source images:** none.
- These are procedural outputs of a Claude-assisted Python workflow. They are **not** direct
  Claude image-generation outputs, and no specific copyright status is asserted here.

### Weathered Parchment — `weathered-parchment.png`

- **Source:** procedurally generated with a Python script written with Claude (Anthropic)
  assistance on 24 December 2026.
- **Third-party source images:** none.
- These are procedural outputs of a Claude-assisted Python workflow. They are **not** direct
  Claude image-generation outputs, and no specific copyright status is asserted here.

---

## Fonts

The editor's four decorative faces are self-hosted with the `@fontsource` packages, which are
redistributions of the original, freely licensed fonts. They are bundled with the application, so
they are available without the user installing anything. All four are licensed under the **SIL
Open Font License, Version 1.1** (<https://openfontlicense.org/>), which permits bundling and
redistribution.

| Font | Package | Copyright | Licence |
| --- | --- | --- | --- |
| EB Garamond | `@fontsource/eb-garamond` | Copyright 2017 The EB Garamond Project Authors (<https://github.com/octaviopardo/EBGaramond12>) | SIL Open Font License 1.1 |
| Cormorant Garamond | `@fontsource/cormorant-garamond` | Copyright 2015 The Cormorant Project Authors (<https://github.com/CatharsisFonts/Cormorant>) | SIL Open Font License 1.1 |
| IM Fell English | `@fontsource/im-fell-english` | Google Inc. | SIL Open Font License 1.1 |
| MedievalSharp | `@fontsource/medievalsharp` | Copyright (c) 2011, Wojciech 'wmk69' Kalinowski (wmk69@o2.pl) | SIL Open Font License 1.1 |

**Georgia**, the editor's default face, is a system font supplied by Windows; it is not bundled
with the application.
