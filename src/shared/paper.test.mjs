/**
 * Unit tests for the paper-appearance vocabulary in `paper.ts`.
 *
 * Run with `npm test` (Node's built-in test runner, TypeScript type stripping). `paper.ts` is
 * import-free at runtime, so Node can load it directly.
 *
 * These lock down the four things Phase 6C3 and 6C4 will depend on:
 *  - the closed material, edge and detail vocabularies and their labels,
 *  - the defaults an older note reads as, and the way anything unknown falls back to them,
 *  - `withPaper`, which may never disturb any other style field nor mutate its inputs, and
 *  - `paperClasses`, whose names the stylesheet will key off - so an unknown stored string
 *    must never reach a class name.
 *
 * The single most important rule here: selecting the `curled` *edge* must never switch the
 * `curl` *detail* on. The two are chosen independently. `curled` stays in the *persisted*
 * vocabulary (`PAPER_EDGES`) so an older note keeps round-tripping, but it is deliberately
 * absent from the *selectable* list (`PAPER_EDGE_OPTIONS`): the picker offers Straight,
 * Deckled and Torn only, and `paperEdgeSelection` reads a legacy `curled` as Straight.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PAPER,
  DEFAULT_PAPER_DETAILS,
  DEFAULT_PAPER_EDGE,
  DEFAULT_PAPER_MATERIAL,
  PAPER_DETAILS,
  PAPER_DETAIL_IDS,
  PAPER_EDGE_OPTIONS,
  PAPER_EDGES,
  PAPER_MATERIALS,
  isPaperDetailId,
  isPaperEdge,
  isPaperMaterial,
  normalizePaper,
  normalizePaperMaterial,
  paperClasses,
  paperEdgeSelection,
  paperFromStyle,
  withPaper,
  withPaperMaterial
} from './paper.ts'

/* ----------------------------------------------------------------- materials */

test('the four materials are the approved ids and labels, default first', () => {
  assert.deepEqual(
    PAPER_MATERIALS.map((material) => material.id),
    ['aged-parchment', 'vellum', 'weathered-parchment', 'handmade-paper']
  )
  assert.deepEqual(
    PAPER_MATERIALS.map((material) => material.label),
    ['Aged Parchment', 'Vellum', 'Weathered Parchment', 'Handmade Paper']
  )
  // Aged parchment is first because it is the default: the look every existing note has.
  assert.equal(PAPER_MATERIALS[0].id, DEFAULT_PAPER_MATERIAL)
})

test('the material ids are unique, machine-safe and used as class-name fragments', () => {
  assert.equal(new Set(PAPER_MATERIALS.map((material) => material.id)).size, PAPER_MATERIALS.length)
  for (const material of PAPER_MATERIALS) {
    assert.match(material.id, /^[a-z][a-z-]*$/, `${material.id} is a safe css fragment`)
    assert.ok(material.label.length > 0, `${material.id} has a label a person can read`)
  }
})

/* --------------------------------------------------------------------- edges */

test('the persisted edge vocabulary is the approved ids and labels, straight first', () => {
  assert.deepEqual(
    PAPER_EDGES.map((edge) => edge.id),
    ['straight', 'deckled', 'torn', 'curled']
  )
  assert.deepEqual(
    PAPER_EDGES.map((edge) => edge.label),
    ['Straight', 'Deckled', 'Torn', 'Curled']
  )
  assert.equal(PAPER_EDGES[0].id, DEFAULT_PAPER_EDGE)
})

test('the selectable edges are Straight, Deckled and Torn - never Curled', () => {
  assert.deepEqual(
    PAPER_EDGE_OPTIONS.map((option) => option.id),
    ['straight', 'deckled', 'torn']
  )
  assert.deepEqual(
    PAPER_EDGE_OPTIONS.map((option) => option.label),
    ['Straight', 'Deckled', 'Torn']
  )
  assert.equal(PAPER_EDGE_OPTIONS[0].id, DEFAULT_PAPER_EDGE)
  // The legacy `curled` value is persisted but never offered as a choice.
  assert.equal(
    PAPER_EDGE_OPTIONS.some((option) => option.id === 'curled'),
    false
  )
})

