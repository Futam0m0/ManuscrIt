/**
 * Autosave tests for the Phase 4 content and ink writes.
 *
 * `noteRepository.ts` wires the debounced write queue in one specific way, and it does so
 * for a reason worth testing: the write reads the note **at write time**, not when it was
 * queued, so the newest document always wins. This file reproduces that wiring exactly
 * (same `createWriteQueue` call shape, same read-at-write-time body) over a fake disk, so
 * the autosave guarantees can be exercised without Electron or a real filesystem.
 *
 * `writeQueue.ts` deliberately imports nothing, so Node can load it directly with its
 * TypeScript type stripping. The note documents go through the real `normalizeDoc`, which
 * is the same coercion the `note:set-content` handler applies.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWriteQueue } from './writeQueue.ts'
import { createNoteRecord, normalizeDoc, textFromDoc } from '../../shared/noteFile.ts'
import { DEFAULT_INITIALS, initialsFromStyle, withInitials } from '../../shared/illuminatedInitials.ts'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A stand-in for `Notes/<id>.note.json` files. */
function fakeDisk() {
  const files = new Map()
  let writes = 0
  return {
    files,
    get writes() {
      return writes
    },
    async save(note, latencyMs = 0) {
      writes += 1
      if (latencyMs > 0) await wait(latencyMs)
      files.set(note.id, JSON.stringify(note))
    },
    read(id) {
      const raw = files.get(id)
      return raw ? JSON.parse(raw) : null
    }
  }
}

/**
 * The repository's autosave, reduced to what Phase 4 uses: an in-memory note map plus the
 * queue, with the write reading the note as it is *when it runs*.
 */
function repositoryLike({ delayMs = 30, latencyMs = 0 } = {}) {
  const disk = fakeDisk()
  const notes = new Map()

  const queue = createWriteQueue({
    delayMs,
    write: async (id) => {
      const note = notes.get(id)
      if (!note) return // deleted before this ran
      await disk.save(note, latencyMs)
    }
  })

  return {
    disk,
    queue,
    /** What `repository.create` does: register the note and write it straight away. */
    async create(id, init = {}) {
      const note = createNoteRecord({ id, ...init })
      notes.set(id, note)
      await queue.writeNow(id)
      return note
    },
    /** Exactly what `note:set-content` does. */
    setContent(id, doc) {
      const content = normalizeDoc(doc)
      if (!content) return false
      const note = notes.get(id)
      if (!note) return false
      notes.set(id, { ...note, content, updatedAt: new Date().toISOString() })
      queue.schedule(id)
      return true
    },
    /** Exactly what `note:set-ink` does. */
    setInk(id, inkColour) {
      const note = notes.get(id)
      if (!note) return false
      notes.set(id, {
        ...note,
        style: { ...(note.style ?? {}), inkColour },
        updatedAt: new Date().toISOString()
      })
      queue.schedule(id)
      return true
    },
    /**
     * Exactly what `note:set-initials` does: the settings are normalised against the note's
     * *own* settings (never against the defaults alone), so a partial or unusable payload
     * cannot reset the rest of the note's choices.
     */
    setInitials(id, initials) {
      const note = notes.get(id)
      if (!note) return false
      notes.set(id, {
        ...note,
        style: withInitials(note.style, initials),
        updatedAt: new Date().toISOString()
      })
      queue.schedule(id)
      return true
    },
    /** What closing a note does: write what is pending, right now. */
    persist: (id) => queue.writeNow(id),
    /** What quitting the application does. */
    flush: () => queue.flushAll(),
    /** What deleting a note does. */
    remove: async (id) => {
      queue.cancel(id)
      await queue.settled(id)
      notes.delete(id)
      disk.files.delete(id)
    },
    /** Open the saved file again, the way a restart would. */
    reopen(id) {
      const stored = disk.read(id)
      return stored ? { ...stored, content: normalizeDoc(stored.content) } : null
    },
    note: (id) => notes.get(id)
  }
}

const paragraph = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
})
const boldWord = (text) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text, marks: [{ type: 'bold' }] }]
    }
  ]
})

test('typing does not touch the disk until the typing stops', async () => {
  const repo = repositoryLike({ delayMs: 40 })
  await repo.create('note-1', { content: paragraph('') })
  const afterCreate = repo.disk.writes

  // A burst of keystrokes, each a separate document.
  let typed = ''
  for (const character of 'hear ye') {
    typed += character
    repo.setContent('note-1', paragraph(typed))
    await wait(2)
  }

  assert.equal(repo.disk.writes, afterCreate, 'no write happened during the burst')
  await repo.flush()
  assert.equal(repo.disk.writes, afterCreate + 1, 'the burst collapses into one write')
})

