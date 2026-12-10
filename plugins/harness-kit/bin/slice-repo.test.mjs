import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { headerList } from './slice-repo.mjs'

describe('headerList: a header line of spec.md as a list', () => {
  it('splits on commas and drops backticks', () => {
    const actual = headerList('Touches: `docs/A.md`, src/b/**\n', 'Touches')


    assert.deepEqual(actual, ['docs/A.md', 'src/b/**'])
  })

  it('keeps a brace glob whole, so its alternatives are not read as separate paths', () => {
    const actual = headerList('Touches: src/{api,web}/**, docs/A.md\n', 'Touches')


    assert.deepEqual(actual, ['src/{api,web}/**', 'docs/A.md'])
  })

  it('reads none and a missing header as an empty list', () => {
    assert.deepEqual(headerList('Human gates: none\n', 'Human gates'), [])
    assert.deepEqual(headerList('Prerequisites: none\n', 'Touches'), [])
  })
})