test('the edge ids are unique and machine-safe', () => {
  assert.equal(new Set(PAPER_EDGES.map((edge) => edge.id)).size, PAPER_EDGES.length)
  for (const edge of PAPER_EDGES) {
    assert.match(edge.id, /^[a-z][a-z-]*$/, `${edge.id} is a safe css fragment`)
    assert.ok(edge.label.length > 0, `${edge.id} has a label a person can read`)
  }
})

/* ------------------------------------------------------------------- details */

test('the five details are the approved ids and labels, all off by default', () => {
  assert.deepEqual(PAPER_DETAIL_IDS, ['texture', 'fibres', 'ageing', 'depth', 'curl'])
  assert.deepEqual(
    PAPER_DETAILS.map((detail) => detail.label),
    [
      'Surface Texture',
      'Visible Fibres',
      'Ageing and Stains',
      'Natural Shadows and Depth',
      'Curled Corners'
    ]
  )
  assert.deepEqual(DEFAULT_PAPER_DETAILS, {
    texture: false,
    fibres: false,
    ageing: false,
    depth: false,
    curl: false
  })
})

test('every detail id is unique and machine-safe', () => {
  assert.equal(new Set(PAPER_DETAIL_IDS).size, PAPER_DETAIL_IDS.length)
  for (const detail of PAPER_DETAILS) {
    assert.match(detail.id, /^[a-z][a-z-]*$/, `${detail.id} is a safe css fragment`)
  }
})

/* ----------------------------------------------------------------- validators */

test('the guards accept exactly the closed vocabularies', () => {
  for (const material of PAPER_MATERIALS) assert.ok(isPaperMaterial(material.id))
  for (const edge of PAPER_EDGES) assert.ok(isPaperEdge(edge.id))
  for (const detail of PAPER_DETAILS) assert.ok(isPaperDetailId(detail.id))

  // A material is not an edge is not a detail, and nothing unknown slips through.
  assert.equal(isPaperMaterial('vellum'), true)
  assert.equal(isPaperEdge('vellum'), false)
  assert.equal(isPaperMaterial('curled'), false)
  assert.equal(isPaperDetailId('parchment'), false)
  for (const bad of [undefined, null, 42, true, {}, [], 'Parchment', 'foo/bar']) {
    assert.equal(isPaperMaterial(bad), false, `isPaperMaterial(${JSON.stringify(bad)} is false`)
    assert.equal(isPaperEdge(bad), false, `isPaperEdge(${JSON.stringify(bad)}) is false`)
    assert.equal(isPaperDetailId(bad), false, `isPaperDetailId(${JSON.stringify(bad)}) is false`)
  }
})

/* --------------------------------------------------------------- normalisation */

test('every material id is accepted by normalisePaper', () => {
  for (const material of PAPER_MATERIALS) {
    assert.equal(normalizePaper({ material: material.id }).material, material.id)
  }
})

test('every edge id is accepted by normalisePaper', () => {
  for (const edge of PAPER_EDGES) {
    assert.equal(normalizePaper({ edge: edge.id }).edge, edge.id)
  }
})

test('each detail can be enabled on its own, with the others staying off', () => {
  for (const detail of PAPER_DETAILS) {
    const paper = normalizePaper({ details: { [detail.id]: true } })
    assert.equal(paper.details[detail.id], true, `${detail.id} can be turned on`)
    for (const other of PAPER_DETAILS) {
      if (other.id === detail.id) continue
      assert.equal(paper.details[other.id], false, `${other.id} stays off while ${detail.id} is on`)
    }
  }
})

test('all five details can be enabled together', () => {
  const paper = normalizePaper({
    details: { texture: true, fibres: true, ageing: true, depth: true, curl: true }
  })
  assert.deepEqual(paper.details, { texture: true, fibres: true, ageing: true, depth: true, curl: true })
})

test('a missing material reads as aged-parchment and a missing edge as straight', () => {
  const paper = normalizePaper({})
  assert.equal(paper.material, 'aged-parchment')
  assert.equal(paper.edge, 'straight')
})

