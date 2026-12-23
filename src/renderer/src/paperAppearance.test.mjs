/**
 * Unit tests for the paper-appearance choice helpers in `paperAppearance.ts` (Phase 6C5B).
 *
 * Run with `npm test` (Node's built-in test runner with TypeScript type stripping). The two
 * modules these tests load are plain TypeScript with explicit `.ts` import specifiers, so Node
 * can resolve them directly - the same reason the editor tests load their modules by extension.
 *
 * These lock down the rules the popover depends on:
 *  - every helper returns a **complete** appearance (`material`, `edge` and all five details),
 *    because `withPaper()` fills in a default for any field a payload leaves out - a partial
 *    payload would silently reset the edge and switch every detail off;
 *  - changing one axis leaves every other axis exactly as it was;
 *  - all five details are independent, in any combination;
 *  - the `curl` *detail* (Curled Corners) is a setting of its own: it can be turned on independently
 *    of the edge, and the legacy `curled` edge - kept only so older notes round-trip - never turns
 *    it on and is never offered as a choice;
 *  - changing the material or a detail preserves the actual stored edge, including a legacy
 *    `curled`; only an explicit edge selection replaces it;
 *  - anything outside the shared vocabulary falls back to the approved default rather than
 *    reaching a note;
 *  - no helper mutates the appearance it is handed.
 *
 * The second half covers the save bookkeeping, which is what decides where a save the renderer can
 * see fail puts the note back - and which appearance the panel should be showing after each reply.
 * A resolved `setPaper` means the main process **accepted** the appearance into its in-memory state,
 * not that it reached the disk, so the renderer tracks the last accepted appearance. The main
 * process never echoes a note state back, so the renderer cannot ask it what it holds and has to
 * remember for itself; the cases that matter are the ones a fast user produces by changing two
 * settings while the first save is still in flight, where the replies can land in any order.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PAPER,
  DEFAULT_PAPER_DETAILS,
  PAPER_DETAILS,
  normalizePaper,
  paperClasses,
  paperEdgeSelection,
  paperFromStyle,
  withPaper
} from '../../shared/paper.ts'
import {
  beginPaperSave,
  paperSaveState,
  setDetail,
  setEdge,
  setMaterial,
  settlePaperSave,
  toggleDetail
} from './paperAppearance.ts'

/** A complete appearance with everything "off", built the way the app builds one. */
function appearance(overrides = {}) {
  return paperFromStyle({
    paperMaterial: 'aged-parchment',
    paperEdge: 'straight',
    paperDetails: {},
    ...overrides
  })
}

/** A full-detection of a helper's shape: three fields, the detail switches all present. */
function assertComplete(result) {
  assert.deepEqual(Object.keys(result).sort(), ['details', 'edge', 'material'])
  assert.deepEqual(Object.keys(result.details).sort(), PAPER_DETAILS.map((d) => d.id).sort())
  for (const detail of PAPER_DETAILS) {
    assert.equal(typeof result.details[detail.id], 'boolean', `${detail.id} is a definite boolean`)
  }
}

/* --------------------------------------------------------- complete appearances */

test('every helper returns the complete appearance the note is saved with', () => {
  const base = appearance({ paperMaterial: 'vellum', paperEdge: 'torn' })
  assertComplete(setMaterial(base, 'handmade-paper'))
  assertComplete(setEdge(base, 'deckled'))
  assertComplete(setDetail(base, 'fibres', true))
  assertComplete(toggleDetail(base, 'curl'))
})

test('a bare partial is still normalised into a complete appearance (the reason for the helpers)', () => {
  // This is what an incomplete payload costs: the fields it omits fall back to the defaults.
  const partial = normalizePaper({ material: 'vellum' })
  assert.equal(partial.material, 'vellum')
  assert.equal(partial.edge, 'straight', 'an omitted edge falls back to straight')
  assert.deepEqual(partial.details, { ...DEFAULT_PAPER_DETAILS }, 'omitted details all fall off')
})

/* ------------------------------------------------------------- one axis at a time */

test('setMaterial changes only the material', () => {
  const base = appearance({
    paperMaterial: 'aged-parchment',
    paperEdge: 'torn',
    paperDetails: { texture: true, curl: true }
  })
  const next = setMaterial(base, 'vellum')
  assert.equal(next.material, 'vellum')
  assert.equal(next.edge, 'torn', 'the edge is untouched')
  assert.equal(next.details.texture, true, 'the details are untouched')
  assert.equal(next.details.curl, true, 'the details are untouched')
})

