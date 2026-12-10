import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { adoptScript, answer, buildOf, CodespaceError, demo, fetchScript, main, OUT_OF_TIME, promptOf, referenceOf, resume, run, runScript, runSeconds, start, startedAt, status, STATUS_SCRIPT, STOP_SCRIPT, stop, syncScript, USAGE, wait, workspaceOf } from './codespace.mjs'

const here = dirname(fileURLToPath(import.meta.url))

const workspace = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'codespace-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const recording = (answers = []) => {
  const scripts = []
  const bash = (script) => {
    scripts.push(script)
    const next = answers.find(([pattern]) => pattern.test(script))
    return next ? next[1] : { status: 0, stdout: '', stderr: '' }
  }
  return { bash, scripts }
}

const ENV = { GITHUB_REPOSITORY: 'acme/shop', CODESPACE_NAME: 'shop-x1', COPILOT_GITHUB_TOKEN: 'present' }

describe('workspace', () => {
  it('is the folder the Codespace opened, else /workspaces/<repository name>, else the repository around cwd', () => {
    const opened = workspace()
    const repo = workspace()
    spawnSync('git', ['init', '-q'], { cwd: repo })


    assert.equal(workspaceOf({ CODESPACE_VSCODE_FOLDER: opened }, repo), opened)
    assert.equal(workspaceOf({}, repo), spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: repo, encoding: 'utf8' }).stdout.trim())
    assert.throws(() => workspaceOf({}, tmpdir()), CodespaceError)
  })
})