test('missing details all default to off', () => {
  assert.deepEqual(normalizePaper({}).details, { ...DEFAULT_PAPER_DETAILS })
  assert.deepEqual(normalizePaper({ material: 'vellum', edge: 'torn' }).details, {
    ...DEFAULT_PAPER_DETAILS
  })
  // A details object missing some switches fills the rest in as off.
  assert.deepEqual(normalizePaper({ details: { fibres: true } }).details, {
    texture: false,
    fibres: true,
    ageing: false,
    depth: false,
    curl: false
  })
})

test('an unknown or malformed material falls back to aged-parchment', () => {
  for (const bad of ['parchment', 'VELLUM', 'vellum ', '', 'aged-parchment-extra', 42, null, {}, []]) {
    assert.equal(normalizePaper({ material: bad }).material, 'aged-parchment', `material ${JSON.stringify(bad)}`)
  }
})

test('an unknown or malformed edge falls back to straight', () => {
  for (const bad of ['ragged', 'Straight', 'torn ', '', 'deckle', 42, null, {}, []]) {
    assert.equal(normalizePaper({ edge: bad }).edge, 'straight', `edge ${JSON.stringify(bad)}`)
  }
})

test('an invalid detail value falls back to off, and only a real boolean is honoured', () => {
  const paper = normalizePaper({
    details: {
      texture: 'true', // a truthy string is not a boolean
      fibres: 1, // a truthy number is not a boolean
      ageing: null,
      depth: undefined,
      curl: true
    }
  })
  assert.deepEqual(paper.details, {
    texture: false,
    fibres: false,
    ageing: false,
    depth: false,
    curl: true
  })
})

test('the curled edge never turns the curl detail on by itself', () => {
  // The heart of D4: the edge is a silhouette, the curl is an independent detail.
  const curledEdge = normalizePaper({ edge: 'curled' })
  assert.equal(curledEdge.edge, 'curled')
  assert.equal(curledEdge.details.curl, false)

  // And a note can curl while keeping a straight (or any other) edge.
  const curlOnStraight = normalizePaper({ edge: 'straight', details: { curl: true } })
  assert.equal(curlOnStraight.edge, 'straight')
  assert.equal(curlOnStraight.details.curl, true)

  // The curl composes with every edge, independently of which edge is chosen.
  for (const edge of PAPER_EDGES) {
    const paper = normalizePaper({ edge: edge.id, details: { curl: true } })
    assert.equal(paper.edge, edge.id)
    assert.equal(paper.details.curl, true)
  }
})

test('a legacy stored curled edge stays valid and keeps its own value', () => {
  // Read straight off a note written by an earlier phase - the value must survive untouched.
  const stored = paperFromStyle({ paperEdge: 'curled' })
  assert.equal(stored.edge, 'curled')
  assert.equal(isPaperEdge('curled'), true)
  assert.equal(normalizePaper({ edge: 'curled' }).edge, 'curled')
  // Nothing about reading it turns the curl *detail* on.
  assert.equal(stored.details.curl, false)
})

test('paperEdgeSelection reads the stored edge as one of the three choices', () => {
  // A selectable edge selects itself so its radio is the chosen one...
  for (const option of PAPER_EDGE_OPTIONS) {
    assert.equal(paperEdgeSelection(option.id), option.id)
  }
  // ...but the legacy `curled` edge has no silhouette, so Straight reads as selected.
  assert.equal(paperEdgeSelection('curled'), 'straight')
  // Anything unknown behaves the same as the missing-value default.
  assert.equal(paperEdgeSelection(undefined), 'straight')
  assert.equal(paperEdgeSelection('ragged'), 'straight')
})

test('normalising returns a fresh object holding only the three paper fields', () => {
  const source = { material: 'vellum', edge: 'torn', details: { fibres: true }, extra: 'kept?' }
  const before = JSON.stringify(source)
  const paper = normalizePaper(source)

  assert.equal(JSON.stringify(source), before, 'the input is not mutated')
  assert.deepEqual(Object.keys(paper).sort(), ['details', 'edge', 'material'])
  // Unknown keys are never carried through.
  assert.equal('extra' in paper, false)
  assert.equal('extra' in paper.details, false)
})

