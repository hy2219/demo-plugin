#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CODESPACE_BUILD, readConfig, runsAsCli, valueAt } from './config.mjs'
import { followsItself } from './reference-contract.mjs'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
export const REMOTE_PLUGIN = '~/harness-kit'
const TOKEN = 'COPILOT_GITHUB_TOKEN'
const REQUEST = join('.scratch', 'request.md')
const ANSWER = join('.scratch', 'answer.md')
const LAST_REQUEST = join('.scratch', 'last-request.md')
const DEVCONTAINER = join('.devcontainer', 'devcontainer.json')

export const USAGE = `usage: bash ~/harness-kit/bin/in-codespace.sh <command>   (runs in the repository's Codespace; the requester's machine only relays with gh)

The relay, the same on every OS (gh: the one the session hook names, with GH_TOKEN and GITHUB_TOKEN removed from the shell first:
the session token cannot use Codespaces, and an answer "not accessible by integration" or "cannot create codespaces" means gh ran with it
or is not signed in as the requester: bash <plugin>/skills/harness-loop/plugin.sh sign-in starts that; every ssh and cp takes "-- -o IdentityAgent=none" so a password-manager ssh agent never blocks it):
  find         gh codespace list -R <owner/repo>                     the one whose display name is harness
  create       gh codespace create -R <owner/repo> -b <branch> -m standardLinux32gb --display-name harness --idle-timeout 240m
               without permission to ask, gh prints a URL instead: the Codespace asks to read the reference; give it to the requester to approve once, then create again
               first, so the Codespace starts with COPILOT_GITHUB_TOKEN (the value never shows):
                 gh api user/codespaces/secrets/COPILOT_GITHUB_TOKEN/repositories --jq ".repositories[].full_name"   lists <owner/repo>: done, ask nothing
                 otherwise ask the requester once, and on their yes:
                 listed others: gh api repos/<owner/repo> --jq .id   then   gh api -X PUT user/codespaces/secrets/COPILOT_GITHUB_TOKEN/repositories/<id>
                 not found: gh auth token | gh secret set COPILOT_GITHUB_TOKEN --user --repos <owner/repo>   (gh's own sign-in with all its scopes, say so; the one pipe)
  new          a repository without .harness/, before its first Codespace. Ask one thing here, the reference: the interview, like every decision, runs in the Codespace
               ask which reference (the References list in <plugin>/skills/harness-start/SKILL.md; no default, recommend the one whose stack fits);
               a repository with code is asked first whether to follow its own code as it is: on yes there is nothing to clone, node <plugin>/bin/install.mjs codespace self, then create. Otherwise
               gh repo clone <owner/name> .scratch/reference -- --depth 1 --branch <its newest v<major>.<minor>.<patch> tag, from gh api repos/<owner/name>/tags>
               node <plugin>/bin/install.mjs codespace <owner/name>@<tag>, commit what it wrote and push the default branch (git only)
               create, start <default branch>, run with "harness-start" and the requester's words
  ssh          gh codespace ssh -c <name> -- -o IdentityAgent=none <command words>
  copy in      gh codespace cp -e -r -c <name> -- -o IdentityAgent=none <local path> remote:<path>
  start        ssh: rm -rf harness-kit
               copy in: <plugin> to remote:   and   the files of .scratch, never .scratch/reference, to remote:/workspaces/<repository name>/.scratch/
               (the Codespace fetches the reference itself; copy that clone in only when start says it cannot read it)
               ssh: bash harness-kit/bin/in-codespace.sh start <branch>
  run          write the request to .scratch/request.md, copy it in to remote:/workspaces/<repository name>/.scratch/, ssh: ... run
  answer       write .scratch/answer.md (first line Q-NNN, then the requester's words), copy it in the same way, ssh: ... answer
               files the requester gives with it go to .scratch/domain/ and are copied in first
  rebuild      gh codespace rebuild -c <name> --full, then start again
  open         ssh: ... demo, then run the gh codespace ports forward command it prints in the background; stop that command to close

Commands here:
  start <branch>   bring the checkout to origin/<branch> (pushed), fetch the reference into .harness/reference (reference.* in .harness/config.yml,
                   before the install HARNESS_REFERENCE from .devcontainer/), or adopt a clone copied in as .scratch/reference; check the Copilot token;
                   stops when .devcontainer/ or the toolchain changed in a commit since this Codespace was built: rebuild, then start again
  run              start Copilot in the background with .scratch/request.md; one run at a time
  answer           start the next run with .scratch/answer.md and the last request
  resume           continue the last request after a run that was cut off: a Codespace stops 12 hours after it starts, whatever runs in it,
                   so a run is stopped 20 minutes before that and none starts in the last 50; gh codespace stop -c <name> first, the next ssh starts it again
  wait [<minutes>] wait until the run ends (default 30), then print status
  status           the run (going with its last activity, stuck, or finished with its exit code), its last lines and the slice states; the canvas shows the same
  stop             stop the run and everything it started
  demo             commands.demo unless the app already answers, then the forward command for the requester's machine
  state            the pipeline as JSON, for the canvas`

