const topics = [
  ['place_on', 'place_on("ball", "pedestal")', 'In Scene.placements, move only world Y until the bottom of the first bounds rests on the second. The base must be an axis-aligned box or plane.', 'pedestal-fixed'],
  ['center_on', 'center_on("orb", "base")', 'In Scene.placements, align bounds centers along world X and Z. Keeps height. Place groups or meshes in separate subtrees. Dependencies run first.', 'framed'],
  ['relative_to', 'relative_to("finial", "red", .Right, 0.1)', 'Set a world-space gap in meters between opposite bounds faces. Choose .Left, .Right, .Above, .Below, .Front or .Behind.', 'shelf'],
  ['align_edge', 'align_edge("red", "shelf", .Front)', 'Match the same bounds edge on two objects along a world axis. Front is positive Z.', 'shelf'],
  ['face_target', 'face_target("bird", "finial")', 'Aim local +Z from the object origin at the center of the target bounds.', 'shelf'],
  ['distribute', 'distribute(["red", "blue", "gold"], "shelf", .X, 0.12)', 'Keep the given order, inset the outer faces in meters and equalize gaps along .X, .Y or .Z.', 'shelf'],
  ['frame', 'framing: .Some(frame("assembly", 0.1))', 'Fit the target bounds with a 10% inset on every edge. Preserve view direction and field of view. Margin must be in [0, 0.5).', 'framed'],
  ['in_frame', 'in_frame: [frame("assembly", 0.1)]', 'Assert all eight bounds corners are inside the authored view and depth range. This does not check occlusion.', 'framed'],
  ['support', 'supports: [Support { object: "ball", support: "pedestal" }]', 'Validate vertical contact within 0.001 m by default and check the center over the support in XZ. Negative gap means penetration.', 'pedestal'],
  ['coverage', 'inspect examples/shelf --id red --visibility --size 480x960 --pose quarter --json', 'Measure target-only pixels, visible fraction, clipping and the IDs blocking a mesh. Set --time in seconds for a scene_at timeline.', 'shelf'],
  ['passes', 'render examples/shelf --id red --passes color,id,depth,normal,material,shadow,motion --pose quarter --previous-pose front --json', 'Save diagnostic PNGs. Use the manifest for the camera, material codes and motion pair.', 'shelf'],
  ['visibility', 'render examples/framed --require-visible orb --require-visible base --json', 'Require one or more visible ID pixels per named mesh for this pose. Repeat the option for additional meshes.', 'framed'],
  ['orbit', 'preview examples/still-life', 'Drag or use arrow keys to orbit. Scroll to zoom. Switch renderers while keeping the pose and color or ID view.', 'still-life'],
  ['inspect', 'inspect examples/pedestal --id ball --json', 'Read resolved world bounds, camera and transforms. Visibility is unknown without rendering.', 'pedestal'],
  ['session', 'session examples/shelf --headless --file out/shelf-edits.json', 'Send one JSON command per line. Use the current revision with preview, view, undo, rollback or commit. Query the live result with {"op":"query","filter":{"id":"red"}}. Commit saves a separate override file.', 'shelf'],
  ['query', 'query examples/shelf --prefix b --fields id,position,color --limit 10 --json', 'Request selected fields by ID, category, parent, distance or pixel visibility. Use --hierarchy for child counts and depth. Page with --offset.', 'shelf'],
  ['snapshot', 'snapshot examples/shelf --out out/shelf.json --json', 'Save a versioned snapshot for offline queries and diffs. Add --pixels to record the view and pixel counts.', 'shelf'],
  ['diff', 'diff out/before.json out/after.json --protect shelf --json', 'Compare two saved revisions by ID. Distinguish authored edits from inherited changes. Repeat --protect to fail on unintended edits.', 'shelf'],
  ['validate', 'validate examples/pedestal-fixed --json', 'Run the structural, support and framing checks. Use measurements to confirm the signed gap and tolerance.', 'pedestal-fixed'],
  ['assertions', 'validate examples/framed --assert examples/framed/checks.json --json', 'Check visibility, coverage, contact, containment, separation and forbidden intersections at fixed times, poses and sizes. See docs/assertions.md.', 'framed'],
  ['render', 'render examples/framed --pose quarter --size 640x480 --out out/framed --json', 'Capture color and object IDs. Read ids.json beside the PNG files to interpret the ID pass.', 'framed'],
  ['preview', 'preview examples/nested', 'Start a loopback viewer for a trusted scene. Stop and restart it after changing Blood source.', 'nested']
].map(([name, syntax, description, example]) => ({ name, syntax, description, example: 'examples/' + example }))

export function search(command, term) {
  const query = term.toLowerCase()
  if (command === 'describe') return topics.filter(t => t.name === query)
  return topics.filter(t => Object.values(t).join(' ').toLowerCase().includes(query))
}