test('an entirely unusable value still produces the complete default appearance', () => {
  for (const bad of [undefined, null, 42, 'vellum', [], true]) {
    assert.deepEqual(normalizePaper(bad), { ...DEFAULT_PAPER }, `normalizePaper(${JSON.stringify(bad)})`)
  }
})

/* -------------------------------------------------------------- paperFromStyle */

test('a note with no paper fields at all reads as the defaults', () => {
  assert.deepEqual(paperFromStyle(undefined), { ...DEFAULT_PAPER })
  assert.deepEqual(paperFromStyle({}), { ...DEFAULT_PAPER })
  // A legacy note that only ever set ink, font, initials or pinning.
  assert.deepEqual(
    paperFromStyle({
      inkColour: '#23456b',
      fontFamily: "'EB Garamond', Georgia, serif",
      illuminatedInitials: { mode: 'note', treatment: 'gold', size: 'medium', face: 'im-fell-english' },
      pinned: true
    }),
    { ...DEFAULT_PAPER }
  )
})

test('paperFromStyle handles malformed styles without throwing', () => {
  for (const bad of [null, 42, 'vellum', [], true]) {
    assert.deepEqual(paperFromStyle(bad), { ...DEFAULT_PAPER }, `paperFromStyle(${JSON.stringify(bad)})`)
  }
  // Malformed paper fields inside an otherwise valid style fall back field by field.
  assert.deepEqual(
    paperFromStyle({ paperMaterial: 42, paperEdge: {}, paperDetails: 'nope' }),
    { ...DEFAULT_PAPER }
  )
  assert.deepEqual(
    paperFromStyle({ paperMaterial: 'unknown', paperEdge: 'unknown', paperDetails: { curl: 'yes' } }),
    { ...DEFAULT_PAPER }
  )
})

test('paperFromStyle reads valid stored values back exactly', () => {
  const style = {
    paperMaterial: 'vellum',
    paperEdge: 'torn',
    paperDetails: { texture: true, fibres: false, ageing: true, depth: false, curl: true }
  }
  assert.deepEqual(paperFromStyle(style), {
    material: 'vellum',
    edge: 'torn',
    details: { texture: true, fibres: false, ageing: true, depth: false, curl: true }
  })
})

test('paperFromStyle never mutates the style it reads', () => {
  const style = { paperMaterial: 'handmade-paper', paperDetails: { fibres: true }, pinned: true }
  const before = JSON.stringify(style)
  paperFromStyle(style)
  assert.equal(JSON.stringify(style), before)
})

/* ------------------------------------------------------------------- withPaper */

test('withPaper writes the material, edge and all five detail booleans', () => {
  const next = withPaper(undefined, {
    material: 'weathered-parchment',
    edge: 'deckled',
    details: { texture: true, curl: true }
  })
  assert.equal(next.paperMaterial, 'weathered-parchment')
  assert.equal(next.paperEdge, 'deckled')
  // Every switch is stored explicitly, even the ones that stayed off.
  assert.deepEqual(next.paperDetails, {
    texture: true,
    fibres: false,
    ageing: false,
    depth: false,
    curl: true
  })
})

test('withPaper preserves ink, font, illuminated initials, pinned and future fields', () => {
  const style = {
    paperMaterial: 'aged-parchment',
    paperEdge: 'straight',
    paperDetails: { texture: false, fibres: false, ageing: false, depth: false, curl: false },
    fontFamily: "'EB Garamond', Georgia, serif",
    inkColour: '#23456b',
    illuminatedInitials: { mode: 'paragraph', treatment: 'blue-gold', size: 'large', face: 'cormorant-garamond' },
    pinned: true,
    // An unknown property a later phase might add must survive untouched.
    futureProperty: { some: 'value' }
  }
  const next = withPaper(style, { material: 'vellum', edge: 'torn', details: { ageing: true } })

  assert.equal(next.fontFamily, "'EB Garamond', Georgia, serif")
  assert.equal(next.inkColour, '#23456b')
  assert.deepEqual(next.illuminatedInitials, {
    mode: 'paragraph',
    treatment: 'blue-gold',
    size: 'large',
    face: 'cormorant-garamond'
  })
  assert.equal(next.pinned, true)
  assert.deepEqual(next.futureProperty, { some: 'value' })
  // And only the paper fields changed.
  assert.equal(next.paperMaterial, 'vellum')
  assert.equal(next.paperEdge, 'torn')
  assert.deepEqual(next.paperDetails, {
    texture: false,
    fibres: false,
    ageing: true,
    depth: false,
    curl: false
  })
})

