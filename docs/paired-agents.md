# Blood3D and Three.js agent comparison

This benchmark tests whether an agent can edit a scene correctly under a fixed budget. It measures a constrained authoring workflow, including the render and inspection tools. It cannot establish general programming ability or GPU speed. The [earlier 30 trials](agent-benchmark.md) compared feedback settings inside Blood3D.

## Run without model usage

After [setup](guide.md#setup), use the default dry run to see the plan, example cost and model limits. The test command runs locally with the installed compilers and browser.

```powershell
npm run benchmark:paired
npm run test:paired
```

The dry run schedules 120 trials with up to 240 submissions. Set `PAIRED_INPUT_USD` and `PAIRED_OUTPUT_USD` to your effective USD per million tokens. Defaults of $2 and $10 are example rates only. At 12,000 input and 2,000 output tokens per submission the example projects $10.56 if every slot is used. The calculation ignores caching, retries by the provider and subscription terms. Token checks happen **after** a response and cannot cap spend.

## Tasks and controls

[Fixtures](../bench/paired/fixtures.mjs) contain a development case and two evaluation variants per task. Hold the evaluation inputs out of prompt tuning. Variant IDs, answers and grading code stay outside agent workspaces. Fixtures are public and reproducible, so prior exposure is possible.

| Task | Requirement | Independent check |
| --- | --- | --- |
| Furnish a room | Add a bench, back, table and lamp | Exact object set, centers, extents and colors |
| Repair animation | Make a bead cross a track in two seconds | Check all properties at 0, 0.5, 1 and 2 seconds |
| Match a PNG | Reconstruct a tower, step and orb arrangement | Check the 0.5 m grid solution and require blind visual approval |
| Edit one object | Repaint one of seven similar caps | Compare all IDs, colors, shapes, sizes and positions |
| Optimize a scene | Keep 48 tiles intact while cutting draw calls | Require at most two draws from the renderer and unchanged objects |

An agent submits a comma-separated fragment of Blood `Node` literals or Three.js geometry calls using a fixed `mesh` helper. Both support boxes, spheres, RGB24 colors, centers and linear X motion. The parser normalizes numbers and whitespace and rejects unknown forms, duplicate IDs and arbitrary code. This limits syntax and build errors to the supported dialects. Blood compiles a generated `scene_at` to WebAssembly. The Three.js adapter constructs r188 meshes from the parsed data. Both hosts instance consecutive runs of the same primitive in author order. Blood's sorted inspection report is mapped back to that order for drawing.

The [renderer adapters](../bench/paired/observe.mjs) use unlit colors, a 384 × 288 viewport, a 42° vertical field of view, eye (3, 4, 8) and target (0, 1, 0). All static frames use t = 0. Both arms use the same Three.js-generated target PNG. The [grader](../bench/paired/grade.mjs) compares resolved properties and draw counts with numeric targets independent of either engine. Geometry tolerance is 0.0001 m. Blank images fail. A changed, missing or extra ID counts at most once per trial for unintended changes. An incorrect value for a requested property fails the task separately.

The offline test verifies incorrect starters, correct solutions, near misses, timeout accounting, review handling and simulated tool feedback. It also renders all five development tasks before and after repair in both engines. Look in `out/paired-controls/0/<task>/<start or target>/<engine>/` for frames and PNGs. Run `node bench/paired/test.mjs --evaluation` to render both evaluation variants with the built-in starters and reference solutions. This writes per-task draw calls and coverage to `out/paired-controls/evaluation.json`. These are deterministic controls, separate from model scores.

## Live protocol

**Only the following command spends model usage.** It requires a clean Git checkout, an authenticated Codex CLI and the exact versions checked by the [runner](../bench/paired/run.mjs).

```powershell
node bench/paired/run.mjs --live
```

- Each run pins Blood3D to the clean Git revision and records a source and fixture digest. Use Node 24.1.0, Blood 0.0.30, Three.js 0.188.0, Playwright 1.66.1, Chromium 161.0.8219.4 with SwiftShader and Codex CLI 0.172.0. Model alias `gpt-6.3-astra` uses low reasoning effort. Provider-side changes to that alias remain possible.
- Shuffle the complete design with seed 3701. Each task has two variants, two engines, two feedback modes and three repetitions. Run serially. Each submission gets a new ephemeral read-only process, fresh temporary directory, the prompt and any assigned images. Shell and search are disabled. Any reported tool invocation disqualifies the submission.
- One-shot trials submit once. Iterative trials get up to two repairs with the last submitted source, build errors or rendered PNGs and object measurements. The harness stops on success. Each render uses a fresh browser context. Compilers and installed package caches may be warm. Time to first valid render includes model response, compilation and capture. It measures this workflow on the recorded machine.
- Each trial gets 240 seconds, 60,000 input tokens including cached tokens and 15,000 output tokens across all submissions. A model process receives the remaining time. An in-progress build may finish late and is then scored as a timeout. Failed, timed-out and missing trials stay in the denominator.

## Review and reproduce the report

Give reviewers only the `blind/` folder inside `out/paired/<run>/`. Each random ID pairs a target with an anonymous candidate. Mark `true` in `votes.json` when the same shapes, relative positions, contacts and colors are visible without extra objects. Ignore edge aliasing. Mark `false` for a mismatch and keep `null` for pending review. Copy the votes back and run the following offline command.

```powershell
node bench/paired/run.mjs --report out/paired/<run>
```

Archive the manifest, `trials.json`, five per-task JSON files, `summary.json`, prompts, answers, captures and votes together. Review raw errors for local paths before sharing. Reproduce the setup by checking out the manifest revision and installing the locked dependencies. The report groups results by task, mode and engine. First-build success means the first submission produced valid nonblank frames. Completion requires all automatic checks and, for image matching, a positive vote. Pending reviews remain visible. Timing, token counts, repair counts and unintended changes include sample size, mean, median, range and population standard deviation. Missing measurements are excluded from distributions.

## Proposed goal

Improve iterative task completion while reducing repairs and unintended changes at equal budgets. Compare modes separately and show variation across variants and repetitions. No cross-engine agent scores have been recorded.