describe('start', () => {
  it('brings the checkout to the pushed branch and refuses while a run is going', () => {
    const root = workspace({ '.harness/reference/harness.manifest.yml': 'stack: pack\n' })
    const { bash, scripts } = recording()


    const actual = start(root, 'feat/a', { home: workspace(), bash, env: ENV })


    assert.equal(scripts[0], syncScript('feat/a'))
    assert.match(scripts[0], /a run is still going/)
    assert.match(scripts[0], /git merge -q --ff-only 'origin\/feat\/a'/)
    assert.match(actual, /on feat\/a as pushed; the plugin is at ~\/harness-kit; reference: present$/)
  })

  it('adopts the reference the requester cloned into .scratch/reference, by its repository and tag', () => {
    const root = workspace({ '.scratch/reference/harness.manifest.yml': 'stack: pack\n' })
    const { bash, scripts } = recording()


    const actual = start(root, 'main', { home: workspace(), bash, env: ENV, reference: () => ({ repo: 'acme/ref', ref: 'v1.2.0' }) })


    assert.equal(scripts[1], adoptScript({ repo: 'acme/ref', ref: 'v1.2.0' }))
    assert.match(scripts[1], /HARNESS_REFERENCE_FROM=\.scratch\/reference bash ~\/harness-kit\/bin\/fetch-reference\.sh 'acme\/ref' 'v1\.2\.0'/)
    assert.match(actual, /reference: acme\/ref@v1\.2\.0 adopted/)
  })

  it('adopts a newer reference tag copied in over the older one, and leaves the same tag alone', () => {
    const root = workspace({ '.harness/reference/harness.manifest.yml': 'stack: pack\n', '.harness/reference/.harness-ref': 'acme/ref@v1.2.0\n', '.scratch/reference/harness.manifest.yml': 'stack: pack\n' })
    const newer = recording()
    const same = recording()


    const updated = start(root, 'main', { home: workspace(), bash: newer.bash, env: ENV, reference: () => ({ repo: 'acme/ref', ref: 'v1.3.0' }) })
    const kept = start(root, 'main', { home: workspace(), bash: same.bash, env: ENV, reference: () => ({ repo: 'acme/ref', ref: 'v1.2.0' }) })


    assert.equal(newer.scripts[1], adoptScript({ repo: 'acme/ref', ref: 'v1.3.0' }))
    assert.match(updated, /reference: acme\/ref@v1\.3\.0 adopted from \.scratch\/reference \(was acme\/ref@v1\.2\.0\): run harness-start \(update\) with it/)
    assert.equal(same.scripts.length, 1)
    assert.match(kept, /reference: acme\/ref@v1\.2\.0$/)
  })

  it('fetches the reference itself, from the starter definition before the install and from the config after it', () => {
    const empty = workspace()
    const installed = workspace({ '.harness/config.yml': 'reference:\n  repo: acme/ref\n  ref: v1.3.0\n', '.harness/reference/harness.manifest.yml': 'stack: pack\n', '.harness/reference/.harness-ref': 'acme/ref@v1.2.0\n' })
    const first = recording()
    const later = recording()


    const before = start(empty, 'main', { home: workspace(), bash: first.bash, env: { ...ENV, HARNESS_REFERENCE: 'acme/ref@v1.2.0' } })
    const after = start(installed, 'main', { home: workspace(), bash: later.bash, env: ENV })


    assert.equal(first.scripts[1], fetchScript({ repo: 'acme/ref', ref: 'v1.2.0' }))
    assert.doesNotMatch(first.scripts[1], /HARNESS_REFERENCE_FROM/)
    assert.match(before, /reference: acme\/ref@v1\.2\.0 fetched$/m)
    assert.equal(later.scripts[1], fetchScript({ repo: 'acme/ref', ref: 'v1.3.0' }))
    assert.match(after, /reference: acme\/ref@v1\.3\.0 fetched \(was acme\/ref@v1\.2\.0\): run harness-start \(update\) with it/)
  })

  it('fetches nothing for a repository that follows its own code, even when the starter definition still names a reference', () => {
    const own = workspace({ '.harness/config.yml': 'reference:\n  repo: self\n  ref: ""\n' })
    const { bash, scripts } = recording()


    const actual = start(own, 'main', { home: workspace(), bash, env: { ...ENV, HARNESS_REFERENCE: 'acme/ref@v1.2.0' } })


    assert.match(actual, /reference: this repository's own code/)
    assert.ok(scripts.every((script) => !/fetch-reference/.test(script)))
  })

  it('says what to do when the Codespace cannot read the reference, and refuses a copy that stopped part way', () => {
    const { bash } = recording([[/fetch-reference/, { status: 1, stdout: '', stderr: 'not fetched' }]])
    const partial = workspace({ '.scratch/reference/README.md': 'x\n' })


    assert.throws(() => start(workspace(), 'main', { home: workspace(), bash, env: { ...ENV, HARNESS_REFERENCE: 'acme/ref@v1.2.0' } }), /read access \.devcontainer\/devcontainer\.json asked for.*copy a clone in as \.scratch\/reference/)
    assert.throws(() => start(partial, 'main', { home: workspace(), bash: recording().bash, env: ENV }), /\.scratch\/reference has no harness\.manifest\.yml: the copy stopped part way/)
  })

  it('reads the reference repository and tag from the copied clone itself', () => {
    const root = workspace()
    mkdirSync(join(root, '.scratch', 'reference'), { recursive: true })
    const answers = { 'git remote get-url origin': 'https://github.com/acme/ref.git\n', 'git describe --tags --exact-match HEAD 2>/dev/null || git symbolic-ref --short HEAD': 'v1.2.0\n' }
    const git = (script) => ({ status: 0, stdout: answers[script] ?? '', stderr: '' })


    assert.deepEqual(referenceOf(root, git), { repo: 'acme/ref', ref: 'v1.2.0' })
    assert.throws(() => referenceOf(root, () => ({ status: 1, stdout: '', stderr: '' })), /gh repo clone/)
  })

  it('names the missing Copilot token and how the requester adds it, without stopping the start', () => {
    const root = workspace({ '.harness/reference/harness.manifest.yml': 'stack: pack\n' })


    const actual = start(root, 'main', { home: workspace(), bash: recording().bash, env: { GITHUB_REPOSITORY: 'acme/shop', CODESPACE_NAME: 'shop-x1' } })


    assert.match(actual, /no COPILOT_GITHUB_TOKEN/)
    assert.match(actual, /gh auth token \| gh secret set COPILOT_GITHUB_TOKEN --user --repos acme\/shop/)
    assert.match(actual, /gh api -X PUT user\/codespaces\/secrets\/COPILOT_GITHUB_TOKEN\/repositories\/<id of acme\/shop>/)
    assert.match(actual, /gh codespace stop -c shop-x1/)
  })

  it('reads what the Codespace is built from out of the commit, so an edit a run left uncommitted asks for no rebuild', () => {
    const root = workspace({ '.devcontainer/devcontainer.json': '{"image":"a"}\n', '.harness/toolchain.yml': 'node: 22\n' })
    const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root })
    git('init', '-q')
    git('add', '-A')
    git('commit', '-qm', 'first')
    const built = buildOf(root)
    writeFileSync(join(root, '.devcontainer/devcontainer.json'), '{"image":"b"}\n')


    const uncommitted = buildOf(root)
    git('commit', '-qam', 'second')
    const committed = buildOf(root)


    assert.equal(uncommitted, built)
    assert.notEqual(committed, built)
  })

  it('asks for a rebuild once the pushed branch changes what this Codespace was built from, and not before', () => {
    const root = workspace({ '.harness/reference/harness.manifest.yml': 'stack: pack\n', '.devcontainer/devcontainer.json': '{"image":"a"}\n', '.harness/toolchain.yml': 'node: 22\n', '.scratch/request.md': 'go\n' })
    const home = workspace()
    const pulling = (path, text) => (script) => {
      if (/git fetch/.test(script)) writeFileSync(join(root, path), text)
      return { status: 0, stdout: '', stderr: '' }
    }


    const same = start(root, 'main', { home, bash: pulling('README.md', 'changed\n'), env: ENV })
    const changed = () => start(root, 'feat/a', { home, bash: pulling('.harness/toolchain.yml', 'node: 24\n'), env: ENV })


    assert.match(same, /on main as pushed/)
    assert.throws(changed, /changed since this Codespace was built.*gh codespace rebuild -c shop-x1 --full/s)
    assert.throws(() => run(root, { home, bash: recording().bash, env: ENV }), /rebuild/)
    const rebuilt = workspace()
    assert.match(start(root, 'feat/a', { home: rebuilt, bash: recording().bash, env: ENV }), /on feat\/a as pushed/)
    run(root, { home: rebuilt, bash: recording().bash, env: ENV })
  })

  it('fails with what to push when the branch cannot be brought up to date', () => {
    const root = workspace()
    const { bash } = recording([[/git fetch/, { status: 1, stdout: '', stderr: 'fatal: no origin/feat/a' }]])


    assert.throws(() => start(root, 'feat/a', { home: workspace(), bash, env: ENV }), /push feat\/a first.*no origin\/feat\/a/s)
    assert.throws(() => start(root, undefined, { home: workspace(), bash, env: ENV }), /usage: in-codespace\.sh start <branch>/)
  })
})