test('setEdge changes only the edge', () => {
  const base = appearance({
    paperMaterial: 'handmade-paper',
    paperEdge: 'straight',
    paperDetails: { ageing: true, depth: true }
  })
  const next = setEdge(base, 'deckled')
  assert.equal(next.edge, 'deckled')
  assert.equal(next.material, 'handmade-paper', 'the material is untouched')
  assert.deepEqual(next.details, { ...base.details }, 'the details are untouched')
})

test('setDetail changes only the named detail', () => {
  const base = appearance({ paperDetails: { texture: true, ageing: true } })
  const next = setDetail(base, 'fibres', true)
  assert.equal(next.details.fibres, true)
  assert.equal(next.details.texture, true, 'a different detail is untouched')
  assert.equal(next.details.ageing, true, 'a different detail is untouched')
  assert.equal(next.details.depth, false)
  assert.equal(next.details.curl, false)
})

/* ---------------------------------------------------------- five independent switches */

test('each of the five details can be turned on and off independently', () => {
  for (const detail of PAPER_DETAILS) {
    const on = setDetail(appearance(), detail.id, true)
    assert.equal(on.details[detail.id], true, `${detail.id} turns on`)
    // Turning one on leaves the other four off.
    for (const other of PAPER_DETAILS) {
      if (other.id === detail.id) continue
      assert.equal(on.details[other.id], false, `${detail.id} on leaves ${other.id} off`)
    }
    const off = setDetail(on, detail.id, false)
    assert.equal(off.details[detail.id], false, `${detail.id} turns off again`)
  }
})

test('all five details can be on at once, and any combination keeps the others', () => {
  let all = appearance()
  for (const detail of PAPER_DETAILS) all = toggleDetail(all, detail.id)
  for (const detail of PAPER_DETAILS) assert.equal(all.details[detail.id], true, `${detail.id} is on`)

  // Turn just one back off; the other four stay on.
  const four = toggleDetail(all, 'depth')
  assert.equal(four.details.depth, false)
  for (const detail of PAPER_DETAILS) {
    if (detail.id === 'depth') continue
    assert.equal(four.details[detail.id], true, `${detail.id} is still on`)
  }
})

test('toggleDetail flips exactly one switch and never resets the others', () => {
  const base = appearance({ paperDetails: { texture: true, curl: true } })
  const once = toggleDetail(base, 'fibres')
  assert.equal(once.details.fibres, true)
  assert.equal(once.details.texture, true)
  assert.equal(once.details.curl, true)
  const twice = toggleDetail(once, 'fibres')
  assert.equal(twice.details.fibres, false)
  assert.equal(twice.details.texture, true, 'other details survive a second flip')
  assert.equal(twice.details.curl, true, 'other details survive a second flip')
})

/* ------------------------------------------- the legacy curled edge and the curl corner */

test('the curled corner detail is a setting of its own, independent of the edge', () => {
  const curledCorner = setDetail(appearance(), 'curl', true)
  assert.equal(curledCorner.details.curl, true, 'the corner can be turned on')
  assert.equal(curledCorner.edge, 'straight', 'and it lifts on a straight edge')
  assert.ok(paperClasses(curledCorner).includes('paper-detail--curl'))
})

test('a legacy curled edge is preserved by a material change', () => {
  const legacy = appearance({ paperEdge: 'curled' })
  assert.equal(legacy.edge, 'curled', 'the legacy value is read back unchanged')

  const next = setMaterial(legacy, 'vellum')
  assert.equal(next.edge, 'curled', 'the legacy edge survives a material change')
  assert.equal(next.material, 'vellum')
  assertComplete(next)
})

test('a legacy curled edge is preserved by toggling (or setting) any detail', () => {
  const legacy = appearance({ paperEdge: 'curled' })
  for (const detail of PAPER_DETAILS) {
    const on = toggleDetail(legacy, detail.id)
    assert.equal(on.edge, 'curled', `toggling ${detail.id} on keeps the legacy edge`)
    assert.equal(on.details[detail.id], true)
    const off = toggleDetail(on, detail.id)
    assert.equal(off.edge, 'curled', `toggling ${detail.id} off keeps the legacy edge`)
    assert.equal(setDetail(legacy, detail.id, true).edge, 'curled', `setting ${detail.id} keeps the legacy edge`)
    assertComplete(on)
  }
})

