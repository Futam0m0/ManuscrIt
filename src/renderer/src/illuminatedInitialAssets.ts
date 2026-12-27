/**
 * The bundled illuminated-initial alphabet.
 *
 * Every letter A-Z is supplied in the four approved treatments (red-gold, blue-gold,
 * green-gold and gold): 104 SVG files in all, each a self-contained, transparent piece of
 * artwork on the shared `-4 -4 208 228` viewBox. They live under
 * `assets/illuminated-initials/` beside this module and are the ones the build emits.
 *
 * Vite resolves each file to a fingerprinted URL at build time and emits it into
 * `out/renderer/assets/`, so the artwork is packaged by the normal production build - no
 * `extraResources`, no manual copying - exactly as the paper textures are (see
 * `paperTextures.ts`). The lookup is deliberately kept in the renderer: the shared
 * vocabulary module (`src/shared/illuminatedInitials.ts`) must stay bundler-independent, so
 * it must never import these assets itself.
 *
 * The artwork is referenced **externally** - an image URL, never SVG markup inlined into the
 * document. Each file namespaces its own `<defs>` (gradients, groups) after itself, so
 * loading the files as images keeps every id in its own document and two initials - or two
 * notes - can never clash over a gradient id.
 */
import type { InitialsTreatment } from '../../shared/noteFile.ts'
import { initialArtworkName } from '../../shared/illuminatedInitials.ts'

/*
 * `import.meta.glob` is resolved by Vite at build time: it globs the folder, resolves each
 * match to its emitted URL, and returns `path -> url`. `eager` inlines the map (no dynamic
 * import at runtime), `query: '?url'` asks for the asset URL rather than the file's text,
 * and `import: 'default'` takes that URL as the module's default export.
 */
const illustrations = import.meta.glob('./assets/illuminated-initials/*.svg', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>

/**
 * The URL of the artwork for one letter and treatment, or `null` when there is none.
 *
 * The letter is upper-cased first, so a lowercase `a` in the note resolves to the `A`
 * artwork - the same file the uppercase input uses. A character that is not an ASCII letter,
 * or a treatment with no file, yields `null` and the editor simply draws nothing.
 */
export function initialArtworkUrl(letter: string, treatment: InitialsTreatment): string | null {
  const name = initialArtworkName(letter, treatment)
  return illustrations[`./assets/illuminated-initials/${name}`] ?? null
}