describe('run and answer', () => {
  it('starts Copilot in the background with the request from .scratch/request.md and keeps it for an answer', () => {
    const root = workspace({ '.scratch/request.md': 'harness-loop §1: add search\n' })
    const { bash, scripts } = recording()


    run(root, { home: workspace(), bash, env: ENV })


    assert.equal(scripts.length, 1)
    assert.match(scripts[0], /--model gpt-6.2-sol --allow-all-tools --trust-folder --plugin-dir ~\/harness-kit --add-dir ~\/harness-kit --add-dir "\$HARNESS_TOOLS"/)
    assert.ok(scripts[0].indexOf('mkdir -p "$HARNESS_TOOLS"') < scripts[0].indexOf('--add-dir "$HARNESS_TOOLS"'), 'a new Codespace has no tools folder yet, and copilot refuses a missing --add-dir')
    assert.match(scripts[0], /COPILOT_GITHUB_TOKEN:-/)
    assert.match(scripts[0], /creation\.log/)
    assert.match(scripts[0], /--plugin-dir ~\/harness-kit plugin list .*grep -q harness-kit/)
    assert.match(scripts[0], /\.harness\/reference\/harness\.manifest\.yml \]/)
    assert.match(scripts[0], /docker info/)
    const prompt = Buffer.from(scripts[0].match(/echo (\S+) \| base64 -d/)[1], 'base64').toString()
    assert.equal(prompt, promptOf('harness-loop §1: add search', 'acme/shop'))
    assert.equal(readFileSync(join(root, '.scratch', 'last-request.md'), 'utf8'), 'harness-loop §1: add search\n')
  })

  it('tells the run where it is and what to leave behind for the relay', () => {
    const actual = promptOf('do it', 'acme/shop')


    assert.match(actual, /Repository acme\/shop\./)
    assert.match(actual, /GitHub CI runs them too/)
    assert.match(actual, /never relay or start a Codespace/)
    assert.match(actual, /\.scratch\/handback\.md.*"Next:".*"Branch:"/s)
    assert.match(actual, /Branches, commits, pushes and the draft PR are how a request is built.*binds you only when it quotes the requester's own words/)
  })

  it('refuses a missing request and a run that did not start', () => {
    const root = workspace()
    assert.throws(() => run(root, { home: workspace(), bash: recording().bash, env: ENV }), /no request: write it to \.scratch\/request\.md/)
    mkdirSync(join(root, '.scratch'))
    writeFileSync(join(root, '.scratch', 'request.md'), 'go\n')
    assert.throws(() => run(root, { home: workspace(), bash: recording([[/copilot/, { status: 5, stdout: '', stderr: 'a run is still going' }]]).bash, env: ENV }), /a run is still going/)
    assert.equal(existsSync(join(root, '.scratch', 'last-request.md')), false)
  })

  it('continues the last request with the requester\'s answer to its question', () => {
    const root = workspace({ '.scratch/last-request.md': 'harness-loop §1: add search\n', '.scratch/answer.md': 'Q-003\nonly by title,\nnot by author\n' })
    const { bash, scripts } = recording()


    answer(root, { home: workspace(), bash, env: ENV })


    const prompt = Buffer.from(scripts[0].match(/echo (\S+) \| base64 -d/)[1], 'base64').toString()
    assert.match(prompt, /^The requester answered Q-003: "only by title,\nnot by author"\. Record it as harness-loop §5 says/)
    assert.match(prompt, /an answer that changes no line of spec, plan or tasks needs no new alignment\. Then continue this earlier request from where it stopped:\n\nharness-loop §1: add search/)
  })

  it('refuses an answer without its question id or without an earlier run', () => {
    const root = workspace({ '.scratch/answer.md': 'yes please\n' })
    assert.throws(() => answer(root, { home: workspace(), bash: recording().bash, env: ENV }), /Q-NNN on its first line/)
    writeFileSync(join(root, '.scratch', 'answer.md'), 'Q-001\nyes\n')
    assert.throws(() => answer(root, { home: workspace(), bash: recording().bash, env: ENV }), /no earlier run to continue/)
  })

  it('keeps one run at a time and refuses without a token or a toolchain', () => {
    const script = runScript('x')


    assert.match(script, /exit 4/)
    assert.match(script, /a run is still going.*exit 5/)
    assert.match(script, /no toolchain in this Codespace.*exit 6/)
    assert.match(script, /nohup setsid bash -c/)
  })

  it('posts a question on the pull request when the run stops for one, clears the label when the next run starts, and shows an answer left there', () => {
    const script = runScript('x')


    assert.match(script, /gh pr edit --remove-label harness:question/)
    assert.match(script, /code=\$\?; echo \$code > \.scratch\/agent\.exit; node ~\/harness-kit\/bin\/usage\.mjs > \/dev\/null 2>&1;/)
    assert.match(script, /else bash ~\/harness-kit\/bin\/handback-pr\.sh; fi/)
    assert.match(STATUS_SCRIPT, /answered on the pull request/)
  })
})

