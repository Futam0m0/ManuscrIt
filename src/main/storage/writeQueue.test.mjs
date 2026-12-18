/**
 * Unit tests for the debounced, serialised write queue in `writeQueue.ts`.
 *
 * Run with `npm test`. `writeQueue.ts` deliberately imports nothing, so Node can load it
 * directly with its TypeScript type stripping.
 *
 * These cover the two guarantees the autosave depends on:
 *  - rapid changes collapse into a single write (no disk access per mouse movement), and
 *  - a slower older write can never land after a newer one.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWriteQueue } from './writeQueue.ts'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('rapid schedules collapse into a single write', async () => {
  let calls = 0
  const queue = createWriteQueue({
    delayMs: 20,
    write: () => {
      calls += 1
    }
  })

  for (let i = 0; i < 20; i += 1) {
    queue.schedule('note-1')
    await wait(1)
  }
  assert.equal(calls, 0, 'nothing is written while the changes keep coming')

  await queue.flushAll()
  assert.equal(calls, 1, 'the burst produces exactly one write')
})

test('the write sees the state as it is when it runs, not when it was scheduled', async () => {
  let current = { x: 0, y: 0 }
  const persisted = []

  const queue = createWriteQueue({
    delayMs: 20,
    write: () => {
      persisted.push({ ...current })
    }
  })

  for (let x = 1; x <= 25; x += 1) {
    current = { x, y: x * 10 }
    queue.schedule('note-1')
    await wait(1)
  }
  await queue.flushAll()

  assert.equal(persisted.length, 1)
  assert.deepEqual(persisted.at(-1), { x: 25, y: 250 }, 'the newest position is what lands')
})

test('a slower write in flight cannot overwrite a newer position', async () => {
  let current = { x: 0 }
  const persisted = []

  const queue = createWriteQueue({
    delayMs: 1,
    write: async () => {
      const snapshot = { ...current } // read at write time
      await wait(25) // a slow disk
      persisted.push(snapshot)
    }
  })

  current = { x: 1 }
  queue.schedule('note-1')
  await wait(10) // the first write is now in flight, holding { x: 1 }

  current = { x: 2 }
  queue.schedule('note-1')
  await queue.flushAll()

  assert.deepEqual(persisted[0], { x: 1 })
  assert.deepEqual(persisted.at(-1), { x: 2 }, 'the last write carries the newest position')
})

test('writes for one key never overlap', async () => {
  let active = 0
  let maxActive = 0

  const queue = createWriteQueue({
    delayMs: 0,
    write: async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await wait(10)
      active -= 1
    }
  })

  for (let i = 0; i < 12; i += 1) queue.schedule('note-1')
  await queue.flushAll()

  assert.equal(maxActive, 1, 'at most one write per key runs at a time')
})

test('different keys are written independently', async () => {
  const written = new Set()
  const queue = createWriteQueue({
    delayMs: 5,
    write: (key) => {
      written.add(key)
    }
  })

  queue.schedule('note-1')
  queue.schedule('note-2')
  await queue.flushAll()

  assert.deepEqual([...written].sort(), ['note-1', 'note-2'])
})

test('writeNow ignores the debounce delay', async () => {
  let calls = 0
  const queue = createWriteQueue({
    delayMs: 10_000,
    write: () => {
      calls += 1
    }
  })

  queue.schedule('note-1')
  await queue.writeNow('note-1')
  assert.equal(calls, 1)

  // The pending timer was replaced by the immediate write, so nothing more happens.
  await wait(20)
  assert.equal(calls, 1)
})

test('cancel drops a pending write without writing', async () => {
  let calls = 0
  const queue = createWriteQueue({
    delayMs: 10,
    write: () => {
      calls += 1
    }
  })

  queue.schedule('note-1')
  assert.equal(queue.isPending('note-1'), true)
  queue.cancel('note-1')
  assert.equal(queue.isPending('note-1'), false)

  await wait(30)
  assert.equal(calls, 0)
})

test('flushAll writes every pending key and waits for writes in flight', async () => {
  const written = []
  const queue = createWriteQueue({
    delayMs: 10,
    write: async (key) => {
      await wait(10)
      written.push(key)
    }
  })

  queue.schedule('a')
  queue.schedule('b')
  await queue.flushAll()
  assert.deepEqual(written.sort(), ['a', 'b'])
  assert.equal(queue.pendingKeys().length, 0, 'nothing is left pending after a flush')
})

test('a failing write is reported and never rejects a flush', async () => {
  const failures = []
  const queue = createWriteQueue({
    delayMs: 0,
    write: (key) => {
      throw new Error(`disk on fire (${key})`)
    },
    onError: (key, error) => failures.push([key, error.message])
  })

  queue.schedule('note-1')
  await queue.flushAll() // must not reject

  assert.equal(failures.length, 1)
  assert.equal(failures[0][0], 'note-1')
  assert.match(failures[0][1], /disk on fire/)
})

test('an error in one key does not stop another key from being written', async () => {
  const written = []
  const queue = createWriteQueue({
    delayMs: 0,
    write: (key) => {
      if (key === 'bad') throw new Error('nope')
      written.push(key)
    },
    onError: () => undefined
  })

  queue.schedule('bad')
  queue.schedule('good')
  await queue.flushAll()

  assert.deepEqual(written, ['good'])
})

test('an empty flush resolves immediately', async () => {
  const queue = createWriteQueue({ delayMs: 5, write: () => undefined })
  await queue.flushAll()
  assert.deepEqual(queue.pendingKeys(), [])
})
