/**
 * The bundled paper textures (Phase 7D2).
 *
 * Each of the four approved materials is a seamless, opaque tile. The originals live in
 * `assets/paper/*.png` at the repository root and are the source of truth; the files imported
 * here are the WebP derivatives produced from them and committed under this folder.
 *
 * Vite resolves every import below to a fingerprinted URL at build time and emits the file into
 * `out/renderer/assets/`, so the images are packaged by the normal production build - no
 * `extraResources`, no manual copying. The import is deliberately kept in the renderer: the
 * shared vocabulary module (`src/shared/paper.ts`) must stay bundler-independent, so it must
 * never import these assets itself.
 */
import type { PaperMaterialId } from '../../shared/paper.ts'

import agedParchment from './assets/paper/materials/aged-parchment.webp'
import vellum from './assets/paper/materials/vellum.webp'
import weatheredParchment from './assets/paper/materials/weathered-parchment.webp'
import handmadePaper from './assets/paper/materials/handmade-paper.webp'

/** Every approved material, mapped to the URL of its bundled texture. */
export const PAPER_TEXTURE_URLS: Record<PaperMaterialId, string> = {
  'aged-parchment': agedParchment,
  vellum,
  'weathered-parchment': weatheredParchment,
  'handmade-paper': handmadePaper
}
