import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = join(dirname(fileURLToPath(import.meta.url)), 'ensure-env.sh')

const repository = (toolchain, folders = []) => {
  const root = mkdtempSync(join(tmpdir(), 'ensure-env-'))
  if (toolchain !== null) {
    mkdirSync(join(root, '.harness'))
    writeFileSync(join(root, '.harness', 'toolchain.yml'), toolchain)
  }
  for (const folder of folders) mkdirSync(join(root, folder))
  return root
}

const withoutGhOrNode = () => {
  const bin = mkdtempSync(join(tmpdir(), 'bin-'))
  for (const tool of ['dirname', 'sed', 'awk', 'sort', 'tail', 'cut', 'head', 'ls']) {
    const found = ['/usr/bin', '/bin'].map((dir) => join(dir, tool)).find((path) => existsSync(path))
    symlinkSync(found, join(bin, tool))
  }
  return bin
}

const onlyPwsh = () => {
  const bin = mkdtempSync(join(tmpdir(), 'bin-'))
  symlinkSync(spawnSync('which', ['pwsh'], { encoding: 'utf8' }).stdout.trim(), join(bin, 'pwsh'))
  return bin
}

const context = (root, where = { CODESPACES: 'true' }) => {
  const result = spawnSync('bash', [script], { cwd: root, encoding: 'utf8', env: { ...process.env, CODESPACES: '', GITHUB_ACTIONS: '', ...where, HARNESS_TOOLS: join(root, '.no-tools') } })
  return { status: result.status, text: JSON.parse(result.stdout).additionalContext }
}

describe('ensure-env', () => {
  it('says nothing about tools in a repository that has no toolchain yet', () => {
    const root = repository(null)


    const actual = context(root)


    assert.equal(actual.status, 0)
    assert.doesNotMatch(actual.text, /missing|bootstrap/)
  })

  it('names the plugin folder, so the <plugin>/bin paths in the skills resolve even in an empty repository', () => {
    const root = repository(null)


    const actual = context(root)


    assert.ok(actual.text.startsWith(`harness-kit plugin: ${resolve(dirname(script), '..', '..')} `))
  })

  it('names the commands the repository toolchain lists that are not on PATH, and how to prepare them', () => {
    const root = repository('commands: [harness-absent-tool, sh] # checked by the sessionStart hook\n')


    const actual = context(root)


    assert.match(actual.text, /missing harness-absent-tool\b/)
    assert.doesNotMatch(actual.text, /missing[^.]*\bsh\b/)
    assert.match(actual.text, /bash \.harness\/bin\/bootstrap-tools\.sh/)
    assert.match(actual.text, /\.harness\/toolchain\.yml/)
  })

  it('tells a session on the requester\'s machine to build nothing and relay with gh, with no node on PATH', () => {
    const root = repository('commands: [definitely-not-installed-tool]\n')
    const home = mkdtempSync(join(tmpdir(), 'home-'))
    for (const version of ['2.9.0', '2.103.3']) {
      mkdirSync(join(home, 'Library', 'Caches', `copilot-desktop-gh-${version}`), { recursive: true })
      writeFileSync(join(home, 'Library', 'Caches', `copilot-desktop-gh-${version}`, 'gh'), '')
    }


    const result = spawnSync('/bin/bash', [script], { cwd: root, encoding: 'utf8', env: { PATH: withoutGhOrNode(), HOME: home } })
    const actual = JSON.parse(result.stdout).additionalContext


    assert.match(actual, /This machine builds nothing and needs no node: .*Codespace and CI, relayed with gh commands only \(harness-loop §0\)/)
    assert.match(actual, new RegExp(`gh: ${join(home, 'Library', 'Caches', 'copilot-desktop-gh-2.103.3', 'gh')}, run with GH_TOKEN and GITHUB_TOKEN unset`))
    assert.match(actual, /start it yourself with bash \S+\/skills\/harness-loop\/plugin\.sh sign-in and give them the code it prints; they approve it in a browser and never run a command/)
    assert.doesNotMatch(actual, /bootstrap/)
  })

  it('says when no gh is found and keeps a quoted plugin path valid JSON', () => {
    const root = repository(null)
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: harness-kit@0.0.0\n')


    const result = spawnSync('/bin/bash', [script], { cwd: root, encoding: 'utf8', env: { PATH: withoutGhOrNode(), HOME: mkdtempSync(join(tmpdir(), 'home-')) } })
    const actual = JSON.parse(result.stdout).additionalContext


    assert.match(actual, /gh: none found/)
    assert.match(actual, /set up for harness-kit 0\.0\.0, but \d+\.\d+\.\d+ is installed/)
  })

  it('checks a command tied to a folder only once that folder exists', () => {
    const without = repository('commands: [sh, harness-absent-tool@infra]\n')
    const withFolder = repository('commands: [sh, harness-absent-tool@infra]\n', ['infra'])


    const actual = [context(without).text, context(withFolder).text]


    assert.doesNotMatch(actual[0], /harness-absent-tool/)
    assert.match(actual[1], /missing harness-absent-tool\b/)
  })

  it('reports every tool present when the toolchain lists only commands on PATH', () => {
    const root = repository('commands: [sh]\n')


    const actual = context(root)


    assert.match(actual.text, /all tools present/)
  })

  it('turns on the commit hook only in a harness repository, never in another repository the session opens', () => {
    const root = repository(null, ['.githooks'])
    spawnSync('git', ['init', '--quiet'], { cwd: root })


    context(root)


    assert.equal(spawnSync('git', ['config', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).stdout, '')
  })

  it('gives a Windows session the same relay note from PowerShell, without bash or node', { skip: !spawnSync('pwsh', ['-v']).stdout }, () => {
    const root = repository(null)
    const home = mkdtempSync(join(tmpdir(), 'home-'))
    const local = join(home, 'Local')
    for (const version of ['2.9.0', '2.103.3', 'x']) {
      mkdirSync(join(local, `copilot-desktop-gh-${version}`), { recursive: true })
      writeFileSync(join(local, `copilot-desktop-gh-${version}`, 'gh.exe'), '')
    }


    const result = spawnSync('pwsh', ['-NoProfile', '-File', join(dirname(script), 'ensure-env.ps1')], { cwd: root, encoding: 'utf8', env: { PATH: onlyPwsh(), HOME: home, LOCALAPPDATA: local } })
    const actual = JSON.parse(result.stdout).additionalContext


    assert.match(actual, /This machine builds nothing and needs no node: .*relayed with gh commands only \(harness-loop §0\)/)
    assert.match(actual, new RegExp(`gh: ${join(local, 'copilot-desktop-gh-2.103.3', 'gh.exe')}, run with GH_TOKEN and GITHUB_TOKEN removed \\(Remove-Item Env:GH_TOKEN`))
  })

  it('runs the PowerShell note on Windows and the bash one elsewhere', () => {
    const hook = JSON.parse(readFileSync(join(dirname(script), '..', 'hooks', 'hooks.json'), 'utf8')).hooks.sessionStart[0]


    assert.match(hook.bash, /ensure-env\.sh/)
    assert.match(hook.powershell, /-ExecutionPolicy Bypass -File "\$env:PLUGIN_ROOT\\com\.github\.copilot\\scripts\\ensure-env\.ps1"/)
  })
})
