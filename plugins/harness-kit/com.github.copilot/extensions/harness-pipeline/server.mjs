import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { engineOf, readPipeline, repositoryRoot } from './pipeline.mjs'
import { codespaceIn, ghCommand, listArgs, loginEnvironment, repoOf, sshArgs } from '../../../bin/gh.mjs'

const prCache = new Map()

export const rootOf = (ctx, cwd = process.cwd()) => {
  const candidates = [ctx?.input?.repo, ctx?.workingDirectory, ctx?.cwd, ctx?.session?.workingDirectory, cwd]
  const given = candidates.filter((candidate) => typeof candidate === 'string' && candidate.trim() && existsSync(candidate.trim()))
  for (const candidate of given) {
    const root = repositoryRoot(candidate.trim())
    if (root) return root
  }
  if (given.length) return resolve(given[0].trim())
  return null
}

const refreshPrs = (root, run) => {
  const cached = prCache.get(root)
  if (cached?.loading || (cached && Date.now() - cached.at < 30_000)) return
  prCache.set(root, { ...(cached ?? { list: [] }), loading: true })
  run(
    ['pr', 'list', '--state', 'all', '--limit', '20', '--json', 'number,title,state,headRefName,url,statusCheckRollup'],
    { cwd: root, timeout: 20_000 },
    (error, stdout) => {
      let list = cached?.list ?? []
      if (!error) {
        try {
          list = JSON.parse(stdout).map((pr) => ({
            number: pr.number,
            title: pr.title,
            state: pr.state,
            branch: pr.headRefName,
            url: pr.url,
            checks: checksOf(pr.statusCheckRollup ?? []),
          }))
        } catch {}
      }
      prCache.set(root, { list, at: Date.now(), loading: false })
    },
  )
}

export const checksOf = (rollup) => {
  const states = rollup.map((check) => check.conclusion || check.state || check.status || '')
  if (states.length === 0) return 'none'
  if (states.some((state) => /FAIL|ERROR|CANCEL/i.test(state))) return 'failing'
  if (states.some((state) => /PENDING|QUEUED|IN_PROGRESS|EXPECTED/i.test(state))) return 'running'
  return 'passing'
}

const remoteCache = new Map()
const LOOKUP_EVERY_MS = 30_000

export const remoteRunner = (run = execFile, gh = ghCommand, environment = loginEnvironment) => {
  let resolved
  return (args, options, done) => {
    resolved ??= { command: gh(), env: environment() }
    if (!resolved.command) return done(new Error('no gh'), '')
    run(resolved.command, args, { ...options, env: resolved.env }, done)
  }
}

const refreshRemote = (root, repo, gh) => {
  const cached = remoteCache.get(root)
  if (cached?.loading || (cached && Date.now() - cached.at < 5_000)) return
  remoteCache.set(root, { ...(cached ?? {}), loading: true })
  const lookup = (found) => {
    if (!found || found.state !== 'Available') {
      return remoteCache.set(root, { ...(cached ?? {}), codespace: found, lookedUpAt: found === undefined ? cached?.lookedUpAt : Date.now(), reachable: false, asleep: Boolean(found), at: Date.now(), loading: false })
    }
    readRemote(root, found, gh, cached)
  }
  if (cached?.codespace?.state === 'Available' && Date.now() - (cached.lookedUpAt ?? 0) < LOOKUP_EVERY_MS) return readRemote(root, cached.codespace, gh, cached, cached.lookedUpAt)
  gh(listArgs(repo), { timeout: 20_000 }, (error, stdout) => {
    if (error) return lookup(cached?.codespace ?? null)
    let found = null
    try {
      found = codespaceIn(JSON.parse(stdout))
    } catch {}
    lookup(found)
  })
}

const readRemote = (root, codespace, gh, cached, lookedUpAt = Date.now()) => {
  gh(sshArgs(codespace.name, ['state']), { timeout: 30_000, maxBuffer: 4_000_000 }, (error, stdout) => {
    let state = cached?.state ?? null
    let reachable = !error
    try {
      if (!error) state = JSON.parse(stdout)
    } catch {
      reachable = false
    }
    const at = Date.now()
    const changed = reachable && JSON.stringify(state) !== JSON.stringify(cached?.state ?? null)
    remoteCache.set(root, { codespace, lookedUpAt, state, reachable, asleep: false, at, receivedAt: reachable ? at : cached?.receivedAt, updatedAt: changed ? at : cached?.updatedAt, loading: false })
  })
}

