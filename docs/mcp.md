# Use Blood3D from an MCP client

The local stdio server exposes ten tools through the Model Context Protocol. It uses the same scene compiler, reports, snapshots and WebGL2 renderer as the [CLI](cli.md). It is an optional development tool. The Blood package and exported browser scenes have no MCP or Node dependency.

## Connect a client

Complete [developer setup](guide.md#setup) in a trusted checkout. Set the absolute path to the CLI and a separate workspace in your client's MCP configuration. Use a workspace containing a copy of a scene, for example `practice/scene.blood` copied from [pedestal](../examples/pedestal/scene.blood). Keep the original fixture intact.

```json
{
  "mcpServers": {
    "blood3d": {
      "command": "node",
      "args": [
        "/absolute/path/to/blood3d/tools/cli.mjs",
        "mcp",
        "--workspace", "/absolute/path/to/my-scenes"
      ]
    }
  }
}
```

The client must pass a PATH containing Node and Blood. Allow several minutes for cold compiler runs. The server uses standard input and output for MCP only. Start a new process after changing permissions.

- With no flags, discover tools, query existing snapshot JSON and compare snapshots. You can also preview creation from a bundled template.
- Add `--trust` **only after reviewing the workspace and its scene code**. This permits compilation and execution of Blood. The compiler, its cache, browser, and the repository's generated runners under `out/` operate with your local account's permissions. Path checks on tool inputs do not sandbox executed code. Keep untrusted writers out of the workspace and checkout.
- Add `--write` to allow explicit saves. This does not grant compilation permission. Omit it for read-only inspection and dry runs. Read-only rendering returns inline PNGs. Saving a capture or snapshot creates a fresh directory inside the workspace.
- Give tools relative paths with forward slashes. Use `.` for the root scene. Absolute paths, parent traversal, links, junctions and aliased files are rejected. Discovery lists each tool's input schema, unsupported operations and active restrictions.

## Inspect and repair

With both flags enabled, call these tools in order. Every tool returns versioned JSON as structured content and text. For failed checks read `diagnostics` even when the client marks the call as an error.

| Tool | Arguments | What to verify |
| --- | --- | --- |
| `scene.inspect` | `{"folder":"practice","id":"ball"}` | Read the resolved object and source revision. Without an ID the default page has 50 objects. |
| `scene.validate` | `{"folder":"practice"}` | The signed gap is about −0.1 m. Supply `assertions` for an independent JSON check file. |
| `scene.query` | `{"folder":"practice","fields":["id","position"],"saveSnapshot":true}` | Keep the returned `snapshot.path` for comparison. |
| `scene.repair` | `{"folder":"practice","protect":["camera","pedestal"],"visible":["ball"]}` | Review the one-coordinate patch, evidence and before/after views. |
| `scene.repair` | Repeat those arguments with `"apply":true`, `"revision"` and `"proposal"` from the dry run. | Only the reviewed source change is authorized. An outdated revision or a different check set fails. |
| `scene.validate` | `{"folder":"practice"}` | Confirm support now passes. Repeat the dry run to check for `clean`. |
| `scene.render` | `{"folder":"practice","pose":"front","requireVisible":["ball","pedestal"],"save":true}` | Inspect both pixel counts and the returned manifest, ID map and PNG paths. |
| `scene.diff` | `{"before":"snapshot-A/scene.json","after":"snapshot-B/scene.json","protect":["pedestal"]}` | Repeat the query first and use the actual two snapshot paths. Check `protected_changed`. |

A [repair](repairs.md) edits the source. The returned patch records the original literal. Applying a repair changes the source revision, so overlays for the old source must be reviewed separately.

## Create, edit and profile

- `scene.create` accepts `{"folder":"sample","template":"framed"}`. Use `framed`, `shelf` or the intentionally broken `pedestal`. To create the directory repeat with `"apply":true,"revision":"absent"`. The parent must exist. Arbitrary code and overwrites are unsupported.
- `scene.edit` accepts `{"folder":"practice","edits":[{"id":"ball","field":"color","value":3367031}]}`. A preview returns pixel feedback. To save, repeat with `apply` set to true and both `revision` and `sessionRevision` from inspection. This writes `practice/blood3d-edits.json`, a [session overlay](session.md). Reopen with `node tools/cli.mjs session practice --file practice/blood3d-edits.json` from the workspace, substituting the absolute path to the CLI.
- `scene.query` with `{"folder":"practice","edited":true,"id":"ball","fields":["color","pixels"]}` reads the overlay. Source inspection, validation, rendering, profiling and snapshots use the original scene. To query a snapshot offline use `{"snapshot":"snapshot-A/scene.json","fields":["id","position"]}` with the returned path.
- [`scene.optimize`](optimizer.md) accepts `{"folder":"practice","fps":60,"max_error":0,"save":true}`. Review `optimization.choice.met` and the candidate rejection reasons. Pass the returned `plan_file` as `plan` to `scene.render` for a measured view. Omit it to restore the original.
- `scene.profile` accepts `{"folder":"practice","width":640,"height":480,"samples":30}`. It warms three frames and measures exact color draws at a fixed pose and time. CPU submission excludes readback. Synchronized time includes one pixel of blocking readback. Both report median and p95 milliseconds. No GPU timer is sampled, so `gpu_ms` is null.

Run `npm run test:mcp` to launch an SDK client against isolated workspaces and exercise discovery, permissions, CLI consistency, repair, rendering, editing and offline comparison.
