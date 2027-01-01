import { tasks } from './tasks.mjs'

export const solutions = {
  build: tasks.build.source.replace('Node { id: "placeholder", shape: .Box }',
    `Node { id: "plinth", shape: .Box, size: math.Vec3.new(2.4, 0.8, 1.6),
                       position: math.Vec3.new(0.0, 0.4, 0.0), color: 0x3164de },
                Node { id: "globe", shape: .Sphere, radius: 0.45, color: 0xff8032,
                       position: math.Vec3.new(0.0, 1.25, 0.0) }`),
  repair: tasks.repair.source.replace('supports:', 'placements: [place_on("pearl", "stand")]\n        supports:'),
  reveal: tasks.reveal.source.replace('0.0, 1.0, 1.0', '1.45, 1.0, 1.0'),
  frame: tasks.frame.source.replace('nodes:', 'framing: .Some(frame("rig", 0.1))\n        nodes:'),
  edit: tasks.edit.source.replace('"tile-10", shape: .Box, color: 0x0088ee', '"tile-10", shape: .Box, color: 0xff3399')
}