test('the write carries the newest document, not the one from when it was queued', async () => {
  const repo = repositoryLike({ delayMs: 20 })
  await repo.create('note-1', { content: paragraph('') })

  repo.setContent('note-1', paragraph('first'))
  repo.setContent('note-1', paragraph('second'))
  repo.setContent('note-1', paragraph('third'))
  await repo.flush()

  assert.equal(textFromDoc(repo.reopen('note-1').content), 'third')
})

test('a slow write in flight cannot overwrite newer content', async () => {
  const repo = repositoryLike({ delayMs: 5, latencyMs: 40 })
  await repo.create('note-1', { content: paragraph('') })

  repo.setContent('note-1', paragraph('older'))
  await wait(15) // the write for "older" is now in flight, holding the disk open

  repo.setContent('note-1', paragraph('newer'))
  await repo.flush()

  assert.equal(textFromDoc(repo.reopen('note-1').content), 'newer')
})

test('an edit made while a write is in flight still lands last', async () => {
  const repo = repositoryLike({ delayMs: 5, latencyMs: 30 })
  await repo.create('note-1', { content: paragraph('') })

  repo.setContent('note-1', paragraph('one'))
  await wait(10)
  repo.setContent('note-1', paragraph('two'))
  await wait(10)
  repo.setContent('note-1', paragraph('three'))
  await repo.flush()
  await wait(60) // give any straggling write time to land, so it would show up as stale

  assert.equal(textFromDoc(repo.reopen('note-1').content), 'three')
})

test('formatting applied and then immediately closed is saved', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('hear ye') })

  repo.setContent('note-1', boldWord('hear ye'))
  // Closing the note writes immediately instead of waiting for the debounce.
  await repo.persist('note-1')

  const reopened = repo.reopen('note-1')
  assert.equal(textFromDoc(reopened.content), 'hear ye')
  assert.deepEqual(reopened.content.content[0].content[0].marks, [{ type: 'bold' }])
})

test('a colour and a font survive the round trip through the disk', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('') })

  repo.setContent('note-1', {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'hear ye',
            marks: [
              {
                type: 'textStyle',
                attrs: { fontFamily: "'EB Garamond', Georgia, serif", color: '#9c2b1b' }
              },
              { type: 'bold' }
            ]
          }
        ]
      }
    ]
  })
  await repo.persist('note-1')

  const marks = repo.reopen('note-1').content.content[0].content[0].marks
  assert.deepEqual(marks, [
    {
      type: 'textStyle',
      attrs: { fontFamily: "'EB Garamond', Georgia, serif", color: '#9c2b1b' }
    },
    { type: 'bold' }
  ])
})

test('a list survives the round trip through the disk', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('') })

  repo.setContent('note-1', {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'oats' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ale' }] }] }
        ]
      }
    ]
  })
  await repo.flush()

  const content = repo.reopen('note-1').content
  assert.equal(content.content[0].type, 'bulletList')
  const items = content.content[0].content.map((item) => item.content[0].content[0].text)
  assert.deepEqual(items, ['oats', 'ale'])
})

test('the whole-note ink is saved without touching the text', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('hear ye') })

  repo.setInk('note-1', '#23456b')
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.equal(reopened.style.inkColour, '#23456b')
  assert.equal(textFromDoc(reopened.content), 'hear ye')
  assert.equal(reopened.content.content[0].content[0].marks, undefined)
})

test('changing the whole-note ink leaves an individual colour in place', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('') })

  repo.setContent('note-1', {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'red', marks: [{ type: 'textStyle', attrs: { color: '#9c2b1b' } }] },
          { type: 'text', text: ' plain' }
        ]
      }
    ]
  })
  repo.setInk('note-1', '#5a2f63')
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.equal(reopened.style.inkColour, '#5a2f63')
  assert.deepEqual(reopened.content.content[0].content[0].marks, [
    { type: 'textStyle', attrs: { color: '#9c2b1b' } }
  ])
  assert.equal(reopened.content.content[0].content[1].marks, undefined)
})

test('an empty note is still a valid, savable note', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: { type: 'doc', content: [{ type: 'paragraph' }] } })
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.deepEqual(reopened.content, { type: 'doc', content: [{ type: 'paragraph' }] })
  assert.equal(textFromDoc(reopened.content), '')
})