export class CodespaceError extends Error {}

export const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`

export const workspaceOf = (env = process.env, cwd = process.cwd()) => {
  if (env.CODESPACE_VSCODE_FOLDER && existsSync(env.CODESPACE_VSCODE_FOLDER)) return env.CODESPACE_VSCODE_FOLDER
  if (env.RepositoryName && existsSync(`/workspaces/${env.RepositoryName}`)) return `/workspaces/${env.RepositoryName}`
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' })
  if (top.status === 0 && top.stdout.trim()) return top.stdout.trim()
  throw new CodespaceError('no repository here: run this in the Codespace, where /workspaces/<repository name> is the checkout')
}

export const bashIn = (root) => (script, options = {}) => {
  const result = spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...options })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? String(result.error ?? '') }
}

const must = (result, what) => {
  if (result.status !== 0) throw new CodespaceError(`${what} failed: ${result.stderr.trim() || result.stdout.trim()}`)
  return result.stdout.trim()
}

export const TOOLS = 'export HARNESS_TOOLS="${HARNESS_TOOLS:-$HOME/.cache/harness-tools}"; { [ -f "$HARNESS_TOOLS/env.sh" ] && . "$HARNESS_TOOLS/env.sh"; true; }'

const CREATION_LOG = '/workspaces/.codespaces/.persistedshare/creation.log'

const LIFETIME_MS = 12 * 60 * 60_000
const STOP_BEFORE_MS = 20 * 60_000
const SHORTEST_RUN_MS = 30 * 60_000
export const OUT_OF_TIME = 124

export const startedAt = (read = readFileSync, now = Date.now()) => {
  let uptime
  try {
    uptime = Number.parseFloat(read('/proc/uptime', 'utf8').split(/\s+/)[0])
  } catch {
    return null
  }
  return Number.isFinite(uptime) ? now - Math.round(uptime * 1000) : null
}

export const runSeconds = (started, now = Date.now()) => (started === null ? null : Math.floor((started + LIFETIME_MS - STOP_BEFORE_MS - now) / 1000))

const restartWords = (env) => `gh codespace stop -c ${env.CODESPACE_NAME ?? '<name>'}, then the next ssh starts it again`

const GOING = '[ -f .scratch/agent.pid ] && pgrep -s "$(cat .scratch/agent.pid)" -f copilot > /dev/null 2>&1'

export const QUIET_SECONDS = 15 * 60

const QUIET = 'quiet=$(f=$(ls -t "$HOME"/.copilot/session-state/*/events.jsonl 2>/dev/null | head -n 1); [ -n "$f" ] && echo $(( $(date +%s) - $(date -r "$f" +%s) )))'

export const syncScript = (ref) =>
  [
    `{ ! { ${GOING}; } || { echo "a run is still going: wait for it or stop it first" >&2; exit 5; }; }`,
    'git fetch -q origin',
    `{ git switch -q ${quote(ref)} 2>/dev/null || git switch -q -c ${quote(ref)} --track ${quote(`origin/${ref}`)}; }`,
    `git merge -q --ff-only ${quote(`origin/${ref}`)}`,
    `[ "$(git symbolic-ref --short HEAD)" = ${quote(ref)} ]`,
    'mkdir -p .scratch .harness',
  ].join(' && ')

export const referenceOf = (root, git = bashIn(join(root, '.scratch', 'reference'))) => {
  const url = git('git remote get-url origin').stdout.trim()
  const repo = url.match(/github\.com[:/](.+?)(?:\.git)?$/)?.[1]
  const ref = git('git describe --tags --exact-match HEAD 2>/dev/null || git symbolic-ref --short HEAD').stdout.trim()
  if (!repo || !ref) throw new CodespaceError('.scratch/reference is not a clone of the reference at a tag: clone it again with gh repo clone <owner/name> .scratch/reference -- --depth 1 --branch <tag>')
  return { repo, ref }
}

export const adoptScript = ({ repo, ref }) => `${TOOLS}; HARNESS_REFERENCE_FROM=.scratch/reference bash ${REMOTE_PLUGIN}/bin/fetch-reference.sh ${quote(repo)} ${quote(ref)}`

export const fetchScript = ({ repo, ref }) => `${TOOLS}; bash ${REMOTE_PLUGIN}/bin/fetch-reference.sh ${quote(repo)} ${quote(ref)}`

export const wantedReference = (root, env = process.env) => {
  let config = {}
  try {
    config = readConfig(root)
  } catch {}
  const [repo, ref] = [valueAt(config, 'reference.repo'), valueAt(config, 'reference.ref')].map((value) => (typeof value === 'string' ? value : ''))
  if (repo === 'self') return null
  if (repo && ref && ref !== 'latest') return { repo, ref }
  const [fromEnv, tag] = String(env.HARNESS_REFERENCE ?? '').split('@')
  return fromEnv && tag ? { repo: fromEnv, ref: tag } : null
}

const tokenNote = (env) =>
  env[TOKEN]
    ? ''
    : `\n! no ${TOKEN} in this Codespace: the relay gives it to ${repoOf(env)} as create says (gh api -X PUT user/codespaces/secrets/${TOKEN}/repositories/<id of ${repoOf(env)}>, or with no such secret gh auth token | gh secret set ${TOKEN} --user --repos ${repoOf(env)}), then gh codespace stop -c ${env.CODESPACE_NAME ?? '<name>'} so the next command restarts it with the secret`

const BUILT = '.harness-built-from'

const filesOf = (root, path) => {
  const full = join(root, path)
  if (!existsSync(full)) return []
  if (!statSync(full).isDirectory()) return [path]
  return readdirSync(full, { recursive: true }).map((name) => join(path, String(name))).filter((name) => statSync(join(root, name)).isFile())
}

const committed = (root, args) => spawnSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })

const committedFiles = (root) => {
  const listed = committed(root, ['ls-tree', '-r', '--name-only', 'HEAD', '--', ...CODESPACE_BUILD])
  return listed.status === 0 ? String(listed.stdout).split('\n').filter(Boolean) : null
}

export const buildOf = (root) => {
  const hash = createHash('sha256')
  const inCommit = committedFiles(root)
  const read = inCommit ? (path) => committed(root, ['show', `HEAD:${path}`]).stdout : (path) => readFileSync(join(root, path))
  for (const path of (inCommit ?? CODESPACE_BUILD.flatMap((input) => filesOf(root, input))).sort()) hash.update(`${path}\0`).update(read(path))
  return hash.digest('hex').slice(0, 16)
}

export const builtProblem = (root, home, env = process.env) => {
  const stamp = join(home, BUILT)
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8').trim() === buildOf(root)) return null
  return `.devcontainer/ or the toolchain changed since this Codespace was built, so its tools and services are the old ones: rebuild it (gh codespace rebuild -c ${env.CODESPACE_NAME ?? '<name>'} --full; the checkout stays), then start again`
}

export const start = (root, branch, { bash = bashIn(root), env = process.env, reference = referenceOf, home = homedir() } = {}) => {
  if (!branch) throw new CodespaceError('usage: in-codespace.sh start <branch>: the pushed branch to work on')
  if (!existsSync(join(home, BUILT))) writeFileSync(join(home, BUILT), `${buildOf(root)}\n`)
  must(bash(syncScript(branch)), `bringing the Codespace to origin/${branch} (push ${branch} first; an empty repository needs a first commit, for example a README; commit or stash what a run left here)`)
  const present = existsSync(join(root, '.harness', 'reference', 'harness.manifest.yml'))
  const current = present && existsSync(join(root, '.harness', 'reference', '.harness-ref')) ? readFileSync(join(root, '.harness', 'reference', '.harness-ref'), 'utf8').trim() : null
  let note = present ? `reference: ${current ?? 'present'}` : followsItself(root) ? 'reference: this repository\'s own code' : 'reference: none (none copied in, and no reference to fetch)'
  const copied = join(root, '.scratch', 'reference')
  if (existsSync(copied) && !existsSync(join(copied, 'harness.manifest.yml'))) throw new CodespaceError('.scratch/reference has no harness.manifest.yml: the copy stopped part way; delete it here and copy it in again')
  const wanted = existsSync(copied) ? null : wantedReference(root, env)
  if (wanted && current !== `${wanted.repo}@${wanted.ref}`) {
    must(bash(fetchScript(wanted)), `fetching ${wanted.repo}@${wanted.ref} (this Codespace reads it only with the read access .devcontainer/devcontainer.json asked for and the requester approved when it was created; otherwise copy a clone in as .scratch/reference and start again)`)
    note = `reference: ${wanted.repo}@${wanted.ref} fetched${current ? ` (was ${current}): run harness-start (update) with it` : ''}`
  }
  if (existsSync(join(copied, 'harness.manifest.yml'))) {
    const adopted = reference(root)
    if (!present || current !== `${adopted.repo}@${adopted.ref}`) {
      must(bash(adoptScript(adopted)), 'adopting .scratch/reference')
      note = `reference: ${adopted.repo}@${adopted.ref} adopted from .scratch/reference${current ? ` (was ${current}): run harness-start (update) with it` : ''}`
    }
  }
  const rebuild = builtProblem(root, home, env)
  if (rebuild) throw new CodespaceError(rebuild)
  return `Codespace ${env.CODESPACE_NAME ?? ''} on ${branch} as pushed; the plugin is at ${REMOTE_PLUGIN}; ${note}${tokenNote(env)}`
}

export const promptOf = (request, repo) =>
  [
    request,
    `Repository ${repo}.`,
    `The harness-kit plugin is loaded from ${REMOTE_PLUGIN} (<plugin> in its skills): use its skills by name, and skill reference for the reference at .harness/reference.`,
    'This session runs in the repository\'s Codespace: build, test and run here (GitHub CI runs them too; only the requester\'s machine builds nothing); never relay or start a Codespace.',
    'Branches, commits, pushes and the draft PR are how a request is built (harness-loop §0): a line above that forbids them binds you only when it quotes the requester\'s own words.',
    'Nobody watches this session. When you stop, for a question (harness-loop §5) or at the end, write what the requester must see to .scratch/handback.md: the question (its Q-NNN) or the result, then "Next:" with the request the relay sends after it and "Branch:" with the branch it must start.',
  ].join('\n\n')

const outOfTime = (restart) =>
  `This Codespace stops 12 hours after it starts, whatever runs in it, and that is ${STOP_BEFORE_MS / 60_000} minutes away, so the run was stopped part way. Everything it wrote and committed is still here.\n\nNext: restart the Codespace (${restart}) and send resume: nothing is asked of the requester.\n`

export const runScript = (prompt, seconds = null, restart = restartWords({})) =>
  [
    `[ -n "\${${TOKEN}:-}" ] || { echo "no ${TOKEN}: add it as a Codespaces secret for this repository (a token with the Copilot Requests permission), then restart the Codespace" >&2; exit 4; }`,
    `if ${GOING}; then echo "a run is still going" >&2; exit 5; fi`,
    TOOLS,
    'mkdir -p "$HARNESS_TOOLS"',
    `command -v node >/dev/null || { echo "no toolchain in this Codespace (\$HARNESS_TOOLS/env.sh): its setup from .devcontainer/ failed; read the end of ${CREATION_LOG} there, fix .devcontainer/ and rebuild" >&2; exit 6; }`,
    'command -v copilot >/dev/null || npm install -g --silent @github/copilot',
    `copilot --plugin-dir ${REMOTE_PLUGIN} plugin list 2>/dev/null | grep -q harness-kit || { echo "the plugin at ${REMOTE_PLUGIN} does not load: copy it in again and start" >&2; exit 7; }`,
    '[ -f .harness/reference/harness.manifest.yml ] || { echo "no reference at .harness/reference: copy .scratch/reference in and start again" >&2; exit 8; }',
    'docker info >/dev/null 2>&1 || { echo "Docker does not answer in this Codespace, so builds and tests that need it cannot run: rebuild the Codespace" >&2; exit 6; }',
    `echo ${Buffer.from(prompt).toString('base64')} | base64 -d > .scratch/agent-request.md`,
    'rm -f .scratch/agent.exit .scratch/handback.md',
    'gh pr edit --remove-label harness:question > /dev/null 2>&1 || true',
    `echo ${Buffer.from(outOfTime(restart)).toString('base64')} | base64 -d > .scratch/out-of-time.md`,
    `nohup setsid bash -c '${seconds === null ? '' : `timeout -k 30 ${seconds} `}copilot -p "$(cat .scratch/agent-request.md)" --model gpt-6.2-sol --allow-all-tools --trust-folder --plugin-dir ${REMOTE_PLUGIN} --add-dir ${REMOTE_PLUGIN} --add-dir "$HARNESS_TOOLS" --no-color; code=$?; echo $code > .scratch/agent.exit; node ${REMOTE_PLUGIN}/bin/usage.mjs > /dev/null 2>&1; if [ $code = ${OUT_OF_TIME} ]; then { cat .scratch/out-of-time.md; echo "Branch: $(git symbolic-ref --short HEAD)"; } > .scratch/handback.md; bash ${REMOTE_PLUGIN}/bin/handback-pr.sh always; else bash ${REMOTE_PLUGIN}/bin/handback-pr.sh; fi; rm -f .scratch/agent.pid' > .scratch/agent.log 2>&1 < /dev/null &`,
    'echo $! > .scratch/agent.pid',
  ].join('\n')

const repoOf = (env) => env.GITHUB_REPOSITORY ?? '<owner/repo>'

const launch = (bash, prompt, root, { env = process.env, home = homedir(), started = startedAt(), now = Date.now() } = {}) => {
  const rebuild = builtProblem(root, home, env)
  if (rebuild) throw new CodespaceError(rebuild)
  const seconds = runSeconds(started, now)
  if (seconds !== null && seconds * 1000 < SHORTEST_RUN_MS) {
    throw new CodespaceError(`this Codespace started ${Math.floor((now - started) / 3_600_000)} hours ago and stops 12 hours after it starts, whatever runs in it: restart it first (${restartWords(env)}), then send this again`)
  }
  const result = bash(runScript(prompt, seconds, restartWords(env)))
  if (result.status !== 0) throw new CodespaceError(result.stderr.trim() || 'the run did not start')
}

const readText = (root, path, missing) => {
  const file = join(root, path)
  if (!existsSync(file)) throw new CodespaceError(missing)
  const text = readFileSync(file, 'utf8').trim()
  if (!text) throw new CodespaceError(missing)
  return text
}

const FOLLOW = 'now wait, and wait again while it is going: keep the turn open until it ends, since a question it stops on reaches the requester only through you'

export const run = (root, { bash = bashIn(root), ...options } = {}) => {
  const { env = process.env } = options
  const request = readText(root, REQUEST, `no request: write it to ${REQUEST} on the requester's machine and copy it in to remote:/workspaces/<repository name>/.scratch/`)
  launch(bash, promptOf(request, repoOf(env)), root, options)
  writeFileSync(join(root, LAST_REQUEST), `${request}\n`)
  return `the run started; ${FOLLOW}`
}

