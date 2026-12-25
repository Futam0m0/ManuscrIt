/**
 * The paper-appearance vocabulary shared by the note window, the formatting toolbar and the
 * main process: the closed material, edge and detail lists, the validators, the
 * style-reading and style-writing helpers and the CSS class mapping.
 *
 * This module is deliberately **import-free at runtime** (only an erased type-only import),
 * so it can be used from the renderer, from the main process and from plain Node tests
 * without any resolution setup - the same rule `noteFile.ts` and `richText.ts` follow.
 *
 * Three axes are stored apart and combine independently:
 *
 *  - the **material** (`style.paperMaterial`), a closed id such as `vellum`,
 *  - the **edge** (`style.paperEdge`), a closed id such as `torn`, and
 *  - the **details** (`style.paperDetails`), five independent on/off switches.
 *
 * `curled` remains a value of the *edge* vocabulary purely for compatibility: a note written by
 * an earlier phase may have stored `paperEdge: "curled"`, and such a note must keep reading and
 * round-tripping unchanged. It paints no silhouette of its own - the curled-corner look is the
 * independent `curl` *detail*. {@link PAPER_EDGE_OPTIONS}, the list the picker offers, therefore
 * leaves `curled` out: the user is offered `straight`, `deckled` and `torn`, and a note still
 * holding `curled` keeps that stored value (unrewritten) until a real edge is chosen.
 *
 * The default appearance is exactly the one a note already has - `aged-parchment`, a
 * `straight` edge and every detail off - so an older note, and a brand-new one, render
 * precisely as they did before this vocabulary existed.
 *
 * The exported vocabularies and defaults are frozen with `Object.freeze` at runtime as well
 * as marked `readonly` in the types, so no caller can mutate the shared lists or the
 * defaults. The values the helpers *return* are always fresh, mutable copies instead.
 */

import type { NoteStyle } from './noteFile'

/* -------------------------------------------------------------------- materials */

/** The closed set of paper materials. */
export type PaperMaterialId = 'aged-parchment' | 'vellum' | 'weathered-parchment' | 'handmade-paper'

export interface PaperMaterialOption {
  id: PaperMaterialId
  label: string
}

/**
 * The four materials, in the order the appearance picker will offer them. `aged-parchment`
 * is first because it is the default: the look every existing note already has.
 */
export const PAPER_MATERIALS: readonly PaperMaterialOption[] = Object.freeze([
  Object.freeze<PaperMaterialOption>({ id: 'aged-parchment', label: 'Aged Parchment' }),
  Object.freeze<PaperMaterialOption>({ id: 'vellum', label: 'Vellum' }),
  Object.freeze<PaperMaterialOption>({ id: 'weathered-parchment', label: 'Weathered Parchment' }),
  Object.freeze<PaperMaterialOption>({ id: 'handmade-paper', label: 'Handmade Paper' })
])

/* ------------------------------------------------------------------------ edges */

/** The closed set of paper edge silhouettes. */
export type PaperEdgeId = 'straight' | 'deckled' | 'torn' | 'curled'

/** The edge ids the user may actually pick; `curled` is deliberately not one of them. */
export type PaperEdgeChoiceId = 'straight' | 'deckled' | 'torn'

export interface PaperEdgeOption {
  id: PaperEdgeId
  label: string
}

export interface PaperEdgeChoiceOption {
  id: PaperEdgeChoiceId
  label: string
}

/**
 * The complete persisted edge vocabulary, including the legacy `curled` value.
 *
 * `straight` is the default (today's rectangular note). See the module comment: `curled` is a
 * vocabulary value only - the corner peel it names is painted by the independent `curl`
 * detail, not switched on by choosing this edge. It stays in this list so a note stored by an
 * earlier phase (`paperEdge: "curled"`) still validates and round-trips; the picker offers
 * {@link PAPER_EDGE_OPTIONS} instead.
 */
export const PAPER_EDGES: readonly PaperEdgeOption[] = Object.freeze([
  Object.freeze<PaperEdgeOption>({ id: 'straight', label: 'Straight' }),
  Object.freeze<PaperEdgeOption>({ id: 'deckled', label: 'Deckled' }),
  Object.freeze<PaperEdgeOption>({ id: 'torn', label: 'Torn' }),
  Object.freeze<PaperEdgeOption>({ id: 'curled', label: 'Curled' })
])

/**
 * The three edges the appearance picker offers, in order. `straight` is first because it is
 * the default. `curled` is missing on purpose: it paints no silhouette of its own (the corner
 * peel is the separate `curl` detail), so it must never be offered as a user choice.
 */
export const PAPER_EDGE_OPTIONS: readonly PaperEdgeChoiceOption[] = Object.freeze([
  Object.freeze<PaperEdgeChoiceOption>({ id: 'straight', label: 'Straight' }),
  Object.freeze<PaperEdgeChoiceOption>({ id: 'deckled', label: 'Deckled' }),
  Object.freeze<PaperEdgeChoiceOption>({ id: 'torn', label: 'Torn' })
])