test('the legacy curled edge does not turn the curled-corner detail on by itself', () => {
  const legacy = appearance({ paperEdge: 'curled' })
  assert.equal(legacy.details.curl, false, 'reading the legacy edge never curls the corner')
  // The corner can be turned on while the legacy edge is still stored.
  const cornerOn = toggleDetail(legacy, 'curl')
  assert.equal(cornerOn.edge, 'curled', 'the corner and the legacy edge coexist')
  assert.equal(cornerOn.details.curl, true)
  assert.ok(paperClasses(cornerOn).includes('paper-edge--curled'))
  assert.ok(paperClasses(cornerOn).includes('paper-detail--curl'))
})

test('explicitly selecting an edge replaces the legacy curled value', () => {
  for (const chosen of ['straight', 'deckled', 'torn']) {
    const next = setEdge(appearance({ paperEdge: 'curled' }), chosen)
    assert.equal(next.edge, chosen, `choosing ${chosen} replaces the legacy edge`)
    assertComplete(next)
  }
})

test('mapping a legacy edge to its selected radio never rewrites the appearance', () => {
  const legacy = appearance({ paperEdge: 'curled' })
  const snapshot = JSON.stringify(legacy)
  // This is exactly what the picker does to decide which radio shows as chosen.
  assert.equal(paperEdgeSelection(legacy.edge), 'straight', 'the picker reads it as Straight')
  assert.equal(legacy.edge, 'curled', 'but the appearance still stores the legacy value')
  assert.equal(JSON.stringify(legacy), snapshot, 'and nothing about it was mutated')
})

test('a legacy curled appearance round-trips through the helpers and back to a style', () => {
  const legacy = appearance({ paperEdge: 'curled' })
  // A material change, then written to a style and read back: the edge is still the legacy value.
  const stored = withPaper({ inkColour: '#23456b' }, setMaterial(legacy, 'vellum'))
  assert.equal(stored.paperEdge, 'curled', 'the legacy edge reaches the style')
  const reread = paperFromStyle(stored)
  assert.equal(reread.edge, 'curled', 'and reads back unchanged')
  assert.equal(reread.material, 'vellum')
  assert.equal(stored.inkColour, '#23456b', 'the unrelated field is untouched')
})

/* ------------------------------------------------------------------- fallbacks */

test('a value outside the shared vocabulary falls back to the default, never through', () => {
  const base = appearance({ paperEdge: 'torn' })
  const next = setMaterial(base, 'unobtainium')
  assert.equal(next.material, DEFAULT_PAPER.material, 'an unknown material falls back')
  assert.equal(next.edge, 'torn', 'and the rest is still preserved')
})

/* -------------------------------------------------------------- no mutation */

test('no helper mutates the appearance it is handed', () => {
  const base = appearance({ paperMaterial: 'vellum', paperDetails: { texture: true } })
  const snapshot = JSON.stringify(base)
  setMaterial(base, 'torn')
  setEdge(base, 'deckled')
  setDetail(base, 'curl', true)
  toggleDetail(base, 'texture')
  assert.equal(JSON.stringify(base), snapshot, 'the input appearance is untouched')
  // The returned details object is a fresh copy, not the input's.
  const next = setDetail(base, 'fibres', true)
  assert.notEqual(next.details, base.details)
})

/* ----------------------------------------- where a failed save puts the note back */

/**
 * The save bookkeeping from `paperAppearance.ts`, driven the way `NoteWindow.tsx` drives it.
 *
 * `opened` is a note as the panel first sees it: the bookkeeping *and* the appearance the panel is
 * showing. `send` is a change being made - the preview moves at once, before any reply, and the
 * alert is cleared, exactly as `handlePaperChange` does. `reply` is the main process answering: a
 * success means it **accepted** the appearance into its in-memory state (not that the disk write
 * that follows has happened), and a failure is one the renderer can actually receive - an IPC
 * rejection or `{ ok: false }`. `reply` folds the answer into the bookkeeping and moves the preview
 * the way `NoteWindow` would. Keeping both halves together is the point: the cases that matter are
 * about where the *preview* ends up, not only about what `accepted` becomes.
 */
function opened(initial) {
  return { save: paperSaveState(initial), preview: initial, error: null }
}

function send(note, paper) {
  const { state, request } = beginPaperSave(note.save)
  // A change clears the alert before any reply, as the real handler does.
  return { save: state, preview: paper, error: null, request }
}

function reply(note, request, paper, failure = null) {
  const outcome = settlePaperSave(note.save, request, paper, failure)
  // `null` means "leave this alone", so the previous preview and alert carry through.
  return {
    save: outcome.state,
    preview: outcome.preview ?? note.preview,
    error: outcome.error ?? note.error
  }
}