export const answer = (root, { bash = bashIn(root), ...options } = {}) => {
  const { env = process.env } = options
  const [first, ...rest] = readText(root, ANSWER, `no answer: write ${ANSWER} (first line Q-NNN, then the requester's words) and copy it in`).split('\n')
  const question = first.trim()
  const words = rest.join('\n').trim()
  if (!/^Q-\d+$/.test(question) || !words) throw new CodespaceError(`${ANSWER} needs Q-NNN on its first line and the requester's words after it`)
  if (!existsSync(join(root, LAST_REQUEST))) throw new CodespaceError('no earlier run to continue: use run')
  const earlier = readFileSync(join(root, LAST_REQUEST), 'utf8').trim()
  const resume = `The requester answered ${question}: "${words}". Record it as harness-loop §5 says (next to the question; slice unblock if a slice is blocked; an answer to the consent question goes on Consent: in the brief, quoted, harness-loop §2). Run a stage's agent again only for what the answer changes: an answer that changes no line of spec, plan or tasks needs no new alignment. Then continue this earlier request from where it stopped:\n\n${earlier}`
  launch(bash, promptOf(resume, repoOf(env)), root, options)
  return `the run started with the answer; ${FOLLOW}`
}

export const resume = (root, { bash = bashIn(root), ...options } = {}) => {
  const { env = process.env } = options
  if (!existsSync(join(root, LAST_REQUEST))) throw new CodespaceError('no earlier run to continue: use run')
  const earlier = readFileSync(join(root, LAST_REQUEST), 'utf8').trim()
  const words = `The run before this one was cut off part way: the Codespace stopped, as it does 12 hours after it starts, or the run was stopped. What it wrote and committed is still here. Read git status, git log and each slice's status first, keep the work that is done, push the commits that are not pushed, and ask again nothing that docs/OPEN_QUESTIONS.md already answers. Then continue this earlier request from where it stopped:\n\n${earlier}`
  launch(bash, promptOf(words, repoOf(env)), root, options)
  return `the run started where the earlier one was cut off; ${FOLLOW}`
}

