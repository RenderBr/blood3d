# blood-web3d 0.1.3

## Choose a download

| File | Contents |
| --- | --- |
| `blood-web3d-0.1.3-demo.zip` | Prebuilt still life, Golden Hour and depth demos, both renderer choices, local server, licenses and notices |
| `blood-web3d-0.1.3-source.zip` | Versioned project source, examples, lockfiles, tests, skill and documentation |
| `release.json` | Git commit, tool versions, saved benchmark digest and replay results |
| `SHA256SUMS.txt` | SHA-256 digests of both archives and the manifest |

To build a standalone scene with Blood alone, follow the [quick start](../README.md#build-your-first-browser-scene). The optional demo ZIP includes a local server for comparing renderers.

Extract the demo ZIP, open its folder in a terminal and run `node start.mjs` with Node.js 20 or later. Open the printed address in a WebGL2 browser. Use the header to open Golden Hour, the depth test or the benchmark charts. Run a Golden Hour comparison to populate its charts in the current tab. Stop the server with Ctrl+C. The demo needs no compiler, npm install or network connection. Use HTTP to load the Wasm modules.

For the source ZIP, extract it and follow the [setup instructions](guide.md#setup). The package stays private in npm. This release distributes source and a prebuilt browser demo. The project uses the [MIT license](../LICENSE). The demo includes notices for Three.js and Blood.

## Check the downloads

Put the four files together and run this PowerShell check from their directory. It compares the local bytes with the supplied checksums. The checksums are unsigned.

```powershell
foreach ($line in Get-Content SHA256SUMS.txt) {
    $digest, $file = $line -split '  ', 2
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $digest) {
        throw "Checksum mismatch for $file"
    }
    Write-Host "Verified $file"
}
```

## Maintainer workflow

Use PowerShell 7, Git, the standard Windows Blood installation including its license files and the [build prerequisites](guide.md#setup). Start with a clean committed working tree. To check a clean Git clone without creating release artifacts, run `./tools/check-windows.ps1`.

For the release build, supply the path of the trusted saved [benchmark run](agent-benchmark.md) containing `run.json` and its scene folders. You can extract the original evidence ZIP into that directory. The following example uses the first run.

```powershell
./tools/check-windows.ps1 -AgentRun out/agents/2027-01-01T19-21-57-878Z
```

The script clones the current commit in a new temporary directory, compares the extracted source archive with every tracked file, installs dependencies and runs `npm test`. It rebuilds and grades the 30 saved responses locally, checks the two-of-three threshold per full-feedback task and requires the same assertions as the original run. It makes no new model calls. It then extracts the demo ZIP and tests the viewers, renderer switches and navigation to the benchmark charts in Chromium. The temporary checkout remains available for inspection.

Find the verified files under `out/releases/blood-web3d-0.1.3-<short-commit>/`. Keep the original benchmark evidence ZIP separately. Before publishing, confirm the intended repository and distribution channel, review the release notes and ensure any tag points to the commit in `release.json`. The script does not tag, push or publish.