test('withPaper writes a default paper onto a style that had none', () => {
  const next = withPaper({ inkColour: '#23456b' }, DEFAULT_PAPER)
  assert.equal(next.inkColour, '#23456b')
  assert.equal(next.paperMaterial, DEFAULT_PAPER_MATERIAL)
  assert.equal(next.paperEdge, DEFAULT_PAPER_EDGE)
  assert.deepEqual(next.paperDetails, { ...DEFAULT_PAPER_DETAILS })
})

test('withPaper never mutates the style or the appearance it was given', () => {
  const style = { inkColour: '#23456b', paperDetails: { fibres: true } }
  const appearance = { material: 'vellum', edge: 'torn', details: { curl: true } }
  const styleBefore = JSON.stringify(style)
  const appearanceBefore = JSON.stringify(appearance)

  const next = withPaper(style, appearance)

  assert.equal(JSON.stringify(style), styleBefore, 'the style is untouched')
  assert.equal(JSON.stringify(appearance), appearanceBefore, 'the appearance is untouched')
  assert.notEqual(next, style)
  assert.notEqual(next.paperDetails, style.paperDetails, 'a fresh details object is written')
})

test('withPaper normalises an unusable appearance rather than erroring', () => {
  const style = { inkColour: '#23456b' }
  const next = withPaper(style, { material: 'nonsense', edge: 42, details: { curl: 'yes' } })
  assert.equal(next.inkColour, '#23456b')
  assert.equal(next.paperMaterial, DEFAULT_PAPER_MATERIAL)
  assert.equal(next.paperEdge, DEFAULT_PAPER_EDGE)
  assert.deepEqual(next.paperDetails, { ...DEFAULT_PAPER_DETAILS })
})

test('withPaper round-trips through paperFromStyle unchanged', () => {
  const stored = withPaper(undefined, {
    material: 'handmade-paper',
    edge: 'curled',
    details: { texture: true, depth: true }
  })
  assert.deepEqual(paperFromStyle(stored), {
    material: 'handmade-paper',
    edge: 'curled',
    details: { texture: true, fibres: false, ageing: false, depth: true, curl: false }
  })
})

/* ------------------------------------------------------ normalizePaperMaterial */

/*
 * The material-only persistence path (Phase 7D3) validates exactly one axis. These lock down
 * the rule the main process relies on: a real material id passes through untouched, and
 * anything else - an unknown id, the wrong type, or a whole appearance object - falls back to
 * the approved default rather than reaching a note.
 */

test('normalizePaperMaterial accepts every real material id unchanged', () => {
  for (const material of PAPER_MATERIALS) {
    assert.equal(normalizePaperMaterial(material.id), material.id)
  }
})

test('normalizePaperMaterial falls back to aged-parchment for anything unusable', () => {
  for (const bad of [
    'parchment',
    'VELLUM',
    'vellum ', // trailing space
    '',
    'aged-parchment-extra',
    'plutonium',
    42,
    true,
    null,
    undefined,
    {},
    [],
    { material: 'vellum' } // a whole appearance is not a material id
  ]) {
    assert.equal(
      normalizePaperMaterial(bad),
      DEFAULT_PAPER_MATERIAL,
      `material ${JSON.stringify(bad)}`
    )
  }
})

/* -------------------------------------------------------- withPaperMaterial */

/*
 * The material-only writer. Its whole reason to exist is that it must **not** touch the legacy
 * `paperEdge` / `paperDetails` fields (or anything else): a note that stored a torn edge, a
 * curled edge or any combination of the five details keeps them exactly as they were when its
 * material changes. These are the backwards-compatibility guarantees of Phase 7D3.
 */

