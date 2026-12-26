/**
 * Tests for the second-instance gate in `secondInstance.ts`.
 *
 * Run with `npm test`. The gate holds no Electron reference - it just decides whether to call
 * its `activate` callback now or to remember the request for later - so the queueing behaviour
 * is checked directly. No application is launched and no second process is spawned.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDeferredActivator } from './secondInstance.ts'

/** A spy that counts how many times it was called. */
function spy() {
  const calls = { count: 0 }
  const fn = () => {
    calls.count += 1
  }
  return { fn, calls }
}

test('a request before startup is queued, not handled', () => {
  const { fn, calls } = spy()
  const gate = createDeferredActivator(fn)

  gate.request()

  assert.equal(calls.count, 0)
  assert.equal(gate.isReady(), false)
  assert.equal(gate.isPending(), true)
})

test('markReady replays a queued request exactly once', () => {
  const { fn, calls } = spy()
  const gate = createDeferredActivator(fn)
  gate.request()

  gate.markReady()

  assert.equal(calls.count, 1)
  assert.equal(gate.isReady(), true)
  assert.equal(gate.isPending(), false)
})

test('several early requests coalesce into a single activation', () => {
  const { fn, calls } = spy()
  const gate = createDeferredActivator(fn)

  gate.request()
  gate.request()
  gate.request()
  gate.markReady()

  assert.equal(calls.count, 1)
})

test('a request after startup is handled immediately', () => {
  const { fn, calls } = spy()
  const gate = createDeferredActivator(fn)
  gate.markReady()

  gate.request()
  gate.request()

  assert.equal(calls.count, 2)
})

test('markReady with nothing queued does not activate', () => {
  const { fn, calls } = spy()
  const gate = createDeferredActivator(fn)

  gate.markReady()

  assert.equal(calls.count, 0)
  assert.equal(gate.isReady(), true)
  assert.equal(gate.isPending(), false)
})