test('an existing note keeps its text when the editor starts writing', async () => {
  // A note as Phase 3 wrote it: plain paragraphs, no marks, no style.
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', {
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hear ye' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second line' }] }
      ]
    }
  })
  await repo.flush()

  // The editor opens it, retypes nothing, and saves it back unchanged.
  const asLoaded = repo.reopen('note-1').content
  assert.equal(textFromDoc(asLoaded), 'Hear ye\n\nSecond line')
  repo.setContent('note-1', asLoaded)
  await repo.flush()

  assert.equal(textFromDoc(repo.reopen('note-1').content), 'Hear ye\n\nSecond line')
})

test('a payload that is not a document is refused rather than stored', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('keep me') })

  assert.equal(repo.setContent('note-1', 'Hear ye'), false)
  assert.equal(repo.setContent('note-1', null), false)
  assert.equal(repo.setContent('note-1', { type: 'paragraph' }), false)
  await repo.flush()

  assert.equal(textFromDoc(repo.reopen('note-1').content), 'keep me')
})

test('two notes autosave independently', async () => {
  const repo = repositoryLike({ delayMs: 20 })
  await repo.create('note-1', { content: paragraph('') })
  await repo.create('note-2', { content: paragraph('') })

  repo.setContent('note-1', paragraph('the first note'))
  repo.setContent('note-2', paragraph('the second note'))
  await repo.flush()

  assert.equal(textFromDoc(repo.reopen('note-1').content), 'the first note')
  assert.equal(textFromDoc(repo.reopen('note-2').content), 'the second note')
})

test('deleting a note mid-burst does not write it back', async () => {
  const repo = repositoryLike({ delayMs: 20 })
  await repo.create('note-1', { content: paragraph('doomed') })

  repo.setContent('note-1', paragraph('still doomed'))
  await repo.remove('note-1')

  await wait(50)
  assert.equal(repo.disk.files.has('note-1'), false, 'the file stays deleted')
  assert.equal(repo.reopen('note-1'), null)
})

test('flushing on quit writes every pending note', async () => {
  const repo = repositoryLike({ delayMs: 10_000 })
  await repo.create('a', { content: paragraph('') })
  await repo.create('b', { content: paragraph('') })
  repo.setContent('a', paragraph('note a'))
  repo.setContent('b', paragraph('note b'))

  await repo.flush() // what `before-quit` does

  assert.equal(textFromDoc(repo.reopen('a').content), 'note a')
  assert.equal(textFromDoc(repo.reopen('b').content), 'note b')
  assert.deepEqual(repo.queue.pendingKeys(), [])
})

test('a document that reaches the note is always one the editor can open', async () => {
  const repo = repositoryLike({ delayMs: 20 })
  await repo.create('note-1', { content: paragraph('') })

  // An unfamiliar node type, as another tool might have written it.
  repo.setContent('note-1', {
    type: 'doc',
    content: [{ type: 'table', content: [{ type: 'text', text: 'words in a table' }] }]
  })
  await repo.flush()

  const content = repo.reopen('note-1').content
  assert.equal(textFromDoc(content), 'words in a table')
  for (const node of content.content) {
    assert.ok(['paragraph', 'bulletList', 'orderedList', 'hardBreak'].includes(node.type))
  }
})

/* --- the illuminated initial (Phase 5) ------------------------------------- */
/*
 * The settings live on the note's `style`, alongside the ink, so they travel through the
 * same autosave queue and the same atomic write. Nothing here writes a decoration into a
 * document - that is the whole point of rendering the initial with a ProseMirror
 * decoration - so every test below checks the text as well as the settings.
 */

test('a newly created note starts with the default illuminated initial', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  // Exactly what `noteManager.createNote` does for a brand-new note.
  await repo.create('note-1', {
    content: paragraph('Hear ye'),
    style: withInitials(undefined, DEFAULT_INITIALS)
  })
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.deepEqual(reopened.style.illuminatedInitials, DEFAULT_INITIALS)
  assert.deepEqual(initialsFromStyle(reopened.style), DEFAULT_INITIALS)
  assert.equal(textFromDoc(reopened.content), 'Hear ye')
})

test('the illuminated initial is saved without touching the text', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('Hear ye') })

  repo.setInitials('note-1', {
    mode: 'paragraph',
    treatment: 'blue-gold',
    size: 'large',
    face: 'im-fell-english'
  })
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.deepEqual(reopened.style.illuminatedInitials, {
    mode: 'paragraph',
    treatment: 'blue-gold',
    size: 'large',
    face: 'im-fell-english'
  })
  assert.equal(textFromDoc(reopened.content), 'Hear ye')
  assert.equal(reopened.content.content[0].content.length, 1, 'no decoration was written')
  assert.equal(reopened.content.content[0].content[0].marks, undefined)
})

