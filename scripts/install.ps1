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
