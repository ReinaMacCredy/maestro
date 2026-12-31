# maestro installer for Windows: installs the newest release with Bun's global install.
# Run it again to update. MAESTRO_REF installs a branch or tag of your choice.
$ErrorActionPreference = 'Stop'

$repo = if ($env:MAESTRO_REPO) { $env:MAESTRO_REPO } else { 'https://github.com/ReinaMacCredy/maestro' }

function Fail($what, $fix) {
  [Console]::Error.WriteLine("maestro install: $what; $fix")
  exit 1
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'git is not on PATH' 'install Git for Windows, then run this again' }
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) { Fail 'bun is not on PATH' 'install Bun 1.4 or newer from https://bun.sh, then run this again' }
$bun = (bun --version).Trim()
if ([version]($bun -replace '[^0-9.].*$', '') -lt [version]'1.4.0') { Fail "bun $bun is older than 1.4.0" 'run bun upgrade, then run this again' }

$ref = $env:MAESTRO_REF
if (-not $ref) {
  $tags = git ls-remote --tags --refs $repo | ForEach-Object { ($_ -split 'refs/tags/')[1] } | Where-Object { $_ -match '^[0-9]+\.[0-9]+\.[0-9]+$' }
  if ($LASTEXITCODE -ne 0) { Fail "could not read the tags of $repo" 'check the network, then run this again' }
  $ref = $tags | Sort-Object { [version]$_ } | Select-Object -Last 1
  if (-not $ref) {
    $ref = 'main'
    Write-Output 'maestro has no release yet: installing main'
  }
}

$bin = (bun pm bin -g).Trim()
$before = if (Test-Path (Join-Path $bin 'maestro.exe')) { 'updated' } else { 'installed' }
bun add -g "git+$repo#$ref"
if ($LASTEXITCODE -ne 0) { Fail "bun add -g failed for $ref" 'read the lines above, then run this again' }

Write-Output "maestro $($before): $ref in $bin"
if (-not (($env:PATH -split ';') -contains $bin)) {
  Write-Output "$bin is not on PATH: add it, then open a new terminal"
}
Write-Output 'Tell maestro who you are; without this it uses your login name:'
Write-Output '  New-Item -ItemType Directory -Force "$HOME\maestro" | Out-Null; Set-Content "$HOME\maestro\owner" "Ada"'

function Add-MaestroGuide($dir, $name) {
  try {
    if (-not [IO.Path]::IsPathRooted($dir)) { return }
    $file = Join-Path $dir $name
    if (-not [IO.Directory]::Exists($dir)) { return }
    if ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) { return }
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    $prefix = ''
    $item = Get-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
    if ($item) {
      if ($item.PSIsContainer -or $item.LinkType -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
      $text = $utf8.GetString([IO.File]::ReadAllBytes($file))
      if ($text.IndexOf([char]0) -ge 0 -or $text -match 'maestro:guide|maestro (project|why|verify|record)(\s|$)') { return }
      if ($text.Length) { $prefix = "`r`n`r`n" }
    }
    $guide = @'
<!-- maestro:guide -->
Use `maestro why <file>` or `maestro project <domain>` for context, `maestro impact` for revision changes and `maestro verify <query>` for reported evidence. Check sources and scope. Preview missing decisions or lessons with `maestro record`. Save only authorized, shareable material. See `maestro help`.
<!-- /maestro:guide -->
'@
    [IO.File]::AppendAllText($file, $prefix + $guide + "`r`n", $utf8)
    Write-Output "maestro install: added agent guide to $file"
  } catch {
    Write-Warning "maestro install: could not add agent guide to $file"
  }
}

if ($env:MAESTRO_AGENT_GUIDE -ne '0' -and $ref -notmatch '^v?0\.|^1\.0\.') {
  $installed = Join-Path $bin 'maestro.exe'
  if ((Test-Path -LiteralPath $installed) -and ((& $installed help) -match 'maestro guide ')) {
    & $installed guide --apply
    if ($LASTEXITCODE -ne 0) { Fail 'guide update incomplete' 'retry with maestro guide --apply' }
    return
  }
  # 1.1.0 predates the guide command.
  $codexDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
  $claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE '.claude' }
  Add-MaestroGuide $codexDir 'AGENTS.md'
  Add-MaestroGuide $claudeDir 'CLAUDE.md'
}