test('the illuminated initial survives closing and reopening the note', async () => {
  // A debounce long enough that only closing the note can have written the file.
  const repo = repositoryLike({ delayMs: 10_000 })
  await repo.create('note-1', { content: paragraph('Hear ye') })

  repo.setInitials('note-1', { ...DEFAULT_INITIALS, mode: 'off' })
  await repo.persist('note-1') // closing the note

  assert.equal(repo.reopen('note-1').style.illuminatedInitials.mode, 'off')
  assert.equal(textFromDoc(repo.reopen('note-1').content), 'Hear ye')
})

test('each note keeps its own illuminated initial, across a restart', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('one') })
  await repo.create('note-2', { content: paragraph('two') })

  repo.setInitials('note-1', { ...DEFAULT_INITIALS, mode: 'off' })
  repo.setInitials('note-2', {
    ...DEFAULT_INITIALS,
    mode: 'paragraph',
    treatment: 'gold',
    size: 'small',
    face: 'cormorant-garamond'
  })
  await repo.flush()

  // `reopen` reads the file, which is what a restart does.
  const first = repo.reopen('note-1')
  const second = repo.reopen('note-2')
  assert.equal(first.style.illuminatedInitials.mode, 'off')
  assert.equal(first.style.illuminatedInitials.treatment, DEFAULT_INITIALS.treatment)
  assert.deepEqual(second.style.illuminatedInitials, {
    mode: 'paragraph',
    treatment: 'gold',
    size: 'small',
    face: 'cormorant-garamond'
  })
  assert.equal(textFromDoc(first.content), 'one')
  assert.equal(textFromDoc(second.content), 'two')
})

test('a note written before the illuminated initial existed still opens', async () => {
  // A Phase 4 note: a document, an ink colour and a font, and no illuminated-initial field.
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', {
    content: paragraph('Hear ye'),
    style: { inkColour: '#23456b', fontFamily: "'EB Garamond', Georgia, serif" }
  })
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.deepEqual(initialsFromStyle(reopened.style), DEFAULT_INITIALS, 'it reads as the defaults')
  assert.equal(reopened.style.inkColour, '#23456b', 'and nothing else was lost')

  // Setting the initials keeps every other field the note already had.
  repo.setInitials('note-1', { mode: 'off' })
  await repo.flush()

  const after = repo.reopen('note-1')
  assert.equal(after.style.illuminatedInitials.mode, 'off')
  assert.equal(after.style.inkColour, '#23456b')
  assert.equal(after.style.fontFamily, "'EB Garamond', Georgia, serif")
  assert.equal(textFromDoc(after.content), 'Hear ye')
})

test('the reserved true/false initial of an older note is still read', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', {
    content: paragraph('Hear ye'),
    style: { illuminatedInitials: false } // the Phase 3/4 reserved field
  })
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.equal(initialsFromStyle(reopened.style).mode, 'off', 'a note switched off stays off')
  assert.equal(textFromDoc(reopened.content), 'Hear ye')
})

test('a note with no style at all reads as the defaults, and gains one only when asked', async () => {
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('Hear ye') })
  await repo.flush()

  assert.equal(repo.reopen('note-1').style, undefined, 'the note itself still has no style')
  assert.deepEqual(initialsFromStyle(repo.reopen('note-1').style), DEFAULT_INITIALS)

  repo.setInitials('note-1', { size: 'large' })
  await repo.flush()

  const after = repo.reopen('note-1')
  assert.deepEqual(after.style.illuminatedInitials, { ...DEFAULT_INITIALS, size: 'large' })
  assert.deepEqual(Object.keys(after.style), ['illuminatedInitials'], 'nothing else was invented')
})

test('an unusable illuminated-initial payload falls back rather than breaking the note', async () => {
  const chosen = withInitials(undefined, {
    mode: 'paragraph',
    treatment: 'green-gold',
    size: 'small',
    face: 'im-fell-english'
  })
  const repo = repositoryLike({ delayMs: 30 })
  await repo.create('note-1', { content: paragraph('Hear ye'), style: chosen })
  await repo.flush()

  repo.setInitials('note-1', 'chartreuse')
  repo.setInitials('note-1', { mode: 'chartreuse', treatment: 12, size: null, face: {} })
  await repo.flush()

  const reopened = repo.reopen('note-1')
  assert.deepEqual(
    reopened.style.illuminatedInitials,
    chosen.illuminatedInitials,
    "every field fell back to the note's own setting"
  )
  assert.equal(textFromDoc(reopened.content), 'Hear ye')
})
