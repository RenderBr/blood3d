const topics = [
  ['place_on', 'place_on("ball", "pedestal")', 'In Scene.placements, move only world Y until the bottom of the first bounds rests on the second. The base must be an axis-aligned box or plane.', 'pedestal-fixed'],
  ['center_on', 'center_on("orb", "base")', 'In Scene.placements, align bounds centers along world X and Z. Keeps height. Place groups or meshes in separate subtrees. Operations run in order.', 'framed'],
  ['frame', 'framing: .Some(frame("assembly", 0.1))', 'Fit the target bounds with a 10% inset on every edge. Preserve view direction and field of view. Margin must be in [0, 0.5).', 'framed'],
  ['in_frame', 'in_frame: [frame("assembly", 0.1)]', 'Assert all eight bounds corners are inside the authored view and depth range. This does not check occlusion.', 'framed'],
  ['support', 'supports: [Support { object: "ball", support: "pedestal" }]', 'Validate vertical contact within 0.001 m by default and check the center over the support in XZ. Negative gap means penetration.', 'pedestal'],
  ['visibility', 'render examples/framed --require-visible orb --require-visible base --json', 'Require one or more visible ID pixels per named mesh for this pose. Repeat the option for additional meshes.', 'framed'],
  ['orbit', 'preview examples/still-life', 'Drag or use arrow keys to orbit. Scroll to zoom. Switch renderers while keeping the pose and color or ID view.', 'still-life'],
  ['inspect', 'inspect examples/pedestal --id ball --json', 'Read resolved world bounds, camera and transforms. Visibility is unknown without rendering.', 'pedestal'],
  ['validate', 'validate examples/pedestal-fixed --json', 'Run the structural, support and framing checks. Use measurements to confirm the signed gap and tolerance.', 'pedestal-fixed'],
  ['render', 'render examples/framed --pose quarter --size 640x480 --out out/framed --json', 'Capture color and object IDs. Read ids.json beside the PNG files to interpret the ID pass.', 'framed'],
  ['preview', 'preview examples/nested', 'Start a loopback viewer for a trusted scene. Stop and restart it after changing Blood source.', 'nested']
].map(([name, syntax, description, example]) => ({ name, syntax, description, example: 'examples/' + example }))

export function search(command, term) {
  const query = term.toLowerCase()
  if (command === 'describe') return topics.filter(t => t.name === query)
  return topics.filter(t => Object.values(t).join(' ').toLowerCase().includes(query))
}