/**
 * The selectable option that should read as *selected* for a stored edge.
 *
 * A stored value that is one of {@link PAPER_EDGE_OPTIONS} selects itself. The legacy `curled`
 * value (and anything unknown) has no independent silhouette, so the picker shows `straight`
 * as the effective selection - without this rewriting what the note actually stores. An
 * explicit choice replaces the stored value normally.
 */
export function paperEdgeSelection(edge: unknown): PaperEdgeChoiceId {
  return PAPER_EDGE_OPTIONS.some((option) => option.id === edge)
    ? (edge as PaperEdgeChoiceId)
    : 'straight'
}

/* ---------------------------------------------------------------------- details */

/** The five independent paper details. */
export type PaperDetailId = 'texture' | 'fibres' | 'ageing' | 'depth' | 'curl'

export interface PaperDetailOption {
  id: PaperDetailId
  label: string
}

/**
 * The five details, in a stable order. Each is an independent on/off switch; none is tied
 * to a material or an edge. All are off by default, because the baseline parchment (its
 * vignette and its basic shadow) is already part of the note's own look.
 */
export const PAPER_DETAILS: readonly PaperDetailOption[] = Object.freeze([
  Object.freeze<PaperDetailOption>({ id: 'texture', label: 'Surface Texture' }),
  Object.freeze<PaperDetailOption>({ id: 'fibres', label: 'Visible Fibres' }),
  Object.freeze<PaperDetailOption>({ id: 'ageing', label: 'Ageing and Stains' }),
  Object.freeze<PaperDetailOption>({ id: 'depth', label: 'Natural Shadows and Depth' }),
  Object.freeze<PaperDetailOption>({ id: 'curl', label: 'Curled Corners' })
])

/** The detail ids alone, in the same order, for iteration that needs no labels. */
export const PAPER_DETAIL_IDS: readonly PaperDetailId[] = Object.freeze(
  PAPER_DETAILS.map((detail) => detail.id)
)

/* ------------------------------------------------------------------- persistence */

/**
 * The paper detail switches exactly as they are stored on `style.paperDetails`. Every field
 * is optional: an absent switch means "off". Material and edge are **not** stored here -
 * they are the note's own `paperMaterial` / `paperEdge` fields.
 */
export interface PaperDetails {
  texture?: boolean
  fibres?: boolean
  ageing?: boolean
  depth?: boolean
  curl?: boolean
}

/** The same five switches with every one resolved to a definite on/off. */
export type PaperDetailState = Required<PaperDetails>

/**
 * The paper fields as they are persisted on a note's `style`. Declared here rather than in
 * `noteFile.ts` so this phase adds no field to the shared schema: a `NoteStyle` is already
 * structurally assignable to it.
 */
export interface PaperStyleFields {
  paperMaterial?: string
  paperEdge?: string
  paperDetails?: PaperDetails
}

/** A style object guaranteed to carry the normalised paper fields (assignable to `NoteStyle`). */
export type StyleWithPaper = NoteStyle & PaperStyleFields

/**
 * A complete, normalised paper appearance. Returned by {@link normalizePaper} and
 * {@link paperFromStyle}; every field is present and valid, so a renderer can paint it
 * without re-checking anything.
 */
export interface PaperAppearance {
  material: PaperMaterialId
  edge: PaperEdgeId
  details: PaperDetailState
}

/* --------------------------------------------------------------------- defaults */

/** The default material: the aged parchment every existing note already looks like. */
export const DEFAULT_PAPER_MATERIAL: PaperMaterialId = 'aged-parchment'
/** The default edge: the straight, rectangular note of Phase 1-6B. */
export const DEFAULT_PAPER_EDGE: PaperEdgeId = 'straight'

/** The default details: every switch off, so only the baseline appearance shows. */
export const DEFAULT_PAPER_DETAILS: PaperDetailState = Object.freeze({
  texture: false,
  fibres: false,
  ageing: false,
  depth: false,
  curl: false
})

/**
 * The default appearance, and the value an older note without paper fields reads as.
 * `details` is the frozen {@link DEFAULT_PAPER_DETAILS} object, so nothing can reach in
 * through the nested reference either.
 */
export const DEFAULT_PAPER: PaperAppearance = Object.freeze({
  material: DEFAULT_PAPER_MATERIAL,
  edge: DEFAULT_PAPER_EDGE,
  details: DEFAULT_PAPER_DETAILS
})

/* ------------------------------------------------------------------ validating */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True when `value` is one of the four materials the app can paint. */
export function isPaperMaterial(value: unknown): value is PaperMaterialId {
  return typeof value === 'string' && PAPER_MATERIALS.some((option) => option.id === value)
}

/** True when `value` is one of the four edges the app can paint. */
export function isPaperEdge(value: unknown): value is PaperEdgeId {
  return typeof value === 'string' && PAPER_EDGES.some((option) => option.id === value)
}

/** True when `value` is one of the five detail ids. */
export function isPaperDetailId(value: unknown): value is PaperDetailId {
  return typeof value === 'string' && PAPER_DETAILS.some((option) => option.id === value)
}

/** A detail switch is only ever a real boolean; anything else is "off". */
function normalizeDetail(value: unknown): boolean {
  return typeof value === 'boolean' ? value : false
}

