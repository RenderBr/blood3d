# Scene editing benchmark

Milestone 4 evaluates five small scene edits under two conditions. Each attempt starts from the same [fixture and prompt](../bench/agents/tasks.mjs) for its task. [Graders](../bench/agents/grade.mjs) and [reference fixes](../bench/agents/controls.mjs) stay outside the agent workspaces.

## First run · 2027-01-01

| Task | Source + color preview | Full feedback |
| --- | ---: | ---: |
| Build the two-color pedestal | 3/3 | 3/3 |
| Repair the embedded sphere | 3/3 | 3/3 |
| Reveal the hidden sphere | 3/3 | 3/3 |
| Frame the nested group | 1/3 | 3/3 |
| Recolor one similar object | 3/3 | 3/3 |
| **Total** | **13/15** | **15/15** |

All 30 responses compiled. The only failures were `frame-preview-1` and `frame-preview-2`. Their tightest projected portrait margins were 7.55% and 4.75%, below the required 10%. Both passed landscape. All three full attempts used the framing helper and passed both views. The sample is small and uses one fixture per task. The results cannot establish a general advantage or isolate which part of the feedback mattered.

| Recorded usage | Preview | Full |
| --- | ---: | ---: |
| Input tokens including cached | 310,435 | 319,539 |
| Cached input tokens | 83,456 | 51,200 |
| Output tokens | 2,981 | 2,847 |
| Summed Codex process time | 156.66 s | 148.19 s |
| Agent-initiated tool calls | 0 | 0 |
| Failed builds | 0 | 0 |

Codex CLI 0.172.0 ran gpt-6.3-astra at low reasoning effort, one submission per attempt, 120 seconds per process. Up to three processes ran concurrently. Token counts include CLI context. The time totals exclude the independent builds and grading. The Windows run used Node 24.1.0, Blood 0.0.30, LLD 22.1.8, Playwright 1.66.1 and Chromium 161.0.8219.4.

## Protocol

1. Build each starter in Wasm. Capture the home view at 640 × 480, or both 960 × 480 and 480 × 960 for framing.
2. Start 30 separate ephemeral, read-only Codex sessions. Each has its own temporary folder containing the starter, response schema and color PNGs. Give both groups the same task, source, short syntax primer and color images.
3. For full feedback, also supply the project helper reference, resolved geometry, validation diagnostics, measurements and per-mesh ID counts. The harness supplies these up front. This measures one-shot use of tool output. It does not measure autonomous CLI discovery or iterative repair. Both groups have the same submission and time limits. Input lengths vary with the feedback.
4. Accept a declarative scene literal only. Reject agent tool calls and unsupported syntax. Build each accepted candidate for WebAssembly, capture it in Chromium and grade the result independently. Keep failed submissions. Do not retry failed attempts.
5. Require three distinct attempts per condition and task. The agent gate requires at least two full passes per task. The release check also requires passing deterministic tests, example checks and a clean Windows build.

The grader checks world bounds, colors and rendered ID counts for the build. For contact it recomputes the vertical gap from world bounds and checks horizontal support and unchanged geometry. For occlusion it compares the original camera and target transform and requires positive pixel counts for both meshes after the edit. Framing uses all eight original world-bounds corners and both captured projection matrices. The selective edit allows just the requested color change apart from formatting.

## Reproduce

After [setup](guide.md#setup), run the local controls without spending model usage.

```powershell
npm run test:agents
npm test
.\tools\check-windows.ps1
```

The test suite rejects each unchanged starter and a deliberately flawed near miss, then accepts each reference fix. It also checks incomplete, duplicated and below-threshold results. All published examples must render geometry. The deliberately broken pedestal must still produce its expected support diagnostic.

Run the Windows script from a clean Git working tree. It clones the current commit into a temporary directory, installs the locked dependencies and runs the suite, including native builds, Wasm builds and the still-life capture. It uses installed compiler and browser tools and may reuse their package caches. See the [release workflow](release.md) to replay a saved evaluation.

**The following command spends Codex usage on 30 submissions.** It requires an authenticated Codex CLI with the model declared in [agent.mjs](../bench/agents/agent.mjs).

```powershell
npm run benchmark:agents -- --live
```

Open `out/agents/<run>/index.html`. The report links the prompts, responses, inspections, captures and ID maps. Each image directory also contains a manifest with camera matrices and file hashes. The run records versions, token counts, timings, tool calls, build failures and assertions in `run.json`. Rebuild the HTML and `summary.json` from the saved results without making model calls.

```powershell
npm run report:agents -- out/agents/<run>
```

Keep the whole run folder together when archiving the evidence. Generated outputs are ignored by Git.
