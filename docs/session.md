# Live scene editing

Start with a trusted local scene after [contributor setup](guide.md#setup). A session runs one Chromium page, an import-free Wasm scene and a tracked WebGL2 renderer. It accepts one JSON command per line on standard input and writes one JSON response per line. The first response lists the current revision, node IDs, camera pose, sample time and commit file. Omit `--headless` to see the canvas and use pointer picking, orbit, zoom and the ID view.

```powershell
node tools/cli.mjs session tests/fixtures/timeline --file out/shutter.json --headless
```

For a new file, send the following lines in order. The shutter first covers half the panel. The preview moves it aside and makes the panel unlit. The query returns the new pixel count. The first undo reverses the whole batch. The final rollback discards a temporary paint change and restores the committed shutter position.

```jsonl
{"op":"view","revision":0,"view":{"time":0.6,"selected":"panel","pose":[0,0,1]}}
{"op":"preview","revision":1,"edits":[{"id":"shutter","field":"position","value":[2,1,1]},{"id":"panel","field":"material","value":"unlit"}]}
{"op":"query","filter":{"id":"panel","fields":["pixels","position","material"]}}
{"op":"undo","revision":2}
{"op":"preview","revision":3,"edits":[{"id":"shutter","field":"position","value":[2,1,1]}]}
{"op":"commit","revision":4}
{"op":"preview","revision":5,"edits":[{"id":"panel","field":"color","value":16763904}]}
{"op":"rollback","revision":6}
{"op":"close"}
```

## Protocol

Every response includes `schema_version: 1`, `ok` and `revision`. Use the returned revision on the next mutation. Commands run serially. A stale revision, invalid target, failed scene validation or invalid value rejects the batch and preserves the current scene. Inspect `code`, `error` and optional Blood `diagnostics`. The scene must pass its authored support and framing checks.

| Operation | Behavior |
| --- | --- |
| `status` | List stable IDs, renderer state, view, dirty flag and source change flag. |
| `view` | Set any of `time` in seconds, `selected` as a node ID or null, and `pose` as yaw, pitch in radians and positive distance multiplier. |
| `query` | Read the current sample through the [compact query API](queries.md). Optional `filter` supports fields, visibility, hierarchy, proximity and paging. |
| `preview` | Apply absolute overrides to a fresh sample and draw. Duplicate fields use the last value. Send null to clear an existing override. |
| `undo` | Reverse one uncommitted preview. The history holds the latest 100 batches. |
| `rollback` | Discard all pending previews. Undo and rollback preserve the current view. |
| `commit` | Atomically save the overrides, source digest, view and new revision as JSON. Clear history. |
| `rebuild` | Explicitly compile a changed scene, try the active edits on a new page, then swap it in on success. Preserve time, pose and selection where possible. Clear undo history. |
| `close` | Dispose renderer resources and close the browser. EOF also closes the session. |

Preview and view operations report the update path, changed mesh count and timings. The default feedback includes the visible mesh count and selected pixel count. Set `feedback: false` to skip readback. If a readback fails after draw submission, `feedback_error` accompanies the accepted revision. Inspect `status` before retrying. During WebGL context loss edits fail until the renderer restores its resources.

### Supported overrides

- Set `position`, `rotation` or `scale` to a three-element vector. Transforms are local, in meters, radians and scale factors. Placement rules still run after the override.
- Set mesh `color` to an RGB24 integer or `material` to `"diffuse"` or `"unlit"`.
- Use the empty ID for scene lighting. Set `ambient` or `directional` to a nonnegative intensity, `toward_light` to a nonzero vector, or `background` to an RGB24 integer.

Blood's `resolve_edits` applies the compact override set before normal scene resolution. A transform-only change with a stable draw layout and camera sends changed matrices through the tracked instance stream. Lighting, material, camera or topology changes can replace GPU resources. At a fixed time, position-only batches on top-level meshes can update the translation columns directly when Blood confirms there are no placement, support or framing rules. The next query resolves the full report for accurate bounds. Parent transforms, scale, rotation, sampling a new time and clearing an override always go through Blood. The explicit clock calls `scene_at(time)` when present. Use `view` to step through animation. Mouse navigation changes the local view without creating edit revisions.

## Persistence and source edits

The scene source stays intact. Reopen the same folder and `--file` to replay a commit. Without a path the tool uses a per-folder file under disposable `out/sessions/`. Use a separate persistent JSON path to keep work. A second writer that changed the file causes a commit conflict. An interrupted commit can leave a sibling `.lock` file. Remove it only after checking no writer remains.

Edit `scene.blood` to change geometry, topology or code. A source change sets `rebuild_required`. Send `rebuild` with the current revision, then commit again to save the new digest. Unsupported fields also report `session.rebuild_required`. If an old override no longer binds, restore the source or clear that override before changing the source. A file from another source revision is rejected on startup. Keep the matching source or start a fresh override file. For programmatic use, import `openSession` from [tools/session.mjs](../tools/session.mjs), call `await session.request(command)` and always `await session.close()` in a finally block.

## Warm latency

Run `npm run test:session` for correctness. With Chrome installed, use `npm run benchmark:session` for the [four-box timeline](../tests/fixtures/timeline/scene.blood) and `node tests/test-session.mjs --benchmark --large` for the [10,000-vehicle scene](../tests/fixtures/queries/scene.blood). Each run moves **one independent mesh per edit**, excludes compilation and startup, warms 20 edits, then records 100 serial previews at 640 × 480. Find the raw measurements in `out/session-tests/latency.json` and `latency-large.json`.

Timing starts when the local API dequeues the command. Draw includes source checking, validation, Playwright transport, a tracked matrix update and draw submission. Feedback is cumulative and includes an ID draw, synchronous readback, visible mesh counting, selected pixel counting and a color redraw. These timings exclude full inspection queries and screen presentation.

Measured on a Ryzen 7 7840HS and Radeon 780M, Windows 10.0.26300, Chrome 159.0.8154.113, ANGLE D3D11.

| Scene | Measurement | Median | p95 | Proposed goal |
| --- | --- | ---: | ---: | ---: |
| Four boxes | Edit to draw | 5.86 ms | 8.15 ms | 16 ms |
| Four boxes | Edit to feedback | 16.45 ms | 21.17 ms | 100 ms |
| 10,000 vehicles | Edit to draw | 5.55 ms | 7.49 ms | 16 ms |
| 10,000 vehicles | Edit to feedback | 16.16 ms | 20.14 ms | 100 ms |

Both scenes met the two p95 goals in this run. Small differences between scenes can reflect scheduling noise. These measurements do not cover simultaneous changes to thousands of objects, other GPU backends or resource replacement.