describe('a Codespace stops 12 hours after it starts', () => {
  const HOUR = 3_600_000
  const NOW = 100 * HOUR

  it('stops the run 20 minutes before that and leaves a handback that says to restart and resume', () => {
    const root = workspace({ '.scratch/request.md': 'add search\n' })
    const { bash, scripts } = recording()


    run(root, { home: workspace(), bash, env: ENV, started: NOW - 2 * HOUR, now: NOW })


    assert.equal(runSeconds(NOW - 2 * HOUR, NOW), 10 * 3600 - 20 * 60)
    assert.match(scripts[0], /bash -c 'timeout -k 30 34800 copilot -p /)
    assert.match(scripts[0], new RegExp(`if \\[ \\$code = ${OUT_OF_TIME} \\]; then \\{ cat \\.scratch/out-of-time\\.md; echo "Branch: \\$\\(git symbolic-ref --short HEAD\\)"; \\} > \\.scratch/handback\\.md; bash ~/harness-kit/bin/handback-pr\\.sh always;`))
    const note = Buffer.from(scripts[0].match(/echo (\S+) \| base64 -d > \.scratch\/out-of-time\.md/)[1], 'base64').toString()
    assert.match(note, /stops 12 hours after it starts.*20 minutes away.*still here/s)
    assert.match(note, /Next: restart the Codespace \(gh codespace stop -c shop-x1, then the next ssh starts it again\) and send resume/)
  })

  it('starts no run in the last 50 minutes, and says to restart the Codespace first', () => {
    const root = workspace({ '.scratch/request.md': 'add search\n' })
    const { bash, scripts } = recording()


    assert.throws(() => run(root, { home: workspace(), bash, env: ENV, started: NOW - 11.5 * HOUR, now: NOW }), /started 11 hours ago and stops 12 hours after it starts.*gh codespace stop -c shop-x1.*then send this again/s)
    assert.equal(scripts.length, 0)
    assert.ok(!existsSync(join(root, '.scratch', 'last-request.md')))
  })

  it('takes the start of the machine from the seconds it has been up, not from a file time that can move', () => {
    const read = (path) => (path === '/proc/uptime' ? '7200.40 14000.00\n' : '')


    const actual = startedAt(read, NOW)


    assert.equal(actual, NOW - 7_200_400)
  })

  it('reads no start where the uptime is missing or unreadable', () => {
    const missing = () => {
      throw new Error('ENOENT')
    }


    const actual = [startedAt(missing, NOW), startedAt(() => 'x', NOW)]


    assert.deepEqual(actual, [null, null])
  })

  it('sets no limit where the start of the machine cannot be read', () => {
    assert.equal(runSeconds(null), null)
    assert.match(runScript('x'), /bash -c 'copilot -p /)
  })

  it('resumes the last request after a run that was cut off', () => {
    const root = workspace({ '.scratch/last-request.md': 'harness-loop §1: add search\n' })
    const { bash, scripts } = recording()


    const actual = resume(root, { home: workspace(), bash, env: ENV, started: NOW, now: NOW })


    const prompt = Buffer.from(scripts[0].match(/echo (\S+) \| base64 -d > \.scratch\/agent-request\.md/)[1], 'base64').toString()
    assert.match(prompt, /^The run before this one was cut off part way.*push the commits that are not pushed.*from where it stopped:\n\nharness-loop §1: add search/s)
    assert.match(actual, /started where the earlier one was cut off/)
    assert.throws(() => resume(workspace(), { home: workspace(), bash, env: ENV }), /no earlier run to continue/)
  })

  it('tells the relay to resume, not to ask the requester, when the run was cut off or ran out of time', () => {
    const ended = (line) => wait(workspace(), 1, { bash: () => ({ status: 0, stdout: `${line}\n`, stderr: '' }), env: ENV }, 1)


    assert.match(ended('run: cut off (the Codespace stopped while it ran)'), /cut off: restart the Codespace.*resume continues the request; ask the requester nothing/)
    assert.match(ended('run: finished, exit 124'), /cut off: restart/)
    assert.match(ended('run: finished, exit 1'), /ended: with an open question/)
    assert.match(STATUS_SCRIPT, /run: cut off \(the Codespace stopped while it ran\)/)
    assert.match(USAGE, /resume +continue the last request after a run that was cut off/)
  })

  it('posts the out-of-time handback on the pull request though it holds no question', () => {
    const poster = readFileSync(join(here, 'handback-pr.sh'), 'utf8')


    assert.match(poster, /\[ "\$\{1:-\}" = always \] \|\| grep -qE 'Q-\[0-9\]\+' "\$handback" \|\| exit 0/)
  })
})

describe('status, wait and stop', () => {
  it('reports the run with the Codespace and repository', () => {
    const { bash } = recording([[/run: going/, { status: 0, stdout: 'run: finished, exit 0\nhandback:\nQ-001 which?\n', stderr: '' }]])


    const actual = status(workspace(), { bash, env: ENV })


    assert.match(actual, /^Codespace shop-x1 \(acme\/shop\)\nrun: finished, exit 0\nhandback:/)
  })

  it('waits while the run is going and then says what the relay does next', () => {
    let calls = 0
    const bash = () => ({ status: 0, stdout: ++calls < 3 ? 'run: going\n' : 'run: finished, exit 0\n', stderr: '' })


    const actual = wait(workspace(), 1, { bash, env: ENV }, 1)


    assert.equal(calls, 3)
    assert.match(actual, /ended: with an open question/)
  })

  it('stops the run by its session', () => {
    const { bash, scripts } = recording()


    assert.equal(stop(workspace(), { bash }), 'the run is stopped')
    assert.match(scripts[0], /pkill -TERM -s "\$sid"/)
  })

  it('stops waiting on a stuck run and says to stop and resume it', () => {
    const bash = () => ({ status: 0, stdout: 'run: stuck, no activity for 16m: stop, then resume\n', stderr: '' })


    const actual = wait(workspace(), 1, { bash, env: ENV }, 1)


    assert.match(actual, /\nstuck: stop, then resume continues the request; ask the requester nothing$/)
  })
})

describe('demo', () => {
  const app = () => workspace({ '.devcontainer/devcontainer.json': JSON.stringify({ forwardPorts: [5173, 8080] }) })

  it('starts commands.demo only when the app does not answer yet, then prints the forward command for the requester', () => {
    let answering = ''
    const scripts = []
    const bash = (script) => {
      scripts.push(script)
      if (/commands\.demo/.test(script)) answering = '5173\n8080\n'
      return { status: 0, stdout: /curl/.test(script) ? answering : '', stderr: '' }
    }


    const actual = demo(app(), { bash, env: ENV })


    assert.equal(scripts.filter((script) => /commands\.demo/.test(script)).length, 1)
    assert.match(actual, /gh codespace ports forward 5173:5173 8080:8080 -c shop-x1/)
    assert.match(actual, /http:\/\/localhost:5173/)
  })

  it('does not start the app twice', () => {
    const scripts = []
    const bash = (script) => {
      scripts.push(script)
      return { status: 0, stdout: '5173\n', stderr: '' }
    }


    demo(app(), { bash, env: ENV })


    assert.equal(scripts.filter((script) => /commands\.demo/.test(script)).length, 0)
  })

  it('refuses without forwardPorts and when the app never answers', () => {
    assert.throws(() => demo(workspace(), { bash: recording().bash, env: ENV }), /devcontainer\.json is missing/)
    assert.throws(() => demo(workspace({ '.devcontainer/devcontainer.json': '{"forwardPorts":["web"]}' }), { bash: recording().bash, env: ENV }), /port numbers/)
    assert.throws(() => demo(app(), { bash: recording().bash, env: ENV }), /does not answer on port 5173/)
  })
})

describe('command line', () => {
  it('prints the usage with the relay commands for the requester\'s machine', () => {
    assert.equal(main([]), USAGE)
    assert.match(USAGE, /gh codespace ssh -c <name> -- -o IdentityAgent=none/)
    assert.match(USAGE, /gh codespace cp -e -r -c <name> -- -o IdentityAgent=none/)
    assert.match(USAGE, /--display-name harness --idle-timeout 240m/)
    assert.match(USAGE, /GH_TOKEN and GITHUB_TOKEN removed/)
  })

  it('has the relay of a repository without the harness ask only for the reference and leave the interview to the Codespace run', () => {
    assert.match(USAGE, /new +a repository without \.harness\/, before its first Codespace\. Ask one thing here, the reference: the interview, like every decision, runs in the Codespace/)
    assert.match(USAGE, /install\.mjs codespace <owner\/name>@<tag>, commit what it wrote and push the default branch/)
    assert.match(USAGE, /create, start <default branch>, run with "harness-start" and the requester's words/)
    assert.match(USAGE, /files the requester gives with it go to \.scratch\/domain\/ and are copied in first/)
  })

  it('launches through in-codespace.sh as a login shell, where the Codespaces secrets are set', () => {
    const launcher = readFileSync(join(here, 'in-codespace.sh'), 'utf8')


    assert.match(launcher, /exec bash -l "\$\(cd "\$\(dirname "\$0"\)" && pwd\)\/\$\(basename "\$0"\)" "\$@"/)
    assert.match(launcher, /\$HARNESS_TOOLS\/env\.sh/)
    assert.match(launcher, /exec node "\$\(dirname "\$0"\)\/codespace\.mjs" "\$@"/)
  })

  it('runs the usage through the launcher by a relative path, even when the login profile changes the folder', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'))
    writeFileSync(join(home, '.bash_profile'), `cd ${tmpdir()}\n`)
    const actual = spawnSync('bash', [join('bin', 'in-codespace.sh'), 'help'], { cwd: dirname(here), encoding: 'utf8', env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home } })


    assert.equal(actual.status, 0, actual.stderr)
    assert.match(actual.stdout, /^usage: bash ~\/harness-kit\/bin\/in-codespace\.sh/)
  })

  it('waits for the setup from .devcontainer/ to finish before it runs anything, from the first line a build writes', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'))
    const log = join(home, 'creation.log')
    const launch = () => spawnSync('bash', [join(here, 'in-codespace.sh'), 'help'], { encoding: 'utf8', env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, HARNESS_CREATION_LOG: log, HARNESS_SETUP_WAIT: '0' } })
    writeFileSync(log, 'Configuration starting...\nCreating container...\n#12 Finished installing docker / moby!\n')
    const installing = launch()
    writeFileSync(log, 'Finished configuring codespace.\nRunning the postCreateCommand from devcontainer.json...\n')

    const setting = launch()
    writeFileSync(log, 'Running the postCreateCommand from devcontainer.json...\nFinished configuring codespace.\n')
    const done = launch()


    assert.match(installing.stderr, /still running its setup from \.devcontainer\/: waiting/)
    assert.match(setting.stderr, /still running its setup from \.devcontainer\/: waiting/)
    assert.equal(done.stderr, '')
    assert.equal(done.status, 0)
  })
})