test('withPaperMaterial changes only the material', () => {
  const next = withPaperMaterial(
    {
      paperMaterial: 'aged-parchment',
      paperEdge: 'torn',
      paperDetails: { texture: true, fibres: true, ageing: true, depth: true, curl: true }
    },
    'vellum'
  )
  assert.equal(next.paperMaterial, 'vellum')
  assert.equal(next.paperEdge, 'torn', 'the legacy edge is untouched')
  assert.deepEqual(next.paperDetails, {
    texture: true,
    fibres: true,
    ageing: true,
    depth: true,
    curl: true
  })
})

test('withPaperMaterial keeps a legacy curled edge exactly as it was', () => {
  const next = withPaperMaterial(
    { paperMaterial: 'aged-parchment', paperEdge: 'curled', paperDetails: {} },
    'weathered-parchment'
  )
  assert.equal(next.paperMaterial, 'weathered-parchment')
  assert.equal(next.paperEdge, 'curled', 'even the legacy curled value is carried through')
})

test('withPaperMaterial preserves ink, font, illuminated initials, pinning and future fields', () => {
  const next = withPaperMaterial(
    {
      paperMaterial: 'aged-parchment',
      paperEdge: 'straight',
      paperDetails: { curl: false },
      fontFamily: "'EB Garamond', Georgia, serif",
      inkColour: '#23456b',
      illuminatedInitials: {
        mode: 'paragraph',
        treatment: 'blue-gold',
        size: 'large',
        face: 'cormorant-garamond'
      },
      pinned: true,
      futureProperty: { some: 'value' }
    },
    'vellum'
  )

  assert.equal(next.fontFamily, "'EB Garamond', Georgia, serif")
  assert.equal(next.inkColour, '#23456b')
  assert.deepEqual(next.illuminatedInitials, {
    mode: 'paragraph',
    treatment: 'blue-gold',
    size: 'large',
    face: 'cormorant-garamond'
  })
  assert.equal(next.pinned, true)
  assert.deepEqual(next.futureProperty, { some: 'value' }, 'an unknown future field survives')
  assert.equal(next.paperMaterial, 'vellum')
  assert.equal(next.paperEdge, 'straight')
})

test('withPaperMaterial writes a material onto a style that had none, inventing no legacy field', () => {
  const next = withPaperMaterial({ inkColour: '#23456b' }, 'handmade-paper')
  assert.equal(next.inkColour, '#23456b')
  assert.equal(next.paperMaterial, 'handmade-paper')
  assert.equal('paperEdge' in next, false, 'no legacy edge field is invented')
  assert.equal('paperDetails' in next, false, 'no legacy details field is invented')
})

test('withPaperMaterial never mutates the style it is given', () => {
  const style = {
    inkColour: '#23456b',
    paperMaterial: 'aged-parchment',
    paperEdge: 'torn',
    paperDetails: { fibres: true }
  }
  const before = JSON.stringify(style)
  const next = withPaperMaterial(style, 'vellum')

  assert.equal(JSON.stringify(style), before, 'the style is untouched')
  assert.notEqual(next, style, 'a fresh object is returned')
  assert.equal(next.paperMaterial, 'vellum')
})

test('withPaperMaterial normalises an unusable material rather than erroring', () => {
  const style = { inkColour: '#23456b', paperEdge: 'torn', paperDetails: { fibres: true } }
  for (const bad of ['nonsense', 42, true, null, undefined, {}, []]) {
    const next = withPaperMaterial(style, bad)
    assert.equal(next.paperMaterial, DEFAULT_PAPER_MATERIAL, `material ${JSON.stringify(bad)}`)
    assert.equal(next.paperEdge, 'torn', 'and the legacy edge is still carried through')
    assert.deepEqual(next.paperDetails, { fibres: true })
  }
})

test('withPaperMaterial round-trips the material, and reads the legacy fields back untouched', () => {
  const stored = withPaperMaterial(
    { paperEdge: 'curled', paperDetails: { fibres: true } },
    'handmade-paper'
  )
  const read = paperFromStyle(stored)
  assert.equal(read.material, 'handmade-paper')
  assert.equal(read.edge, 'curled', 'the stored legacy edge is read back')
  assert.equal(read.details.fibres, true, 'the stored legacy detail is read back')
})

/* ---------------------------------------------------------------- paperClasses */

