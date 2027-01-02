import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildRunner, loadWasm } from '../tools/runner.mjs'

const wasm = loadWasm(buildRunner(null, 'math_probe'))
const length = wasm.math_probe(0, 0) >>> 0
const address = wasm.blood_alloc(length, 16) >>> 0
assert(address && wasm.math_probe(address, length) === length)
const samples = JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, address, length)))
wasm.blood_free(address, length)
const actual = new Map(samples.map(row => [row.name, row.data]))
assert.equal(actual.size, samples.length)

function compare(name, reference, tolerance = 1e-5) {
  const data = actual.get(name)
  assert(data, 'Missing math sample ' + name)
  actual.delete(name)
  assert.equal(data.length, reference.length)
  reference.forEach((value, i) => {
    assert(Math.abs(value - data[i]) <= tolerance, name + '[' + i + '] expected ' + value + ', got ' + data[i])
  })
}

const xyz = (x, y, z) => new THREE.Vector3(x, y, z)
const angles = [.31, -.57, 1.29]
const orders = ['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX']
for (const [i, order] of orders.entries()) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles, order))
  const t = xyz(.4, -1, .5)
  const s = xyz(-1, 2, 3)
  const m = new THREE.Matrix4().compose(t, q, s)
  compare('order' + i, m.elements)
  compare('inverse' + i, m.clone().invert().elements)
  m.decompose(t, q, s)
  const euler = new THREE.Euler().setFromQuaternion(q, order)
  compare('angles' + i, [euler.x, euler.y, euler.z])
  compare('scale' + i, s.toArray())
  compare('translation' + i, t.toArray())
  const end = new THREE.Quaternion().setFromAxisAngle(xyz(0, 1, 0), -.9)
  const mix = m.compose(t.lerp(xyz(0, 0, 0), .31), q.slerp(end, .31), s.lerp(xyz(1, 1, 1), .31))
  compare('mix' + i, mix.elements)
}
const rgb = hex => new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace)
compare('rgb', rgb(0x3366cc).lerp(rgb(0x88cc00), .37).toArray())

const parent = new THREE.Object3D()
parent.position.y = 1
parent.rotation.set(...angles, 'ZYX')
parent.scale.set(1, .5, 1.5)
const child = new THREE.Object3D()
child.position.x = 1
child.rotation.set(.2, -.7, .1, 'ZYX')
child.scale.set(.3, 1.2, .8)
parent.add(child)
parent.updateMatrixWorld()
const bounds = new THREE.Box3(xyz(-.5, -.5, -.5), xyz(.5, .5, .5)).applyMatrix4(child.matrixWorld)
compare('min', bounds.min.toArray())
compare('max', bounds.max.toArray())

function orient(camera) {
  camera.position.set(1, 2, 5)
  camera.lookAt(0, 1, 0)
  camera.updateMatrixWorld()
  return camera
}
function view(name, camera) {
  compare(name + '.view', camera.matrixWorldInverse.elements)
  compare(name + '.projection', camera.projectionMatrix.elements)
  compare(name + '.layers', [camera.layers.mask])
}
const near = .2, far = 51
const perspective = () => orient(new THREE.PerspectiveCamera(60, 4 / 3, near, far))
const cameras = new THREE.ArrayCamera([
  perspective(), orient(new THREE.OrthographicCamera(-3.5, 4.5, 3.5, -1.3, near, far))
])
for (const [i, camera] of cameras.cameras.entries()) {
  const name = i ? 'ortho' : 'perspective'
  camera.layers.enable(2)
  camera.zoom = 1.23
  camera.setViewOffset(900, 500, 83, 35, 640, 400)
  camera.viewport = new THREE.Vector4(32 + 640 * i, 20, 640, 400)
  view(name, camera)
  const { x, y, width, height } = camera.viewport
  const p = xyz(1, 0, 0).applyMatrix4(child.matrixWorld).project(camera)
  compare(name + '.screen', [x + (1 + p.x) * width / 2, y + (1 - p.y) * height / 2, p.z], .001)
  const unprojected = xyz(2 * (350 - x) / width - 1, 1 - 2 * (101 - y) / height, .7).unproject(camera)
  compare(name + '.world', unprojected.toArray(), .0001)
  const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const frustum = new THREE.Frustum().setFromProjectionMatrix(clip)
  compare(name + '.hits', [bounds, bounds.clone().translate(xyz(75, 0, 0))].map(b => +frustum.intersectsBox(b)))
}

const center = perspective()
center.focus = 6
center.zoom = 1.25
center.updateProjectionMatrix()
const stereo = new THREE.StereoCamera()
stereo.update(center)
for (const [i, camera] of [stereo.cameraL, stereo.cameraR].entries()) {
  camera.updateMatrixWorld()
  view('stereo' + i, camera)
}
const cube = new THREE.CubeCamera(near, far, null)
cube.position.copy(center.position)
cube.coordinateSystem = THREE.WebGLCoordinateSystem
cube.updateCoordinateSystem()
cube.updateMatrixWorld()
cube.children.forEach((camera, i) => view('cube' + i, camera))
assert.equal(actual.size, 0)
console.log(samples.length + ' Wasm math and camera samples matched Three.js r' + THREE.REVISION)
