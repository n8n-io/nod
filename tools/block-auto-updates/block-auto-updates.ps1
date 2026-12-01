param(
    [string]$AppDir
)

$ErrorActionPreference = 'Stop'

if (-not $AppDir) {
    $installed = (Get-ItemProperty 'HKCU:\Software\nod' -ErrorAction SilentlyContinue).InstallDir
    $AppDir = if ($installed) { $installed } else { Join-Path $env:LOCALAPPDATA 'Programs\nod' }
}
if (-not (Test-Path -LiteralPath $AppDir)) {
    throw "Nod is not installed at $AppDir. Pass the folder that contains nod.exe as -AppDir."
}

$app = Join-Path $AppDir 'resources\app\main'
$updatesFile = Join-Path $app 'updates.mjs'
$mainFile = Join-Path $app 'main.mjs'
foreach ($file in @($updatesFile, $mainFile)) {
    if (-not (Test-Path -LiteralPath $file)) { throw "Missing file: $file" }
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
$uText = [IO.File]::ReadAllText($updatesFile)
$mText = [IO.File]::ReadAllText($mainFile)
$nl = if ($uText.Contains("`r`n")) { "`r`n" } else { "`n" }
$changed = $false

$anchor = 'export function startDesktopUpdateChecks('
if (([regex]::Matches($uText, [regex]::Escape($anchor))).Count -ne 1) {
    throw 'startDesktopUpdateChecks not found exactly once in updates.mjs. Nothing changed.'
}
if (-not $uText.Substring($uText.IndexOf($anchor), 600).Contains('return () => {};')) {
    $signatureEnd = $uText.IndexOf('}) {', $uText.IndexOf($anchor))
    if ($signatureEnd -lt 0) { throw 'Signature of startDesktopUpdateChecks not found. Nothing changed.' }
    $uText = $uText.Insert($signatureEnd + 4, "$nl  return () => {};")
    $changed = $true
}

if (-not $mText.Contains('let installUpdateOnQuit = false;')) {
    $anchor = 'let installUpdateOnQuit = true;'
    if (([regex]::Matches($mText, [regex]::Escape($anchor))).Count -ne 1) {
        throw 'installUpdateOnQuit not found exactly once in main.mjs. Nothing changed.'
    }
    $mText = $mText.Replace($anchor, 'let installUpdateOnQuit = false;')
    $changed = $true
}

$anchor = 'async function updateWhenIdle(current) {'
if (([regex]::Matches($mText, [regex]::Escape($anchor))).Count -ne 1) {
    throw 'updateWhenIdle not found exactly once in main.mjs. Nothing changed.'
}
if (([regex]::Matches($mText, 'async function updateWhenIdle\(current\) \{\s*return;')).Count -ne 1) {
    $mText = $mText.Replace($anchor, $anchor + "$nl  return;")
    $changed = $true
}

$problems = @(
    (-not $uText.Contains('return () => {};'))
    (-not $mText.Contains('let installUpdateOnQuit = false;'))
    (([regex]::Matches($mText, 'async function updateWhenIdle\(current\) \{\s*return;')).Count -ne 1)
)
if ($problems -contains $true) {
    throw 'The patched text is missing the expected changes. Nothing changed.'
}

if (-not $changed) { 'Already patched, nothing to do.'; return }

foreach ($file in @($updatesFile, $mainFile)) {
    $backup = "$file.bak"
    if (Test-Path -LiteralPath $backup) {
        "Backup kept: $backup"
    } else {
        Copy-Item -LiteralPath $file -Destination $backup
        "Backup created: $backup"
    }
}

$uTemp = "$updatesFile.patchtmp"
$mTemp = "$mainFile.patchtmp"
[IO.File]::WriteAllText($uTemp, $uText, $utf8)
[IO.File]::WriteAllText($mTemp, $mText, $utf8)
Move-Item -LiteralPath $uTemp -Destination $updatesFile -Force
Move-Item -LiteralPath $mTemp -Destination $mainFile -Force

'OK: automatic update checks and automatic installs are off. Restart Nod completely.'