test('paperClasses names the material and the edge, deterministically', () => {
  const classes = paperClasses({ material: 'vellum', edge: 'torn' })
  assert.equal(classes, 'paper-material--vellum paper-edge--torn')
  // Same input, same output.
  assert.equal(paperClasses({ material: 'vellum', edge: 'torn' }), classes)
})

test('paperClasses adds one class per enabled detail and omits the disabled ones', () => {
  const classes = paperClasses({
    material: 'aged-parchment',
    edge: 'straight',
    details: { texture: true, fibres: false, ageing: true, depth: false, curl: true }
  })
  assert.equal(
    classes,
    'paper-material--aged-parchment paper-edge--straight paper-detail--texture paper-detail--ageing paper-detail--curl'
  )
  // A disabled detail leaves no class behind.
  assert.equal(classes.includes('paper-detail--fibres'), false)
  assert.equal(classes.includes('paper-detail--depth'), false)
})

test('every material and edge has a class that names it', () => {
  for (const material of PAPER_MATERIALS) {
    for (const edge of PAPER_EDGES) {
      const classes = paperClasses({ material: material.id, edge: edge.id })
      assert.ok(classes.includes(`paper-material--${material.id}`))
      assert.ok(classes.includes(`paper-edge--${edge.id}`))
    }
  }
})

test('paperClasses returns the plain default classes for a note with no paper settings', () => {
  assert.equal(paperClasses(undefined), 'paper-material--aged-parchment paper-edge--straight')
  assert.equal(paperClasses({}), 'paper-material--aged-parchment paper-edge--straight')
})

test('an unknown input string can never become a class name', () => {
  const classes = paperClasses({
    material: 'javascript:alert(1)',
    edge: '"><script>',
    details: { curl: 'true' }
  })
  assert.equal(classes, 'paper-material--aged-parchment paper-edge--straight')
  // The only tokens are the known, closed ids.
  for (const token of classes.split(' ')) {
    assert.match(token, /^paper-(material|edge|detail)--[a-z-]+$/)
  }
})

test('every generated class token is from the closed vocabularies', () => {
  const allowed = new Set([
    ...PAPER_MATERIALS.map((material) => `paper-material--${material.id}`),
    ...PAPER_EDGES.map((edge) => `paper-edge--${edge.id}`),
    ...PAPER_DETAILS.map((detail) => `paper-detail--${detail.id}`)
  ])
  for (const material of PAPER_MATERIALS) {
    for (const edge of PAPER_EDGES) {
      for (const detail of PAPER_DETAILS) {
        const classes = paperClasses({
          material: material.id,
          edge: edge.id,
          details: { [detail.id]: true }
        })
        for (const token of classes.split(' ')) {
          assert.ok(allowed.has(token), `${token} is a known class`)
        }
      }
    }
  }
})

/* ---------------------------------------------------------------- immutability */

/*
 * The vocabularies and defaults are shared by every note, so a caller that mutated one
 * would silently change the appearance of all of them. The `readonly` types stop that at
 * compile time; `Object.freeze` stops it at runtime. These tests hold the runtime line:
 * in strict mode (every ES module) an assignment to a frozen object throws a TypeError,
 * and even where it does not the original value must be unchanged.
 */

test('every exported vocabulary array is frozen at runtime', () => {
  assert.ok(Object.isFrozen(PAPER_MATERIALS), 'PAPER_MATERIALS is frozen')
  assert.ok(Object.isFrozen(PAPER_EDGES), 'PAPER_EDGES is frozen')
  assert.ok(Object.isFrozen(PAPER_EDGE_OPTIONS), 'PAPER_EDGE_OPTIONS is frozen')
  assert.ok(Object.isFrozen(PAPER_DETAILS), 'PAPER_DETAILS is frozen')
  assert.ok(Object.isFrozen(PAPER_DETAIL_IDS), 'PAPER_DETAIL_IDS is frozen')
})

test('every option object inside the vocabularies is frozen', () => {
  for (const option of [
    ...PAPER_MATERIALS,
    ...PAPER_EDGES,
    ...PAPER_EDGE_OPTIONS,
    ...PAPER_DETAILS
  ]) {
    assert.ok(Object.isFrozen(option), `${option.id} option is frozen`)
  }
})

