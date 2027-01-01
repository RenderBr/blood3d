const scene = body => `namespace blood3d

pub fn scene() -> Scene {
    Scene {
${body}
    }
}
`

export const tasks = {
  build: {
    prompt: 'Replace the placeholder with exactly two nodes. Make a blue (#3164de) box named plinth, size (2.4, 0.8, 1.6), centered at (0, 0.4, 0). Rest an orange (#ff8032) sphere named globe, radius 0.45, centered on top. Both must be visible.',
    source: scene(`        nodes: [Node { id: "placeholder", shape: .Box }]`)
  },
  repair: {
    prompt: 'The pearl is embedded in the stand. Rest it on top within 1 mm, keeping its horizontal position and the support rule. Preserve the stand and both mesh properties.',
    source: scene(`        nodes: [
            Node { id: "pearl", shape: .Sphere, radius: 0.43, color: 0xffecac,
                   position: math.Vec3.new(0.35, 1.38, -0.12) },
            Node { id: "stand", shape: .Box, size: math.Vec3.new(2.4, 1.16, 1.6), color: 0x9965e6,
                   position: math.Vec3.new(0.0, 0.58, 0.0) }
        ]
        supports: [Support { object: "pearl", support: "stand" }]`)
  },
  reveal: {
    prompt: 'Reveal the hidden ember in the home view by translating only the panel. Both meshes must remain visible. Preserve the camera and the ember.',
    source: scene(`        nodes: [
            Node { id: "ember", shape: .Sphere, radius: 0.54, color: 0xff6835,
                   position: math.Vec3.new(0.0, 1.0, 0.0) },
            Node { id: "panel", shape: .Box, size: math.Vec3.new(1.5, 1.5, 0.12), color: 0x3372ce,
                   position: math.Vec3.new(0.0, 1.0, 1.0) }
        ]`)
  },
  frame: {
    prompt: 'Frame the entire nested rig with at least 10% margin on every edge in both 960x480 and 480x960 home views. Keep the nodes and hierarchy unchanged. You may change camera settings or add scene-level framing.',
    source: scene(`        camera: Camera { eye: math.Vec3.new(3.0, 2.0, 6.0) }
        nodes: [
            Node { id: "rig", position: math.Vec3.new(7.0, 1.0, -2.0) },
            Node { id: "arm", parent: "rig", rotation: math.Vec3.new(0.0, -0.6, 0.0) },
            Node { id: "rail", parent: "rig", shape: .Box, size: math.Vec3.new(3.2, 0.5, 1.3), color: 0x9776ff },
            Node { id: "tip", parent: "arm", shape: .Sphere, radius: 0.7,
                   position: math.Vec3.new(1.4, 1.0, 0.0), color: 0x4ddcc2 }
        ]`)
  },
  edit: {
    prompt: 'Change only the color literal of tile-10 to #ff3399. Leave all other source tokens unchanged.',
    source: scene(`        nodes: [
            Node { id: "tile-01", shape: .Box, color: 0x0088ee, position: math.Vec3.new(-0.8, 1.0, 0.0) },
            Node { id: "tile-10", shape: .Box, color: 0x0088ee, position: math.Vec3.new(0.8, 1.0, 0.0) }
        ]`)
  }
}