export const PR_ANSWER =
  '.author.login as $me | ([.comments[] | select(.body | test("^#+ *Q-[0-9]+")) | .createdAt] | last) as $asked | [.comments[] | select($asked != null and .author.login == $me and .createdAt > $asked and (.body | test("^#+ *Q-[0-9]+") | not))] | last | .body // empty'

export const STATUS_SCRIPT = [
  `if ${GOING}; then ${QUIET}; if [ -z "$quiet" ]; then echo "run: going"; elif [ "$quiet" -gt ${QUIET_SECONDS} ]; then echo "run: stuck, no activity for $((quiet / 60))m: stop, then resume"; else echo "run: going, last activity \${quiet}s ago"; fi; elif [ -f .scratch/agent.exit ]; then echo "run: finished, exit $(cat .scratch/agent.exit)"; elif [ -f .scratch/agent.pid ]; then echo "run: cut off (the Codespace stopped while it ran)"; else echo "run: none"; fi`,
  `if ! { ${GOING}; } && [ -f .scratch/handback.md ]; then echo "handback:"; cat .scratch/handback.md; else tail -n 3 .scratch/agent.log 2>/dev/null | cut -c1-160; fi`,
  `if ! { ${GOING}; } && grep -qE 'Q-[0-9]+' .scratch/handback.md 2>/dev/null; then answer="$(gh pr view --json author,comments --jq ${quote(PR_ANSWER)} 2>/dev/null)"; [ -z "$answer" ] || printf 'answered on the pull request:\n%s\n' "$answer"; fi; true`,
  `${TOOLS}; [ -f .harness/bin/slice.mjs ] && for dir in specs/*/; do [ -f "$dir.slice-state.json" ] && node .harness/bin/slice.mjs status "\${dir%/}" | head -n 1; done; true`,
].join('\n')

