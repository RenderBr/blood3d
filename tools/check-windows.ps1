param(
    # Supplying the saved evaluation also builds and tests the release archives.
    [string] $AgentRun
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ('bw3d-' + [guid]::NewGuid().ToString('N').Substring(0, 10))
$checkout = Join-Path $stage 'checkout'
function Invoke-CheckedProgram {
    param([string] $Program, [Parameter(ValueFromRemainingArguments=$true)] [string[]] $Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program $Arguments failed with exit code $LASTEXITCODE" }
}
function Assert-CleanTree {
    $changes = Invoke-CheckedProgram git status --porcelain
    if ($changes) { throw "Expected a clean Git tree. Found $changes" }
}
if ($AgentRun) { $AgentRun = (Resolve-Path -LiteralPath $AgentRun).Path }
Push-Location -LiteralPath $root
try {
    Assert-CleanTree
    $commit = Invoke-CheckedProgram git rev-parse HEAD
    $short = $commit.Substring(0,12)
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
    $name = "blood-web3d-$version"
    $output = Join-Path $root "out\releases\$name-$short"
    New-Item -ItemType Directory -Path $stage | Out-Null
    Write-Host "Checking $commit in $checkout"
    Invoke-CheckedProgram git clone --quiet --no-hardlinks -- $root $checkout
    Set-Location -LiteralPath $checkout
    if ((Invoke-CheckedProgram git rev-parse HEAD) -ne $commit) { throw 'Checkout mismatch' }
    Assert-CleanTree
    if ((Test-Path web/scene.wasm) -or (Test-Path node_modules) -or (Test-Path out)) { throw 'Dirty source checkout' }

    if ($AgentRun) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $artifacts = Join-Path $stage 'artifacts'
        New-Item -ItemType Directory -Path $artifacts | Out-Null
        $sourceZip = Join-Path $artifacts "$name-source.zip"
        Invoke-CheckedProgram git archive --format=zip "--prefix=$name/" "--output=$sourceZip" $commit
        $unpacked = Join-Path $stage 'unpacked'
        [IO.Compression.ZipFile]::ExtractToDirectory($sourceZip, $unpacked)
        $tracked = @(Invoke-CheckedProgram git ls-files)
        $source = Join-Path $unpacked $name
        if (@(Get-ChildItem -LiteralPath $source -File -Recurse -Force).Count -ne $tracked.Count) {
            throw 'Archive file count differs from checkout'
        }
        foreach ($file in $tracked) {
            $extracted = Join-Path $source $file
            if ((Get-FileHash -LiteralPath $file).Hash -ne (Get-FileHash -LiteralPath $extracted).Hash) {
                throw "Source archive mismatch for $file"
            }
        }
        Write-Host "Verified $($tracked.Count) source files against Git"
    }

    Invoke-CheckedProgram npm.cmd ci
    Invoke-CheckedProgram blood pkg fetch --frozen
    Invoke-CheckedProgram npm.cmd test
    if (!(Test-Path out/examples/still-life/color.png)) { throw 'Missing demo capture' }
    Assert-CleanTree
    Write-Host "Verified fresh Windows build and demo in $checkout"
    if ($AgentRun) {
        Invoke-CheckedProgram node tools/replay-agents.mjs $AgentRun
        $bloodRoot = Split-Path -Parent (Split-Path -Parent (Get-Command blood.exe).Source)
        $demo = Join-Path $stage "$name-demo"
        Invoke-CheckedProgram node tools/bundle-demo.mjs $demo $bloodRoot
        $demoZip = Join-Path $artifacts "$name-demo.zip"
        [IO.Compression.ZipFile]::CreateFromDirectory($demo, $demoZip, [IO.Compression.CompressionLevel]::Optimal, $true)
        [IO.Compression.ZipFile]::ExtractToDirectory($demoZip, $unpacked)
        Invoke-CheckedProgram node tests/test-demo.mjs (Join-Path $unpacked "$name-demo")
        Assert-CleanTree
        $agentResults = Get-Content out/replay/summary.json -Raw | ConvertFrom-Json
        $manifest = [ordered]@{
            version = $version
            commit = $commit
            sourceFiles = $tracked.Count
            node = (Invoke-CheckedProgram node --version)
            blood = (Invoke-CheckedProgram blood --version)
            browser = (Get-Content out/manifest.json -Raw | ConvertFrom-Json).chromium
            agentRunSHA256 = (Get-FileHash (Join-Path $AgentRun 'run.json')).Hash.ToLowerInvariant()
            agentReplay = $agentResults
        }
        $manifest | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $artifacts 'release.json') -Encoding ascii
        $sums = foreach ($file in (Get-ChildItem $artifacts -File | Sort-Object Name)) {
            (Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $file.Name
        }
        $sums | Set-Content (Join-Path $artifacts 'SHA256SUMS.txt') -Encoding ascii
        New-Item -ItemType Directory -Path $output -Force | Out-Null
        Copy-Item -Path "$artifacts\*" -Destination $output
        Write-Host "Verified release files in $output"
    }
} finally {
    Pop-Location
}