export const STALE_AFTER_MS = 30_000

export const codespaceOf = (seen, now = Date.now()) => ({
  name: seen?.codespace?.name ?? null,
  reachable: seen?.reachable ?? false,
  asleep: seen?.asleep ?? false,
  run: seen?.state?.run ?? { state: 'none', lines: [] },
  receivedAt: seen?.receivedAt ? new Date(seen.receivedAt).toISOString() : null,
  updatedAt: seen?.updatedAt ? new Date(seen.updatedAt).toISOString() : null,
  stale: Boolean(seen?.state) && (!seen.reachable || !seen.receivedAt || now - seen.receivedAt > STALE_AFTER_MS),
})

const defaultRunner = remoteRunner()

export const stateOf = async (root, gh = defaultRunner) => {
  refreshPrs(root, gh)
  const prs = () => prCache.get(root)?.list ?? []
  const repo = repoOf(root)
  if (repo) {
    refreshRemote(root, repo, gh)
    const seen = remoteCache.get(root)
    if (seen?.codespace) {
      const codespace = codespaceOf(seen)
      if (seen.state) return { ...seen.state, prs: prs(), codespace }
      return { ...readPipeline(root, { engine: await engineOf(root), prs }), codespace }
    }
  }
  return readPipeline(root, { engine: await engineOf(root), prs })
}

const send = (res, status, type, body) => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(body)
}

export const startServer = async (root, state = stateOf) => {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    try {
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', PAGE)
      if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(await state(root)))
      send(res, 404, 'application/json', '{"error":"not found"}')
    } catch (error) {
      send(res, 500, 'application/json', JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
    }
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { server, root, url: `http://127.0.0.1:${server.address().port}/` }
}

