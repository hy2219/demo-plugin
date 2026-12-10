$ErrorActionPreference = 'SilentlyContinue'
$pluginRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$gh = Get-Command -Name gh -CommandType Application | Select-Object -First 1 -ExpandProperty Source
if (-not $gh) {
  $caches = @($env:LOCALAPPDATA, (Join-Path $HOME 'Library/Caches'), (Join-Path $HOME '.cache')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
  $gh = Get-ChildItem -LiteralPath $caches -Directory -Filter 'copilot-desktop-gh-*' |
    ForEach-Object {
      $version = $null
      if ([version]::TryParse(($_.Name -replace '^copilot-desktop-gh-', ''), [ref]$version)) {
        foreach ($name in 'gh.exe', 'gh') {
          $path = Join-Path $_.FullName $name
          if (Test-Path -LiteralPath $path -PathType Leaf) { [pscustomobject]@{ Version = $version; Path = $path } }
        }
      }
    } |
    Sort-Object -Property Version -Descending | Select-Object -First 1 -ExpandProperty Path
}
if ($gh) {
  $ghNote = "gh: $gh, run with GH_TOKEN and GITHUB_TOKEN removed (Remove-Item Env:GH_TOKEN, Env:GITHUB_TOKEN -ErrorAction SilentlyContinue first; the session token lacks the codespace scope)."
} else {
  $ghNote = 'gh: none found; ask the requester to install the GitHub CLI.'
}
$installed = $null
$pinned = $null
$manifest = Join-Path $pluginRoot 'plugin.json'
if (Test-Path -LiteralPath $manifest) { $installed = (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).version }
if (Test-Path -LiteralPath '.harness/config.yml') {
  $line = Select-String -LiteralPath '.harness/config.yml' -Pattern '^plugin:\s*"?harness-kit@([^"\s]+)' | Select-Object -First 1
  if ($line) { $pinned = $line.Matches[0].Groups[1].Value }
}
$behind = ''
if ($installed -and $pinned -and $installed -ne $pinned) { $behind = " This repository is set up for harness-kit $pinned, but $installed is installed: the Codespace run updates it (harness-start update)." }
$text = "harness-kit plugin: $pluginRoot (<plugin> in its skills). This machine builds nothing and needs no node: the interview, every decision, build, test and run happen in the repository's Codespace and CI, relayed with gh commands only (harness-loop $([char]0x00A7)0). $ghNote When gh is not signed in as the requester, start it yourself, with those two removed and in the background: gh auth login -h github.com -p https -s codespace -w, and give them the code it prints; they approve it in a browser and never run a command or paste a token.$behind"
@{ additionalContext = $text } | ConvertTo-Json -Compress