export const status = (root, { bash = bashIn(root), env = process.env } = {}) => `Codespace ${env.CODESPACE_NAME ?? ''} (${repoOf(env)})\n${must(bash(STATUS_SCRIPT), 'reading the run')}`

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export const wait = (root, minutes = 30, options = {}, pause = 30_000) => {
  const until = Date.now() + Number(minutes) * 60_000
  let text = status(root, options)
  while (/^run: going/m.test(text) && Date.now() < until) {
    sleep(pause)
    text = status(root, options)
  }
  return `${text}\n${/^run: going/m.test(text) ? 'still going: tell the requester only the run line and each slice line above, then wait again without ending the turn' : /^run: stuck/m.test(text) ? 'stuck: stop, then resume continues the request; ask the requester nothing' : /^run: (cut off|finished, exit 124$)/m.test(text) ? 'cut off: restart the Codespace when the handback above says so, then resume continues the request; ask the requester nothing' : 'ended: with an open question, ask the requester the handback above with your ask-the-user tool when you have one and send their answer (answer), or the one they left on the pull request when it is shown above; with none, start its Branch: and run its Next:. No handback: the last lines and gh pr view'}`
}

export const STOP_SCRIPT =
  [
    `if ${GOING}; then`,
    '  sid="$(cat .scratch/agent.pid)"; alive() { ps -o stat= -s "$sid" | grep -qv "^Z"; }; pkill -TERM -s "$sid"',
    '  for _ in 1 2 3 4 5 6 7 8 9 10; do alive || break; sleep 1; done',
    '  if alive; then pkill -KILL -s "$sid"; sleep 1; fi',
    '  if alive; then echo "the run did not stop: processes of session $sid are still there" >&2; exit 5; fi',
    'fi',
    'rm -f .scratch/agent.pid',
  ].join('\n')

