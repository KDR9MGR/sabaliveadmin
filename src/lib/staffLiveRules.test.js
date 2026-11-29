import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLiveForm, featuredFirst, featuredList, reorderFeatured, rankLabel, sinceLabel, liveErrorText, mediaErrorText, MAX_TITLE } from './staffLiveRules.js'

const L = (id, featuredRank, viewers = 0, startedAt = '2026-11-29T10:00:00Z') => ({ id, featuredRank, viewers, startedAt })

test('the form needs a host and a title of 1 to 80 characters', () => {
  assert.equal(checkLiveForm({ hostId: '', title: 'x' }), 'Choose the host account that goes live.')
  assert.equal(checkLiveForm({ hostId: 'h', title: '   ' }), 'Give the live a title.')
  assert.equal(checkLiveForm({ hostId: 'h', title: undefined }), 'Give the live a title.')
  assert.equal(checkLiveForm({ hostId: 'h', title: 'a'.repeat(MAX_TITLE + 1) }), `The title can be ${MAX_TITLE} characters at most.`)
  assert.equal(checkLiveForm({ hostId: 'h', title: ' Welcome ' }), null)
  assert.equal(checkLiveForm({ hostId: 'h', title: 'a'.repeat(MAX_TITLE) }), null)
})

test('the list order: featured by rank first, then by viewers, then the newest', () => {
  const rows = [L('a', null, 50), L('b', 2, 1), L('c', null, 500), L('d', 1, 0), L('e', null, 50, '2026-11-29T11:00:00Z')]
  assert.deepEqual(featuredFirst(rows).map((r) => r.id), ['d', 'b', 'c', 'e', 'a'])
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'c', 'd', 'e'], 'the input is not changed')
  assert.deepEqual(featuredList(rows).map((r) => r.id), ['d', 'b'])
})

test('two lives with the same rank keep the app\'s tie-break (more viewers first)', () => {
  assert.deepEqual(featuredFirst([L('a', 1, 3), L('b', 1, 9)]).map((r) => r.id), ['b', 'a'])
})

test('reorderFeatured renumbers 1, 2, 3 and only reports the lives that change', () => {
  const rows = [L('a', 1), L('b', 2), L('c', 3), L('x', null), L('y', null)]
  assert.deepEqual(reorderFeatured(rows, 'x', 'top'), [{ id: 'x', rank: 1 }, { id: 'a', rank: 2 }, { id: 'b', rank: 3 }, { id: 'c', rank: 4 }])
  assert.deepEqual(reorderFeatured(rows, 'x', 'end'), [{ id: 'x', rank: 4 }])
  assert.deepEqual(reorderFeatured(rows, 'c', 'up'), [{ id: 'c', rank: 2 }, { id: 'b', rank: 3 }])
  assert.deepEqual(reorderFeatured(rows, 'a', 'down'), [{ id: 'b', rank: 1 }, { id: 'a', rank: 2 }])
  assert.deepEqual(reorderFeatured(rows, 'a', 'up'), [], 'already first: nothing to change')
  assert.deepEqual(reorderFeatured(rows, 'c', 'down'), [], 'already last: nothing to change')
  assert.deepEqual(reorderFeatured(rows, 'b', 'remove'), [{ id: 'c', rank: 2 }, { id: 'b', rank: null }])
  assert.deepEqual(reorderFeatured(rows, 'y', 'remove'), [], 'not featured: nothing to take off')
  assert.deepEqual(reorderFeatured(rows, 'x', 'sideways'), [])
  assert.deepEqual(reorderFeatured(rows, 'x', 'up'), [], 'a live that is not featured cannot move up')
})

test('a gap or a tie in the stored ranks is cleaned up by the next change', () => {
  const rows = [L('a', 5), L('b', 5, 10), L('c', 9)]
  // order now: b (tie, more viewers), a, c -> promoting c to the top renumbers all of them
  assert.deepEqual(reorderFeatured(rows, 'c', 'top'), [{ id: 'c', rank: 1 }, { id: 'b', rank: 2 }, { id: 'a', rank: 3 }])
})

test('labels', () => {
  assert.equal(rankLabel(1), 'Featured · #1')
  assert.equal(rankLabel(null), '')
  assert.equal(rankLabel(undefined), '')
  const now = Date.parse('2026-11-29T12:00:00Z')
  assert.equal(sinceLabel('2026-11-29T11:59:30Z', now), '30 s')
  assert.equal(sinceLabel('2026-11-29T11:53:00Z', now), '7 min')
  assert.equal(sinceLabel('2026-11-29T10:55:00Z', now), '1 h 05 min')
  assert.equal(sinceLabel('nonsense', now), '—')
  assert.equal(sinceLabel('2026-11-29T12:00:10Z', now), '0 s', 'a clock a little ahead never goes negative')
})

test('errors become sentences, the missing-update cases say what is missing', () => {
  assert.match(liveErrorText({ message: 'Could not find the function public.admin_start_live(p_host, p_title) in the schema cache' }), /20261129100000/)
  assert.match(liveErrorText({ message: 'relation "public.staff_live_sessions" does not exist' }), /20261129100000/)
  assert.match(liveErrorText({ message: 'staff-live-token: Requested function was not found' }), /not deployed/)
  assert.equal(liveErrorText({ message: 'This account is already live' }), 'This account is already live')
  assert.equal(liveErrorText(null), 'Something went wrong.')
  assert.match(mediaErrorText({ name: 'NotAllowedError' }), /Allow them/)
  assert.match(mediaErrorText({ name: 'NotFoundError' }), /No camera/)
  assert.match(mediaErrorText({ name: 'NotReadableError' }), /another program/)
  assert.equal(mediaErrorText({ message: 'odd' }), 'odd')
})
