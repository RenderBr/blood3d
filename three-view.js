import * as THREE from './three.module.js'
import { rgb, context, vertexShader, fragmentShader } from './world.js'

export function reference(canvas, world, draws) {
  const gl = context(canvas, world.surface?.antialias)
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: false })
  renderer.setSize(canvas.width, canvas.height, false)
  renderer.sortObjects = false
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace
  const camera = new THREE.PerspectiveCamera()
  camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false
  const scene = new THREE.Scene()
  const light = world.scene.lighting
  const clear = new THREE.Color(...rgb(light.background))
  renderer.setClearColor(clear, 1)
  const meshes = new Map()
  for (const [name, data] of world.geometry) {
    const g = new THREE.BufferGeometry()
    const buffer = new THREE.InterleavedBuffer(data.vertices, world.surface?.stride ?? 6)
    for (const [name, offset, size] of world.surface?.attributes ?? [['position', 0, 3], ['normal', 3, 3]]) {
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, offset))
    }
    g.setIndex(new THREE.BufferAttribute(data.indices, 1))
    meshes.set(name, g)
  }
  const materials = new Map()
  const surface = world.surface?.three(THREE)
  for (const d of draws) {
    const key = d.color.join(',') + d.unlit
    if (!materials.has(key)) {
      materials.set(key, new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: world.surface?.vertexShader ?? vertexShader,
        fragmentShader: world.surface?.fragmentShader ?? fragmentShader, side: THREE.DoubleSide,
        uniforms: {
          towardLight: { value: light.toward_light }, intensity: { value: [light.ambient, light.directional] },
          tint: { value: d.color }, unlit: { value: d.unlit }, ...surface?.uniforms
        }
      }))
    }
    const obj = new THREE.Mesh(meshes.get(d.shape), materials.get(key))
    obj.matrixAutoUpdate = obj.matrixWorldAutoUpdate = obj.frustumCulled = false
    obj.matrixWorld.fromArray(d.matrix)
    scene.add(obj)
  }
  let idPass = false
  let width = canvas.width, height = canvas.height
  function draw(c, ids = false) {
    if (width !== canvas.width || height !== canvas.height) {
      width = canvas.width
      height = canvas.height
      renderer.setSize(width, height, false)
    }
    if (idPass !== ids) {
      idPass = ids
      renderer.setClearColor(ids ? 0 : clear, 1)
      scene.children.forEach((mesh, i) => {
        const d = draws[i]
        if (!mesh.userData.surface) {
          mesh.userData.surface = mesh.material
          const flat = mesh.material.clone()
          flat.uniforms.tint.value = d.idColor
          flat.uniforms.unlit.value = true
          mesh.userData.idMaterial = flat
        }
        mesh.material = ids ? mesh.userData.idMaterial : mesh.userData.surface
      })
    }
    camera.matrixWorldInverse.fromArray(c.view)
    camera.matrixWorld.copy(camera.matrixWorldInverse).invert()
    camera.projectionMatrix.fromArray(c.projection)
    surface?.update(c)
    renderer.render(scene, camera)
  }
  return { gl, draw, meshCount: meshes.size, stats: renderer.info.render, dispose() {
    surface?.dispose()
    for (const mesh of scene.children) mesh.userData.idMaterial?.dispose()
    for (const g of meshes.values()) g.dispose()
    for (const m of materials.values()) m.dispose()
    renderer.resetState()
    renderer.dispose()
  } }
}

export function depthRenderer(canvas, xyz, colors) {
  const gl = context(canvas)
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: false })
  renderer.setSize(canvas.width, canvas.height, false)
  renderer.sortObjects = false
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace
  renderer.setClearColor(new THREE.Color(...colors[2]))
  const camera = new THREE.Camera()
  const scene = new THREE.Scene()
  const triangles = [0, 1].map(i => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(xyz.subarray(i*9, i*9+9), 3))
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthFunc: THREE.LessDepth,
      uniforms: { tint: { value: colors[i] } },
      vertexShader: 'in vec3 position; void main(){ gl_Position = vec4(position,1.0); }',
      fragmentShader: 'precision highp float; uniform vec3 tint; out vec4 pixel; void main(){ pixel = vec4(tint,1.0); }'
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    return mesh
  })
  return {
    draw(nearFirst, depth) {
      scene.clear()
      for (const triangle of triangles) triangle.material.depthTest = depth
      const first = nearFirst ? 0 : 1
      scene.add(triangles[first], triangles[1-first])
      renderer.render(scene, camera)
    },
    dispose() {
      for (const m of triangles) {
        m.geometry.dispose()
        m.material.dispose()
      }
      renderer.resetState()
      renderer.dispose()
    }
  }
}
