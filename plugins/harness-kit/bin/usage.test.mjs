import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { record, usageOf } from './usage.mjs'

const usage = (timestamp, model, credits) =>
  JSON.stringify({ type: 'session.usage_record', timestamp, data: { usage: { model, inputTokens: 2000, cacheReadTokens: 1000, outputTokens: 500, copilotUsage: { totalNanoAiu: credits * 1e9 } } } })

describe('usage', () => {
  it('should count each model call against the slice that had started when it was made', () => {
    const starts = [['001-a', '2026-12-05T10:00:00Z'], ['002-b', '2026-12-05T11:00:00Z']]
    const lines = [usage('2026-12-05T09:00:00Z', 'm', 1), usage('2026-12-05T10:30:00Z', 'm', 2), usage('2026-12-05T11:30:00Z', 'm', 3), '{"type":"other"}']


    const actual = usageOf(lines, starts)


    assert.deepEqual(Object.fromEntries(Object.entries(actual).map(([key, row]) => [key, row.credits])), { 'before slices|m': 1, '001-a|m': 2, '002-b|m': 3 })
  })

  it('should keep what earlier sessions used in the repository, so a rebuilt Codespace loses no record', () => {
    const root = mkdtempSync(join(tmpdir(), 'usage-'))
    const home = mkdtempSync(join(tmpdir(), 'usage-home-'))
    mkdirSync(join(root, 'specs', '001-a'), { recursive: true })
    writeFileSync(join(root, 'specs', '001-a', '.slice-state.json'), JSON.stringify({ startedAt: '2026-12-05T10:00:00Z' }))
    mkdirSync(join(home, '.copilot', 'session-state', 'first'), { recursive: true })
    writeFileSync(join(home, '.copilot', 'session-state', 'first', 'events.jsonl'), usage('2026-12-05T10:30:00Z', 'm', 2))
    record(root, home)
    const rebuilt = mkdtempSync(join(tmpdir(), 'usage-home-'))
    mkdirSync(join(rebuilt, '.copilot', 'session-state', 'second'), { recursive: true })
    writeFileSync(join(rebuilt, '.copilot', 'session-state', 'second', 'events.jsonl'), usage('2026-12-05T10:40:00Z', 'm', 3))


    const actual = record(root, rebuilt)


    assert.deepEqual([actual.first['001-a|m'].credits, actual.second['001-a|m'].credits], [2, 3])
  })
})