/* ------------------------------------------------------------------ normalising */

/**
 * Coerce an untrusted value into a complete, safe paper appearance.
 *
 * `value` is expected to look like `{ material, edge, details }` (the shape
 * {@link paperFromStyle} builds). Anything missing, unknown or incorrectly typed falls back
 * to the approved default for that field: an unknown material to `aged-parchment`, an
 * unknown edge to `straight`, and any non-boolean detail to `off`. The returned object is
 * always fresh and holds only these three fields - no unknown key is carried through.
 *
 * The edge is never consulted when resolving the details, so a `curled` edge does **not**
 * switch the `curl` detail on: the caller asks for the curl separately.
 */
export function normalizePaper(value: unknown): PaperAppearance {
  const record = isRecord(value) ? value : {}
  const details = isRecord(record['details']) ? record['details'] : {}

  return {
    material: isPaperMaterial(record['material']) ? record['material'] : DEFAULT_PAPER_MATERIAL,
    edge: isPaperEdge(record['edge']) ? record['edge'] : DEFAULT_PAPER_EDGE,
    details: {
      texture: normalizeDetail(details['texture']),
      fibres: normalizeDetail(details['fibres']),
      ageing: normalizeDetail(details['ageing']),
      depth: normalizeDetail(details['depth']),
      curl: normalizeDetail(details['curl'])
    }
  }
}

/**
 * Coerce an untrusted value into a valid material id.
 *
 * An unknown, missing or incorrectly typed value falls back to `aged-parchment` (the approved
 * default), so a caller can never write a material the app cannot paint. This is the *only*
 * axis the material-only persistence path validates.
 */
export function normalizePaperMaterial(value: unknown): PaperMaterialId {
  return isPaperMaterial(value) ? value : DEFAULT_PAPER_MATERIAL
}

/* --------------------------------------------------------------- style reading */

/**
 * The paper appearance of a note.
 *
 * A note with no paper fields at all - every note written before this phase - reads as the
 * defaults instead of erroring, so an older parchment opens unchanged. `undefined`, `null`
 * and malformed values are all handled the same way. The style is only read, never changed.
 */
export function paperFromStyle(style: NoteStyle | undefined): PaperAppearance {
  const source = style as (NoteStyle & { paperDetails?: unknown }) | undefined
  return normalizePaper({
    material: source?.paperMaterial,
    edge: source?.paperEdge,
    details: source?.paperDetails
  })
}

/* --------------------------------------------------------------- style writing */

/**
 * A copy of `style` with a new paper appearance, leaving every unrelated field (ink, font,
 * illuminated initials, pinning, and any future style property) untouched.
 *
 * `appearance` is normalised first, so only the three paper fields can ever be written and
 * all five detail switches are stored explicitly. Neither the style nor the appearance is
 * mutated. `appearance` is a *complete* appearance - build one with {@link paperFromStyle}
 * and adjust the part you want to change.
 */
export function withPaper(style: NoteStyle | undefined, appearance: unknown): StyleWithPaper {
  const next = normalizePaper(appearance)
  return {
    ...(style ?? {}),
    paperMaterial: next.material,
    paperEdge: next.edge,
    paperDetails: { ...next.details }
  }
}

/**
 * A copy of `style` with a new paper **material**, and nothing else changed.
 *
 * This is the material-only writer the new design uses: only `style.paperMaterial` moves. The
 * legacy `style.paperEdge` and `style.paperDetails` are carried through exactly as they were -
 * they are neither written nor normalised - and every unrelated field (ink, font, illuminated
 * initials, pinning and any future style property) is preserved by the spread. An unknown or
 * malformed material falls back to `aged-parchment` rather than being written through.
 *
 * Neither the style nor the material is mutated: the returned object is a fresh copy. `style`
 * is not required to carry a paper material already - a note written before the paper existed
 * simply gains one.
 */
export function withPaperMaterial(style: NoteStyle | undefined, material: unknown): StyleWithPaper {
  return {
    ...(style ?? {}),
    paperMaterial: normalizePaperMaterial(material)
  }
}

/* ------------------------------------------------------------- CSS class mapping */

/**
 * The CSS classes that paint one appearance.
 *
 * The naming convention, fixed here so Phase 6C4 can rely on it:
 *
 *  - `paper-material--<material-id>` - one per material, e.g. `paper-material--vellum`,
 *  - `paper-edge--<edge-id>`         - one per edge,     e.g. `paper-edge--torn`,
 *  - `paper-detail--<detail-id>`     - one per *enabled* detail, e.g. `paper-detail--fibres`.
 *
 * The material and edge classes are always present; a detail class is present only while
 * that detail is on. Every id comes from the closed vocabularies above and the input is
 * normalised first, so no user-supplied string can ever reach a class name.
 */
export function paperClasses(appearance: unknown): string {
  const paper = normalizePaper(appearance)
  const classes = [`paper-material--${paper.material}`, `paper-edge--${paper.edge}`]

  for (const detail of PAPER_DETAILS) {
    if (paper.details[detail.id]) classes.push(`paper-detail--${detail.id}`)
  }

  return classes.join(' ')
}
