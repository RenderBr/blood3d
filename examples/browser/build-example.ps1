# Build the local development version in an isolated Blood workspace.
param(
    [ValidateSet('interactive', 'custom-geometry', 'assets', 'procedural', 'drawing', 'text', 'textures', 'controls', 'gltf', 'passes', 'lighting', 'materials', 'product', 'shaders', 'post', 'animation', 'rigs', 'instances', 'backends', 'nodes', 'island', 'xr', 'audio', 'layers')]
    [string]$Example = 'interactive'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$work = Join-Path $root "out/$Example"
$library = Join-Path $work 'blood3d'
New-Item -ItemType Directory -Force -Path $library | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'src') -Destination $library -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'package.lock') -Destination $work -Force
# The workspace pins the compiler for all three members.
$manifest = Get-Content -Raw -LiteralPath (Join-Path $root 'package.blood')
$manifest -replace 'toolchain: "[^"]+"', '' |
    Set-Content -Encoding ascii -LiteralPath (Join-Path $library 'package.blood')
foreach ($member in 'workspace.blood','gallery','motion') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "interactive/$member") -Destination $work -Recurse -Force
}
Push-Location (Join-Path $work 'gallery')
try {
    if ($Example -eq 'animation') {
        foreach ($project in 'gallery','motion') {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot "animation/$project/package.blood") -Destination (Join-Path $work $project) -Force
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot "animation/$project/main.blood") -Destination (Join-Path $work $project) -Force
        }
    }
    if ($Example -in 'interactive','animation') {
        Set-Location (Join-Path $work 'motion')
        blood build --target wasm32-unknown-unknown --emit cdylib --frozen --offline --release -o ../gallery/motion.wasm
        if ($LASTEXITCODE) { throw 'Could not compile the application module' }
        Set-Location (Join-Path $work 'gallery')
    } else {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot "$Example/main.blood") -Destination . -Force
    }
    if ($Example -in 'gltf','product','instances') { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'gltf/assets/camera.glb') -Destination . -Force }
    if ($Example -eq 'rigs') { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'rigs/puppet.gltf') -Destination . -Force }
    if ($Example -eq 'assets') { New-Item -ItemType Directory -Force -Path 'assets' | Out-Null }
    blood run --offline --frozen
    if ($LASTEXITCODE) { throw "Could not export $Example" }
    Get-Item -LiteralPath 'scene.html'
} finally {
    Pop-Location
}
