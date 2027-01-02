# Compact scene queries and revision diffs

Use `query` to return just the objects and fields an editor needs. Run commands from the project root after [setup](guide.md#setup). A folder must contain a trusted `scene.blood`. A saved snapshot is data and can be queried without a compiler or browser.

## Find objects

```powershell
node tools/cli.mjs query examples/nested --hierarchy --fields id,parent --json
node tools/cli.mjs query examples/shelf --parent books --fields position,bounds --limit 2 --json
node tools/cli.mjs query tests/fixtures/queries --category vehicle --near 0,0.25,0 --radius 1 --fields id,distance,color --time 1 --json
```

Filters combine with AND. A missing ID gives an empty page. Use `inspect --id` when a missing object should instead fail.

| Flag | Meaning |
| --- | --- |
| `--id ID`, `--prefix TEXT` | Exact, case-sensitive ID or prefix |
| `--category NAME` | Set `category: "vehicle"` on a Blood `Node`. An empty category defaults to its lowercase shape. |
| `--parent ID`, `--roots` | Direct children or nodes without parents |
| `--near x,y,z --radius R` | World origin of the node within R meters of the point, inclusive. Omit the radius to request distances alone. |
| `--visibility visible`, `hidden`, `unknown` | One or more visible pixels, zero visible pixels, or unmeasured |
| `--hierarchy` | Include depth from the root, direct child count and total descendant count before filtering |
| `--fields a,b,c` | Return only these fields and the stable ID |
| `--offset N --limit K` | Skip N matches and return up to K. Default 0 and 50. Maximum page size 1,000. |

Rows default to `id,parent,category,shape,position`. Additional fields are `material,color,dimensions,local,world,bounds,pixels,visibility,depth,children,descendants,distance`. Position is world translation. Matrices are column-major. Color is an RGB24 integer. Distance requires `--near`.

Results use ascending ID order by UTF-16 code unit. Read `query.rows` and `query.page`. The page gives the total matches, offset, limit, returned count, whether any matches were omitted (`truncated`) and `next_offset` or null. Use the same snapshot for all pages of a changing scene.

## Capture one revision

```powershell
node tools/cli.mjs snapshot tests/fixtures/timeline --pixels --pose front --size 320x240 --time 0 --out out/shut.json --json
node tools/cli.mjs query out/shut.json --visibility hidden --fields id,pixels --json
node tools/cli.mjs snapshot tests/fixtures/timeline --pixels --pose front --size 320x240 --time 0.6 --out out/opening.json --json
node tools/cli.mjs diff out/shut.json out/opening.json --protect far --json
```

Choose a new filename for each snapshot. The CLI leaves existing files untouched. The [snapshot schema](schemas/snapshot-v1.json) records version, time in seconds, optional pixel view and the complete resolved object set. IDs must be unique and parents must be groups without cycles. Snapshots capture evaluated properties. They cannot reconstruct the original scene code, constraints or animation functions.

Scene queries and snapshots use `scene_at(t)` when available, defaulting to t = 0. Otherwise they use `scene()`. To get a full inspection of the same sample, pass the same `--time` to `inspect`.

Pixel queries use a single ID pass for the whole scene. Filtering by visible or hidden, requesting the pixels or visibility field, or adding `--pixels` triggers this pass. `--visibility unknown` can also select unmeasured rows. Only mesh IDs have pixels. Groups retain unknown visibility. Hidden includes offscreen and subpixel objects. Use [single-object diagnostics](diagnostics.md) to distinguish occlusion from clipping.

The response records `time` and `view`, which includes pose, width, height and the actual camera eye, view and projection matrices. Defaults are `home` at 640 × 480. Pass `--pose` and `--size` with a pixel query to change them. A saved view is fixed. Queries against snapshots without pixels cannot filter visible or hidden objects.

## Read a diff

The diff uses stable IDs. A rename appears as a removal and an addition. Read `diff.counts` and `diff.rows` for added, removed, reparented and modified objects. Changed fields include before and after values. Use `query` on either snapshot for full details.

- `edited` lists changes to the parent, category, authored local transform, geometry or material, including paint. The local matrix is sampled before placement rules. Animation can also change these values.
- `derived` identifies inherited world motion, other resolved motion such as placement, changed bounds and changed pixel counts. A child moving with a parent can have unchanged authored fields. Compare the two view and time records before interpreting pixel differences.
- Repeat `--protect ID` to check unrelated objects. `diff.protected_changed` covers every page, including removals and derived changes. A change exits 1, even when the affected row falls outside the current page. An unknown protected ID in both snapshots is an input error and exits 2.

## Response measurements

[The fixture](../tests/fixtures/queries/scene.blood) has 10,000 vehicles. Only the color of `car_5050` changes at one second. The [benchmark](../bench/queries.mjs) checks both live and saved queries against full inspection, then checks the stable-ID diff against independent before and after results.

| Task | Method | UTF-8 bytes | o200k_base tokens |
| --- | --- | ---: | ---: |
| Read IDs and colors within 1 m of (0, 0.25, 0) at t = 1 | Full inspection | 2,775,535 | 1,169,430 |
| Same five vehicles | Projected query | 347 | 122 |
| Find the changed object and both colors | Two full inspections | 5,551,069 | 2,338,860 |
| Same change | Two snapshot receipts and diff | 661 | 197 |
| Same change with saved snapshots | Diff alone | 428 | 129 |

Counts include the CLI JSON envelope and trailing newline. The benchmark uses fixed filenames `before.json` and `after.json` for the receipts. The full snapshot files remain on disk. These figures measure response size only. The host still resolves the full scene before projecting fields. Token counts use Python tiktoken 0.12.0 with o200k_base and no chat formatting.

Run `npm run test:queries` for the offline checks. For token measurements install `tiktoken==0.12.0` in your Python environment and run `npm run benchmark:queries`. The first tokenizer run may download its vocabulary. The benchmark writes raw responses and a summary under `out/queries/run-*/`. No model calls are made.
