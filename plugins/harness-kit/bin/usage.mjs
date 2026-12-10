#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runsAsCli } from './config.mjs'

export const STORE = join('.scratch', 'usage.json')

const startsOf = (root) => {
  const specs = join(root, 'specs')
  if (!existsSync(specs)) return []
  return readdirSync(specs)
    .filter((name) => existsSync(join(specs, name, '.slice-state.json')))
    .map((name) => [name, JSON.parse(readFileSync(join(specs, name, '.slice-state.json'), 'utf8')).startedAt])
    .filter(([, at]) => at)
    .sort((a, b) => a[1].localeCompare(b[1]))
}

export const usageOf = (lines, starts) => {
  const rows = {}
  for (const line of lines) {
    if (!line.includes('"session.usage_record"')) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    const usage = event.data?.usage ?? {}
    const slice = starts.filter(([, at]) => at <= event.timestamp).at(-1)?.[0] ?? 'before slices'
    const row = (rows[`${slice}|${usage.model ?? 'unknown'}`] ??= { calls: 0, input: 0, cached: 0, output: 0, credits: 0 })
    row.calls += 1
    row.input += usage.inputTokens ?? 0
    row.cached += usage.cacheReadTokens ?? 0
    row.output += usage.outputTokens ?? 0
    row.credits += (usage.copilotUsage?.totalNanoAiu ?? 0) / 1e9
  }
  return rows
}

export const record = (root, home = homedir()) => {
  const sessions = join(home, '.copilot', 'session-state')
  const store = join(root, STORE)
  const stored = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : {}
  const starts = startsOf(root)
  for (const id of existsSync(sessions) ? readdirSync(sessions).filter((name) => !name.startsWith('.')) : []) {
    const events = join(sessions, id, 'events.jsonl')
    if (existsSync(events)) stored[id] = usageOf(readFileSync(events, 'utf8').split('\n'), starts)
  }
  mkdirSync(join(root, '.scratch'), { recursive: true })
  writeFileSync(store, `${JSON.stringify(stored)}\n`)
  return stored
}

if (runsAsCli(import.meta.url)) record(process.cwd())