export const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harness pipeline</title>
<style>
:root { --bg:#ffffff; --fg:#1f2328; --muted:#656d76; --line:#d0d7de; --card:#ffffff; --lane:#f6f8fa; --accent:#0969da; --accent-soft:#ddf4ff; --ok:#1a7f37; --ok-soft:#dafbe1; --warn:#9a6700; --bad:#cf222e; --bad-soft:#ffebe9; --todo:#eaeef2; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --fg:#e6edf3; --muted:#8d96a0; --line:#30363d; --card:#161b22; --lane:#0f141a; --accent:#4493f8; --accent-soft:#0d2a4d; --ok:#3fb950; --ok-soft:#12261a; --warn:#d29922; --bad:#f85149; --bad-soft:#3a1618; --todo:#21262d; } }
* { box-sizing:border-box; }
body { margin:0; padding:16px; background:var(--bg); color:var(--fg); font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
header { display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; }
h1 { font-size:17px; margin:0; }
h2 { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:18px 0 8px; }
.muted { color:var(--muted); font-size:12px; }
.stale { color:var(--warn); border:1px solid var(--warn); border-radius:6px; padding:6px 10px; font-size:13px; margin:0 0 12px; }
.flow { display:flex; margin:14px 0 6px; }
.phase { flex:1; position:relative; padding:8px 6px 8px 18px; background:var(--todo); color:var(--muted); font-weight:600; font-size:12px; text-align:center; clip-path:polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%); margin-right:-6px; transition:background .4s, color .4s; }
.phase:first-child { clip-path:polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%); padding-left:8px; }
.phase.past { background:var(--ok-soft); color:var(--ok); }
.phase.now { background:var(--accent); color:#fff; }
.phase.skip { background:transparent; box-shadow:inset 0 0 0 1px var(--line); color:var(--muted); font-weight:400; text-decoration:line-through; opacity:.7; }
.phase.now::after { content:''; position:absolute; inset:0; background:linear-gradient(90deg, transparent, rgba(255,255,255,.25), transparent); animation:sheen 2.2s infinite; }
@keyframes sheen { from { transform:translateX(-100%) } to { transform:translateX(100%) } }
.stage-panel { border:1px dashed var(--line); border-radius:10px; padding:22px; text-align:center; margin-top:14px; }
.stage-panel b { font-size:15px; display:block; margin-bottom:6px; }
.spinner { width:18px; height:18px; border:2px solid var(--todo); border-top-color:var(--accent); border-radius:50%; display:inline-block; animation:spin 1s linear infinite; margin-bottom:8px; }
@keyframes spin { to { transform:rotate(360deg) } }
.board { display:grid; grid-template-columns:repeat(var(--lanes,9), minmax(0,1fr)); gap:6px; padding-bottom:6px; align-items:start; }
@media (max-width:860px) { .board { grid-template-columns:repeat(5, minmax(0,1fr)); } .lane { min-height:90px; } }
@media (max-width:480px) { .board { grid-template-columns:repeat(3, minmax(0,1fr)); } }
.lane { background:var(--lane); border:1px solid var(--line); border-radius:8px; padding:5px; min-height:140px; }
.more { font-size:11px; color:var(--muted); text-align:center; padding:2px; }
.lane > .head { display:flex; justify-content:space-between; font-size:11px; font-weight:600; color:var(--muted); padding:2px 4px 6px; }
.layers { display:grid; grid-template-columns:repeat(var(--lanes,9), minmax(0,1fr)); gap:6px; margin-bottom:4px; }
@media (max-width:860px) { .layers { display:none; } }
.layers > span { border-radius:6px; padding:3px 6px; font-size:11px; font-weight:600; text-align:center; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.layer-slice { --tint:#eeedfe; --edge:#afa9ec; --ink:#3c3489; } .layer-cycle { --tint:#e1f5ee; --edge:#5dcaa5; --ink:#085041; }
@media (prefers-color-scheme: dark) { .layer-slice { --tint:#26215c; --edge:#534ab7; --ink:#cecbf6; } .layer-cycle { --tint:#04342c; --edge:#0f6e56; --ink:#9fe1cb; } }
.layers > .layer-request { background:var(--lane); border:1px solid var(--line); color:var(--muted); }
.layers > .layer-slice, .layers > .layer-cycle, .lane.layer-slice, .lane.layer-cycle { background:var(--tint); border:1px solid var(--edge); color:var(--ink); }
.lane.layer-slice > .head, .lane.layer-cycle > .head { color:var(--ink); }
.lane.hot > .head { color:var(--accent); }
.lane.done-lane > .head { color:var(--ok); }
.stage-panel .hint { display:block; margin:14px 0 8px; }
.stage-panel code.prompt { font:12px ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--card); border:1px solid var(--line); border-radius:6px; padding:6px 10px; user-select:all; }
.card { background:var(--card); color:var(--fg); border:1px solid var(--line); border-radius:7px; padding:6px 7px; margin-bottom:5px; font-size:11.5px; will-change:transform; overflow-wrap:anywhere; }
.card.active { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-soft); }
.card.blocked { border-color:var(--bad); background:var(--bad-soft); }
.card.done { opacity:.8; }
.card .t { font-weight:600; line-height:1.3; }
.card code { font:10px ui-monospace,SFMono-Regular,Menlo,monospace; color:var(--muted); }
.card .sub { color:var(--muted); font-size:11px; margin-top:4px; }
.card .foot { color:var(--muted); font-size:10px; margin-top:5px; padding-top:4px; border-top:1px dashed var(--line); }
.dots { display:flex; gap:2px; flex-wrap:wrap; margin-top:5px; }
.dot { width:8px; height:8px; border-radius:2px; background:var(--todo); }
.dot.done { background:var(--ok); } .dot.now { background:var(--accent); animation:pulse 1.4s infinite; }
@keyframes pulse { 50% { opacity:.35 } }
.badge { font-size:10px; padding:1px 6px; border-radius:9px; border:1px solid var(--line); white-space:nowrap; }
.badge.ok { color:var(--ok); border-color:var(--ok); } .badge.bad { color:var(--bad); border-color:var(--bad); } .badge.run { color:var(--accent); border-color:var(--accent); }
ul { list-style:none; margin:0; padding:0; }
li { padding:4px 0; border-bottom:1px solid var(--line); font-size:12px; display:flex; gap:8px; align-items:baseline; }
li:last-child { border-bottom:0; }
li code { font:11px ui-monospace,SFMono-Regular,Menlo,monospace; color:var(--muted); }
a { color:var(--accent); text-decoration:none; }
.cols { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
@media (max-width:700px) { .cols { grid-template-columns:1fr; } }
</style>
</head>
<body>
<header><h1 id="title">Harness pipeline</h1><span class="muted" id="meta"></span></header>
<p class="stale" id="stale" hidden></p>
<div class="flow" id="flow"></div>
<div id="main"></div>
<div class="cols"><div><h2 id="prsTitle"></h2><ul id="prs"></ul></div><div><h2 id="commitsTitle"></h2><ul id="commits"></ul></div></div>
<details class="muted" id="runlog" hidden><summary id="runlast"></summary><pre id="runlines"></pre></details>
<script>
const T = {
  en: { title:'Development flow', slices:'slices done', board:'Slices', queue:'Queue', done:'Done', blocked:'needs a person', test:'Test', review:'review fixes', took:'took', running:'running', reworks:'sent back', humans:'asked a person', stageFor:'this stage', times:'×', prs:'Pull requests', commits:'Recent commits', ago:'ago',
    phases:{ interview:'Interview', study:'Study the reference', setup:'Set up the harness', build:'Build slices', review:'Pull request review', merged:'Merged' },
    phaseText:{ interview:'Asking which reference to learn from and what to build.', study:'Reading the chosen reference: its practices, stack pack and capabilities.', setup:'Installing the harness: rules, checks, tools and the first plan. Slices appear here next.', build:'The harness is in place. Slices appear here once the next feature has its spec.', review:'Every slice is done. The pull request waits for a human review.', merged:'Merged. Ask for the next feature to start a new loop.' },
    startHint:'Not started yet? Name the skill so no other skill takes over. Type in the chat:', startPrompt:'Use skill harness-start to start a new project.',
    skipped:'not applicable: the harness was adopted into existing code', adoptText:'This repository already has code. The harness has not been adopted yet.', adoptPrompt:'Use skill harness-start to adopt the harness.', requestHint:'Ask for a feature in plain words in the chat, for example:', requestPrompt:'Let people do <what> so that <why>.',
    layers:{ request:'Request', slice:'Slice', cycle:'↻ Each task' },
    lanes:{ queue:'Queue', align:'Align', 'one-test':'Failing test', implement:'Implement', review:'Review', tidy:'Tidy', 'slice-tidy':'Slice tidy & mutation', acceptance:'Acceptance', drift:'Docs & drift', done:'Done' },
    checks:{ passing:'checks pass', failing:'checks fail', running:'checks running', none:'no checks' }, state:{ OPEN:'open', MERGED:'merged', CLOSED:'closed' },
    cs:{ run:'run', asleep:'stopped (not woken)', unreachable:'unreachable', updated:'updated', never:'nothing received yet', stale:'not current: the Codespace has not answered since then, so this board may be behind' },
    plain:{ blocked:'waiting for your answer to the question in the chat', check:'automatic check', lanes:{ queue:'Waiting', align:'Checking the plan', 'one-test':'Writing a check', implement:'Building', review:'Reviewing', tidy:'Tidying', 'slice-tidy':'Removing duplicates', acceptance:'Final check', drift:'Updating documents', done:'Done' } } },
  ko: { title:'개발 흐름', slices:'슬라이스 완료', board:'슬라이스', queue:'대기열', done:'완료', blocked:'사람 확인 필요', test:'테스트', review:'번 검토 수정', took:'소요', running:'경과', reworks:'되돌림', humans:'사람 확인', stageFor:'현재 단계', times:'회', prs:'풀 리퀘스트', commits:'최근 커밋', ago:'전',
    phases:{ interview:'인터뷰', study:'레퍼런스 학습', setup:'하네스 설치', build:'슬라이스 개발', review:'PR 검토', merged:'병합' },
    phaseText:{ interview:'어느 레퍼런스에서 배울지, 무엇을 만들지 묻는 중입니다.', study:'고른 레퍼런스의 관행, 스택 팩, 기능 블록을 읽는 중입니다.', setup:'규칙, 검사, 도구와 첫 계획을 설치하는 중입니다. 곧 슬라이스가 여기에 나타납니다.', build:'하네스 설치가 끝났습니다. 다음 기능의 명세가 만들어지면 슬라이스가 여기에 나타납니다.', review:'모든 슬라이스가 끝났습니다. 사람의 PR 검토를 기다립니다.', merged:'병합됐습니다. 다음 기능을 요청하면 새 흐름이 시작됩니다.' },
    startHint:'아직 시작 전이라면, 다른 스킬이 끼어들지 않게 스킬 이름을 적어 채팅에 입력하세요:', startPrompt:'harness-start 스킬로 새 프로젝트를 시작해 주세요.',
    skipped:'해당 없음: 기존 코드에 하네스를 적용했습니다', adoptText:'이 레포에는 이미 코드가 있고, 아직 하네스를 적용하지 않았습니다.', adoptPrompt:'harness-start 스킬로 하네스를 적용해 주세요.', requestHint:'만들 기능을 채팅에 평소 말로 요청하세요. 예:', requestPrompt:'<누가> <무엇을> 할 수 있게 해 주세요.',
    layers:{ request:'요청', slice:'슬라이스', cycle:'↻ 태스크마다 반복' },
    lanes:{ queue:'대기열', align:'정렬', 'one-test':'실패 테스트', implement:'구현', review:'검토', tidy:'정리', 'slice-tidy':'전체 정리·뮤테이션', acceptance:'인수', drift:'문서·드리프트', done:'완료' },
    checks:{ passing:'검사 통과', failing:'검사 실패', running:'검사 중', none:'검사 없음' }, state:{ OPEN:'열림', MERGED:'병합됨', CLOSED:'닫힘' },
    cs:{ run:'실행', asleep:'멈춤 (깨우지 않음)', unreachable:'연결 안 됨', updated:'업데이트 시각', never:'아직 받은 상태 없음', stale:'최신 아님: 그 뒤로 Codespace가 응답하지 않아 이 화면이 늦을 수 있습니다' },
    plain:{ blocked:'채팅의 질문에 답을 기다리는 중', check:'자동 확인', lanes:{ queue:'대기', align:'계획 확인', 'one-test':'확인 항목 만들기', implement:'만드는 중', review:'검토', tidy:'다듬기', 'slice-tidy':'중복 걷어 내기', acceptance:'최종 확인', drift:'문서 정리', done:'완료' } } },
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]))
const span = (from, to) => { const m = Math.max(0, Math.round(((to ? new Date(to) : Date.now()) - new Date(from)) / 60000)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm' }
const brief = (text) => { const first = String(text).split(/(?<=[.!?。])\\s|\\n/)[0]; const question = String(text).match(/\\bQ-\\d+\\b/); const cut = first.length > 60 ? first.slice(0, 57) + '…' : first; return question && !cut.includes(question[0]) ? question[0] + ' · ' + cut : cut }
const since = (iso, t) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? '' : m < 60 ? m + 'm ' + t.ago : Math.round(m / 60) + 'h ' + t.ago }
function cardHtml(s, data, t) {
  const dots = Array.from({ length: s.cycles }, (_, i) => '<span class="dot ' + (i < s.cyclesDone ? 'done' : i === s.cyclesDone && s.inCycle ? 'now' : '') + '"></span>').join('')
  const sub = []
  const plain = data.plain && t.plain
  if (s.blocked) sub.push('<b>' + esc(t.blocked) + '</b>' + (plain ? ': ' + esc(plain.blocked) : ': <span title="' + esc(s.blocked) + '">' + esc(brief(s.blocked)) + '</span>'))
  else if (s.cycle && s.inCycle) sub.push(plain ? esc(plain.check) + ' ' + (s.cyclesDone + 1) + '/' + s.cycles : esc(s.cycle.id) + ' · <span title="' + esc(s.cycle.test || '') + '">' + esc(brief(s.cycle.test || '')) + '</span>')
  if (s.reviewRounds && !s.done && !plain) sub.push(s.reviewRounds + ' ' + t.review)
  if (!s.done && s.updatedAt && s.id === data.active) sub.push(t.stageFor + ' ' + span(s.updatedAt))
  const foot = s.startedAt ? [(s.done ? t.took : t.running) + ' ' + span(s.startedAt, s.finishedAt), s.reworks ? t.reworks + ' ' + s.reworks + t.times : '', s.humans ? t.humans + ' ' + s.humans + t.times : ''].filter(Boolean).join(' · ') : ''
  const cls = ['card', s.id === data.active ? 'active' : '', s.blocked ? 'blocked' : '', s.done ? 'done' : ''].join(' ')
  return '<div class="' + cls + '" data-id="' + esc(s.id) + '"><div class="t">' + esc(s.title) + '</div><code>' + esc(s.id) + '</code>' +
    (dots ? '<div class="dots">' + dots + '</div>' : '') + sub.map((x) => '<div class="sub">' + x + '</div>').join('') + (foot ? '<div class="foot">' + esc(foot) + '</div>' : '') + '</div>'
}
function flip(update) {
  const before = new Map([...document.querySelectorAll('.card[data-id]')].map((el) => [el.dataset.id, el.getBoundingClientRect()]))
  update()
  for (const el of document.querySelectorAll('.card[data-id]')) {
    const prev = before.get(el.dataset.id), now = el.getBoundingClientRect()
    if (!prev) { el.animate([{ opacity:0, transform:'scale(.9)' }, { opacity:1, transform:'none' }], { duration:400, easing:'ease-out' }); continue }
    const dx = prev.left - now.left, dy = prev.top - now.top
    if (dx || dy) el.animate([{ transform:'translate(' + dx + 'px,' + dy + 'px)' }, { transform:'none' }], { duration:700, easing:'cubic-bezier(.2,.8,.2,1)' })
  }
}
function render(data) {
  const lang = data.language in T ? data.language : (navigator.language || '').toLowerCase().startsWith('ko') ? 'ko' : 'en'
  const t = data.plain ? { ...T[lang], lanes: T[lang].plain.lanes } : T[lang]
  document.documentElement.lang = lang
  document.getElementById('title').textContent = t.title + (data.product ? ' · ' + data.product : '')
  const cs = data.codespace
  const updated = cs ? (cs.updatedAt ? t.cs.updated + ' ' + new Date(cs.updatedAt).toLocaleTimeString() : t.cs.never) : ''
  document.getElementById('meta').textContent = [data.totals.slices ? data.totals.done + '/' + data.totals.slices + ' ' + t.slices : '', data.branch, data.plugin, cs ? 'Codespace ' + cs.name + ': ' + (cs.reachable ? t.cs.run + ' ' + cs.run.state : cs.asleep ? t.cs.asleep : t.cs.unreachable) : '', updated].filter(Boolean).join(' · ')
  const staleNote = document.getElementById('stale')
  staleNote.textContent = cs && cs.stale ? t.cs.stale : ''
  staleNote.hidden = !(cs && cs.stale)
  const lines = cs && !data.plain ? cs.run.lines.filter(Boolean) : []
  document.getElementById('runlog').hidden = !lines.length
  document.getElementById('runlast').textContent = lines.length ? brief(lines.at(-1)) : ''
  document.getElementById('runlines').textContent = lines.join('\\n')
  const at = data.phases.indexOf(data.phase)
  const skipped = new Set(data.skipped || [])
  document.getElementById('flow').innerHTML = data.phases.map((p, i) => skipped.has(p)
    ? '<div class="phase skip" title="' + esc(t.skipped) + '">' + esc(t.phases[p]) + '</div>'
    : '<div class="phase ' + (i < at ? 'past' : i === at ? 'now' : '') + '">' + esc(t.phases[p]) + '</div>').join('')
  const active = data.slices.find((s) => s.id === data.active)
  const main = document.getElementById('main')
  if (!data.slices.length) {
    const notAdopted = data.adopted && !data.installed && !data.referenceFetched
    const waiting = notAdopted || data.phase === 'build'
    const text = notAdopted ? t.adoptText : t.phaseText[data.phase] || ''
    const prompt = (hint, line) => '<span class="muted hint">' + esc(hint) + '</span><code class="prompt">' + esc(line) + '</code>'
    main.innerHTML = '<div class="stage-panel">' + (waiting ? '' : '<span class="spinner"></span>') + '<b>' + esc(t.phases[data.phase]) + '</b><span class="muted">' + esc(text) + '</span>' +
      (data.phase === 'interview' && !data.commits.length ? prompt(t.startHint, t.startPrompt) : '') +
      (notAdopted ? prompt(t.startHint, t.adoptPrompt) : '') +
      (data.phase === 'build' ? prompt(t.requestHint, t.requestPrompt) : '') + '</div>'
    return renderLists(data, t)
  }
  flip(() => {
    const byLane = Object.fromEntries(data.lanes.map((l) => [l, []]))
    for (const s of data.slices) (byLane[s.lane] ?? byLane.queue).push(s)
    byLane.done.reverse()
    const layer = (l) => (data.layers && data.layers[l]) || ''
    const bands = data.layers ? data.lanes.reduce((all, l) => (all.length && all[all.length - 1].layer === layer(l) ? all[all.length - 1].span++ : all.push({ layer: layer(l), span: 1 }), all), []) : []
    main.innerHTML = '<h2>' + esc(t.board) + '</h2>' + (bands.length ? '<div class="layers" style="--lanes:' + data.lanes.length + '">' + bands.map((b) => '<span class="layer-' + b.layer + '" style="grid-column:span ' + b.span + '">' + esc(t.layers[b.layer] ?? b.layer) + '</span>').join('') + '</div>' : '') + '<div class="board" style="--lanes:' + data.lanes.length + '">' + data.lanes.map((l) =>
      '<div class="lane ' + (active && active.lane === l ? 'hot' : '') + (l === 'done' ? ' done-lane' : '') + (layer(l) ? ' layer-' + layer(l) : '') + '"><div class="head"><span>' + esc(t.lanes[l] ?? l) + '</span><span>' + (byLane[l].length || '') + '</span></div>' +
      (l === 'done' && byLane[l].length > 4 ? byLane[l].slice(0, 4).map((s) => cardHtml(s, data, t)).join('') + '<div class="more">+' + (byLane[l].length - 4) + '</div>' : byLane[l].map((s) => cardHtml(s, data, t)).join('')) + '</div>').join('') + '</div>'
  })
  renderLists(data, t)
}
function renderLists(data, t) {
  document.getElementById('prsTitle').textContent = data.prs.length ? t.prs : ''
  document.getElementById('prs').innerHTML = data.prs.slice(0, 6).map((p) =>
    '<li><a href="' + esc(p.url) + '">#' + p.number + '</a><span style="flex:1">' + esc(p.title) + '</span><span class="badge ' + (p.state === 'MERGED' ? 'ok' : '') + '">' + esc(t.state[p.state] || p.state) + '</span>' +
    (p.state === 'OPEN' ? '<span class="badge ' + ({ passing:'ok', failing:'bad', running:'run' }[p.checks] || '') + '">' + esc(t.checks[p.checks]) + '</span>' : '') + '</li>').join('')
  document.getElementById('commitsTitle').textContent = data.commits.length ? t.commits : ''
  document.getElementById('commits').innerHTML = data.commits.map((c) => '<li><code>' + esc(c.hash) + '</code><span style="flex:1">' + esc(c.subject) + '</span><span class="muted">' + since(c.at, t) + '</span></li>').join('')
}
let last = ''
async function tick() {
  try { const res = await fetch('/api/state', { cache:'no-store' }); if (res.ok) { const text = await res.text(); if (text !== last) { last = text; render(JSON.parse(text)) } } } catch {}
  setTimeout(tick, 3000)
}
tick()
</script>
</body>
</html>`