const aged = () => appearance({ paperMaterial: 'aged-parchment' })
const vellum = () => setMaterial(appearance(), 'vellum')
const weathered = () => setMaterial(appearance(), 'weathered-parchment')
/** A failure the renderer can actually receive - not an asynchronous disk-write failure. */
const REJECTED = 'setPaper was rejected'

test('a rejected save falls back to the last appearance the main process accepted, not the one the note opened with', () => {
  // The scenario from the first review. The main process never echoes a note state back, so the
  // appearance the note opened with is the only other thing the renderer could fall back to - and
  // falling back to it would throw away a save the main process had already accepted.
  let note = opened(aged())

  // 1. Vellum is chosen, and the save is accepted.
  const vellumAppearance = setEdge(setMaterial(aged(), 'vellum'), 'deckled')
  const first = send(note, vellumAppearance)
  note = reply(first, first.request, vellumAppearance, null)
  assert.equal(note.save.accepted.material, 'vellum', 'vellum is now the appearance the main process holds')
  assert.equal(note.preview.material, 'vellum', 'and the preview shows it')

  // 2. Weathered parchment is chosen, and that save is rejected.
  const weatheredAppearance = setMaterial(vellumAppearance, 'weathered-parchment')
  const second = send(note, weatheredAppearance)
  note = reply(second, second.request, weatheredAppearance, REJECTED)

  // 3. The note goes back to vellum - the last appearance the main process accepted.
  assertComplete(note.preview)
  assert.equal(note.preview.material, 'vellum', 'back to vellum')
  assert.notEqual(
    note.preview.material,
    'aged-parchment',
    'never back to the appearance the note opened with'
  )
  assert.equal(note.preview.edge, 'deckled', 'the rollback is the whole appearance, not just the material')
  assert.equal(note.error, REJECTED, 'and the panel is given the reason it was rejected')
  assert.equal(note.save.accepted.material, 'vellum', 'what the main process accepted is unchanged')
})

test('the five-step reproduction: the preview catches up to a save that is accepted late', () => {
  // The scenario from the second review. A newer save is rejected first and rolls the preview back;
  // an older save is then accepted. The older appearance is now what the main process holds, so the
  // preview has to follow it - the bug was that it stayed on what the rejected save rolled back to.
  // 1. The note opens as aged parchment.
  let note = opened(aged())
  assert.equal(note.preview.material, 'aged-parchment')
  assert.equal(note.save.accepted.material, 'aged-parchment')

  // 2. Request 1 saves vellum, and previews it immediately.
  const first = send(note, vellum())
  note = first
  assert.equal(note.preview.material, 'vellum', 'a change previews before any reply')

  // 3. Request 2 saves weathered parchment, and its preview takes over.
  const second = send(note, weathered())
  note = second
  assert.equal(note.preview.material, 'weathered-parchment')

  // 4. Request 2 is rejected first, so the preview rolls back to what the main process holds.
  note = reply(note, second.request, weathered(), REJECTED)
  assert.equal(note.preview.material, 'aged-parchment', 'the rejected newer save rolls the preview back')
  assert.equal(note.save.accepted.material, 'aged-parchment')
  assert.equal(note.error, REJECTED)

  // 5. Request 1 is accepted afterwards.
  note = reply(note, first.request, vellum(), null)
  assert.equal(note.save.accepted.material, 'vellum', 'vellum is what the main process now holds')
  assert.equal(note.preview.material, 'vellum', 'and the visible preview agrees with it')
  assert.notEqual(note.preview.material, 'aged-parchment', 'it does not stay on aged parchment')
})

test('the panel is told to show a failure, and told nothing when a save succeeds', () => {
  const good = send(opened(aged()), vellum())
  const succeeded = reply(good, good.request, vellum(), null)
  assert.equal(succeeded.error, null, 'a successful save raises no alert')
  assert.equal(succeeded.save.accepted.material, 'vellum')

  const bad = send(succeeded, weathered())
  const failed = reply(bad, bad.request, weathered(), REJECTED)
  assert.equal(failed.error, REJECTED, 'a failed save carries the reason the renderer received')
  assert.equal(failed.preview.material, 'vellum', 'and the preview falls back to the last accepted appearance')
})

/* -------------------------------------------------- overlapping saves */