test('the exported defaults and their nested details are frozen', () => {
  assert.ok(Object.isFrozen(DEFAULT_PAPER_DETAILS), 'DEFAULT_PAPER_DETAILS is frozen')
  assert.ok(Object.isFrozen(DEFAULT_PAPER), 'DEFAULT_PAPER is frozen')
  assert.ok(Object.isFrozen(DEFAULT_PAPER.details), 'DEFAULT_PAPER.details is frozen')
})

test('changing a material label cannot change the exported label', () => {
  const aged = PAPER_MATERIALS[0]
  assert.throws(() => {
    aged.label = 'Hijacked'
  }, TypeError)
  assert.equal(PAPER_MATERIALS[0].label, 'Aged Parchment')
})

test('replacing an entry in a vocabulary cannot alter it', () => {
  const before = PAPER_MATERIALS[1]
  const lengthBefore = PAPER_MATERIALS.length
  assert.throws(() => {
    PAPER_MATERIALS[1] = { id: 'vellum', label: 'Hijacked' }
  }, TypeError)
  // Even pushing a new entry is refused, so the list cannot grow.
  assert.throws(() => {
    PAPER_EDGES.push({ id: 'ragged', label: 'Ragged' })
  }, TypeError)
  assert.equal(PAPER_MATERIALS[1], before)
  assert.equal(PAPER_MATERIALS.length, lengthBefore)
  assert.equal(PAPER_EDGES.length, 4)
})

test('changing a default detail cannot change the default', () => {
  assert.throws(() => {
    DEFAULT_PAPER_DETAILS.curl = true
  }, TypeError)
  assert.equal(DEFAULT_PAPER_DETAILS.curl, false)
})

test('changing the default appearance through its nested details cannot change it', () => {
  assert.throws(() => {
    DEFAULT_PAPER.details.curl = true
  }, TypeError)
  assert.equal(DEFAULT_PAPER.details.curl, false)
  assert.equal(DEFAULT_PAPER.material, 'aged-parchment')
  assert.equal(DEFAULT_PAPER.edge, 'straight')
})

test('a normalised appearance is fresh and mutable, independent of the defaults', () => {
  const first = normalizePaper({})
  const second = normalizePaper({})

  assert.notEqual(first, second)
  assert.notEqual(first.details, second.details)
  assert.notEqual(first.details, DEFAULT_PAPER_DETAILS)
  assert.ok(!Object.isFrozen(first.details), 'the returned details are editable')

  // A caller may edit its own copy without reaching the exported default.
  first.details.curl = true
  first.material = 'vellum'
  assert.equal(DEFAULT_PAPER_DETAILS.curl, false)
  assert.equal(DEFAULT_PAPER.material, 'aged-parchment')
  assert.equal(second.details.curl, false)
})

test('withPaper returns fresh, mutable style and detail objects', () => {
  const style = withPaper(undefined, { material: 'vellum', edge: 'torn', details: { curl: true } })
  assert.ok(!Object.isFrozen(style), 'the style is mutable')
  assert.ok(!Object.isFrozen(style.paperDetails), 'the detail object is mutable')

  // Editing what was returned cannot reach the exported defaults.
  style.paperMaterial = 'handmade-paper'
  style.paperDetails.texture = true
  assert.equal(DEFAULT_PAPER.material, 'aged-parchment')
  assert.equal(DEFAULT_PAPER_DETAILS.texture, false)

  // Two calls never share a detail object, and neither is the frozen default.
  const other = withPaper(undefined, { material: 'vellum' })
  assert.notEqual(other.paperDetails, style.paperDetails)
  assert.notEqual(other.paperDetails, DEFAULT_PAPER_DETAILS)
})

test('writing the frozen defaults still hands back an editable copy', () => {
  const style = withPaper(undefined, DEFAULT_PAPER)
  assert.notEqual(style.paperDetails, DEFAULT_PAPER_DETAILS)
  assert.ok(!Object.isFrozen(style.paperDetails))
  style.paperDetails.curl = true
  assert.equal(DEFAULT_PAPER_DETAILS.curl, false)
})