export const stop = (root, { bash = bashIn(root) } = {}) => {
  must(bash(STOP_SCRIPT), 'stopping the run')
  return 'the run is stopped'
}

export const portsOf = (root) => {
  const path = join(root, DEVCONTAINER)
  if (!existsSync(path)) throw new CodespaceError(`${DEVCONTAINER} is missing; its forwardPorts name the ports the app serves, the app first`)
  let ports
  try {
    ports = JSON.parse(readFileSync(path, 'utf8')).forwardPorts
  } catch (error) {
    throw new CodespaceError(`${DEVCONTAINER} is not plain JSON (${error.message})`)
  }
  if (!Array.isArray(ports) || !ports.length || !ports.every((port) => Number.isInteger(port) && port > 0 && port < 65536)) {
    throw new CodespaceError(`${DEVCONTAINER} forwardPorts must list the port numbers the app serves, the app first`)
  }
  return ports
}

export const answeringScript = (ports) => `for port in ${ports.join(' ')}; do curl -s -o /dev/null --max-time 3 "http://localhost:$port" && echo "$port"; done; true`

export const DEMO_SCRIPT = `${TOOLS}; demo="$(node .harness/bin/config.mjs commands.demo)"; [ -n "$demo" ] || { echo "commands.demo is empty in .harness/config.yml" >&2; exit 6; }; setsid -w bash -c "$demo" < /dev/null`