describe('status shows a handback only once the run has ended', () => {
  const statusIn = (files, pid) => {
    const root = workspace(files)
    if (pid) writeFileSync(join(root, '.scratch', 'agent.pid'), String(pid))
    return spawnSync('bash', ['-c', STATUS_SCRIPT], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root } }).stdout
  }

  it('gives the handback of an ended run', () => {
    const actual = statusIn({ '.scratch/handback.md': 'Q-005 carry on?\n', '.scratch/agent.exit': '0\n' })


    assert.match(actual, /run: finished, exit 0\nhandback:\nQ-005 carry on\?/)
  })

  it('gives the last lines instead of an earlier handback while the run is still going', { skip: process.platform !== 'linux' }, () => {
    const agent = spawn('setsid', ['bash', '-c', 'exec -a copilot sleep 30'])
    try {
      const actual = statusIn({ '.scratch/handback.md': 'Q-005 carry on?\n', '.scratch/agent.log': 'stage 4\n' }, agent.pid)


      assert.match(actual, /run: going\nstage 4/)
      assert.doesNotMatch(actual, /handback:/)
    } finally {
      agent.kill()
    }
  })
})

describe('a run is everything in its session, the sub-agents and the processes timeout starts in their own group included', () => {
  const sessionRun = () => spawn('setsid', ['bash', '-c', 'timeout 60 bash -c "exec -a copilot sleep 60"; true'])
  const inSession = (sid) => spawnSync('ps', ['-o', 'stat=', '-s', String(sid)], { encoding: 'utf8' }).stdout.split('\n').filter((stat) => stat.trim() && !stat.trim().startsWith('Z'))
  const settle = () => spawnSync('sleep', ['0.5'])
  const scriptIn = (root, script) => spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root } })

  it('counts a run as going while a process of its session lives on after the leader is gone', { skip: process.platform !== 'linux' }, () => {
    const agent = sessionRun()
    try {
      settle()
      const root = workspace({ '.scratch/agent.pid': String(agent.pid) })
      process.kill(-agent.pid, 'SIGTERM')
      settle()

      const actual = scriptIn(root, STATUS_SCRIPT).stdout

      assert.match(actual, /^run: going/)
    } finally {
      spawnSync('pkill', ['-KILL', '-s', String(agent.pid)])
    }
  })

  it('stops every process of the session and forgets the run', { skip: process.platform !== 'linux' }, () => {
    const agent = sessionRun()
    settle()
    const root = workspace({ '.scratch/agent.pid': String(agent.pid) })

    const result = scriptIn(root, STOP_SCRIPT)

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(inSession(agent.pid), [])
    assert.equal(existsSync(join(root, '.scratch', 'agent.pid')), false)
  })

  it('shows how long ago the run last acted, and calls it stuck after 15 minutes without any', { skip: process.platform !== 'linux' }, () => {
    const agent = sessionRun()
    try {
      settle()
      const root = workspace({ '.scratch/agent.pid': String(agent.pid), '.copilot/session-state/s1/events.jsonl': '{}\n' })
      const events = join(root, '.copilot/session-state/s1/events.jsonl')
      const active = scriptIn(root, STATUS_SCRIPT).stdout
      spawnSync('touch', ['-d', '20 minutes ago', events])

      const quiet = scriptIn(root, STATUS_SCRIPT).stdout

      assert.match(active, /^run: going, last activity \d+s ago$/m)
      assert.match(quiet, /^run: stuck, no activity for 20m: stop, then resume$/m)
    } finally {
      spawnSync('pkill', ['-KILL', '-s', String(agent.pid)])
    }
  })
})
