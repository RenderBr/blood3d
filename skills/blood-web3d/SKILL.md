---
name: blood-web3d
description: Author, diagnose and repair blood-web3d scene.blood files through the project's CLI. Use for placement, camera fitting, visibility checks and visual evidence in this renderer.
---

Work from the blood-web3d project root. Each scene folder has a single `scene.blood` with `namespace blood3d` and `pub fn scene() -> Scene`. Generated runners and captures live in `out/`. Keep persistent changes in the scene source. Only compile trusted scenes.

- Start with `node tools/cli.mjs inspect FOLDER --json`. Use `--id ID` for a single node. Bounds are world-space meters. Y points up. An object inside the frustum can still be hidden.
- Run `node tools/cli.mjs validate FOLDER --json`. Exit 1 identifies scene or assertion failures. Exit 2 indicates invocation, build or runtime errors. Read `measurements` for signed contact gaps, tolerance and horizontal support. Negative means penetration.
- Discover authoring syntax with `node tools/cli.mjs examples --json` or `node tools/cli.mjs describe TOPIC --json`. Place relationships in `Scene.placements`. Use `center_on` for horizontal alignment and `place_on` for vertical contact. Apply placements in dependency order. Preserve intended offsets, unrelated nodes and independent assertions. Prefer relationships when the reference may move or resize.
- To fit a mesh or group, set `framing: .Some(frame("id", 0.1))`. The margin reserves a fraction at each edge. Use `in_frame: [frame("id", 0.1)]` to assert the authored view.
- After editing, rerun validation and compare protected nodes with the original inspection. For visible pixels run `node tools/cli.mjs render FOLDER --pose front --out OUTPUT --require-visible ID --json`. Repeat the flag for multiple meshes and check a second pose if relevant. Give each capture its own output folder. Read `ids.json` and `manifest.json` next to the PNGs. Report actual measurements, failures and artifact paths.