test('an earlier success is the accepted fallback, and the preview follows it, when a newer save fails', () => {
  let note = opened(aged())
  const first = send(note, vellum())
  note = first
  const second = send(note, weathered())
  note = second

  // The earlier save is accepted while the newer one is still in flight. It really was accepted, so
  // it - not the appearance the note opened with - is what a later failure falls back to. The newer
  // save owns the preview for now, so the earlier success does not disturb it.
  note = reply(note, first.request, vellum(), null)
  assert.equal(note.save.accepted.material, 'vellum', 'the earlier save was accepted')
  assert.equal(note.save.latest, second.request, 'and the newer save is still the newest')
  assert.equal(note.preview.material, 'weathered-parchment', 'so its preview is left alone')

  const failed = reply(note, second.request, weathered(), REJECTED)
  assert.equal(failed.save.accepted.material, 'vellum', 'the newer failure fell back to the earlier save')
  assert.equal(failed.preview.material, 'vellum', 'and the preview agrees with the accepted appearance')
  assert.equal(failed.error, REJECTED)
})

test('an older success never displaces a newer accepted appearance', () => {
  let note = opened(aged())
  const first = send(note, vellum())
  note = first
  const second = send(note, weathered())
  note = second

  // The newer save is accepted first...
  note = reply(note, second.request, weathered(), null)
  assert.equal(note.save.accepted.material, 'weathered-parchment')
  assert.equal(note.preview.material, 'weathered-parchment')

  // ...and the older reply lands afterwards. It must not put the older appearance back, in the
  // panel or in what the main process is taken to hold.
  const older = reply(note, first.request, vellum(), null)
  assert.equal(older.save.accepted.material, 'weathered-parchment', 'the older success is ignored')
  assert.equal(older.preview.material, 'weathered-parchment', 'and never overwrites the newer preview')
})

test('a stale failure neither rolls the preview back nor displays a stale error', () => {
  let note = opened(aged())
  const first = send(note, vellum())
  note = first
  const second = send(note, weathered())
  note = second

  // The earlier save fails while the newer one is still in flight: the user has already moved on,
  // so there is nothing to undo and nothing to say.
  const inFlight = reply(note, first.request, vellum(), 'the first save failed')
  assert.equal(inFlight.error, null, 'a stale failure says nothing')
  assert.equal(inFlight.preview.material, 'weathered-parchment', 'and does not roll the preview back')
  assert.equal(inFlight.save.accepted.material, 'aged-parchment', 'and accepts nothing')

  // Even once the newer save is accepted, the stale failure has changed nothing.
  const newest = reply(inFlight, second.request, weathered(), null)
  assert.equal(newest.save.accepted.material, 'weathered-parchment')
  assert.equal(newest.preview.material, 'weathered-parchment')
  assert.equal(newest.error, null, 'and no stale error was raised along the way')
})

/* ------------------------------------------- the ids, the pending set, no mutation */

test('starting a save registers it pending and its reply takes it out again', () => {
  const first = send(opened(aged()), vellum())
  assert.deepEqual(first.save.pending, [first.request], 'a started save is pending')

  const second = send(first, weathered())
  assert.deepEqual(second.save.pending, [first.request, second.request], 'both saves are now pending')

  const settled = reply(second, first.request, vellum(), null)
  assert.deepEqual(settled.save.pending, [second.request], 'the answered save is no longer pending')

  const done = reply(settled, second.request, weathered(), null)
  assert.deepEqual(done.save.pending, [], 'and neither is left behind')
})

test('save ids only increase, and starting a save accepts nothing', () => {
  let save = paperSaveState(aged())
  assert.equal(save.latest, 0, 'no save has been started')
  assert.equal(save.acceptedRequest, 0, 'and none has been accepted')
  assert.deepEqual(save.pending, [], 'and nothing is in flight')

  const ids = []
  for (let i = 0; i < 3; i += 1) {
    const started = beginPaperSave(save)
    save = started.state
    ids.push(started.request)
  }
  assert.deepEqual(ids, [1, 2, 3], 'each save gets a new id')
  assert.equal(save.latest, 3)
  assert.equal(save.acceptedRequest, 0, 'starting a save is not a save')
  assert.equal(save.accepted.material, 'aged-parchment', 'so nothing is accepted by it')
  assert.deepEqual(save.pending, [1, 2, 3], 'and all three are still waiting for a reply')
})

test('no save helper mutates the state it is handed', () => {
  const save = paperSaveState(aged())
  const snapshot = JSON.stringify(save)
  beginPaperSave(save)
  settlePaperSave(save, 1, vellum(), null)
  settlePaperSave(save, 1, vellum(), 'it failed')
  assert.equal(JSON.stringify(save), snapshot, 'the recorded state is untouched')
})