export const demo = (root, { bash = bashIn(root), env = process.env } = {}) => {
  const ports = portsOf(root)
  const answering = () => must(bash(answeringScript(ports)), 'checking the app').split(/\s+/).filter(Boolean).map(Number)
  let up = answering()
  if (!up.includes(ports[0])) {
    must(bash(DEMO_SCRIPT), 'commands.demo')
    up = answering()
  }
  if (!up.includes(ports[0])) throw new CodespaceError(`the app does not answer on port ${ports[0]} after commands.demo; its logs are here (see commands.demo)`)
  const forward = ['gh', 'codespace', 'ports', 'forward', ...up.map((port) => `${port}:${port}`), '-c', env.CODESPACE_NAME ?? '<name>'].join(' ')
  return `the app answers here on ports ${up.join(', ')}. On the requester's machine run, in the background: ${forward}\nthen open http://localhost:${ports[0]} (if that port already answers there, stop what serves it first); stop the forward command to close`
}

export const state = (root, { bash = bashIn(root) } = {}) => must(bash(`${TOOLS}; node ${quote(join(PLUGIN, 'com.github.copilot', 'extensions', 'harness-pipeline', 'pipeline.mjs'))} .`), 'reading the pipeline')

export const main = ([command, ...rest], root = null, options = {}) => {
  if (!command || command === 'help') return USAGE
  const here = root ?? workspaceOf()
  switch (command) {
    case 'start':
      return start(here, rest[0], options)
    case 'run':
      return run(here, options)
    case 'answer':
      return answer(here, options)
    case 'resume':
      return resume(here, options)
    case 'wait':
      return wait(here, rest[0] ?? 30, options)
    case 'status':
      return status(here, options)
    case 'stop':
      return stop(here, options)
    case 'demo':
      return demo(here, options)
    case 'state':
      return state(here, options)
    default:
      return USAGE
  }
}

if (runsAsCli(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2)))
  } catch (error) {
    console.error(`codespace: ${error.message}`)
    process.exitCode = 1
  }
}
