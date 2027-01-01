import { createRenderer, loadScene } from './renderer.js'
import { bindEngines } from './engines.js'

const controls = document.querySelector('fieldset')
const status = document.querySelector('output')
const canvas = document.querySelector('canvas')

function fail(error) {
  controls.disabled = true
  status.textContent = error.message
  status.dataset.state = 'error'
  document.body.dataset.frame = 'error'
}

canvas.addEventListener('webglcontextlost', () => fail(new Error('Graphics context lost. Reload the page.')))
try {
  const scene = await loadScene()
  let engine = createRenderer(canvas, scene)
  function update() {
    try {
      const nearFirst = document.querySelector('[name=order]:checked').value === 'near'
      const depth = document.querySelector('#depth').checked
      const result = engine.draw(nearFirst, depth)
      const { pixels } = result
      for (const [name, value] of Object.entries(pixels)) {
        const el = document.getElementById(name)
        el.textContent = value.toUpperCase()
        el.style.setProperty('--swatch', value)
      }
      const valid = new Set([pixels.near, pixels.far, pixels.background]).size === 3 &&
        pixels.overlap === (depth || !nearFirst ? pixels.near : pixels.far)
      status.dataset.state = !valid ? 'error' : depth ? 'pass' : 'off'
      status.textContent = !valid ? 'Unexpected pixel values' : depth ? 'Near triangle wins' :
        (nearFirst ? 'Far' : 'Near') + ' triangle drawn last'
      document.querySelector('#bits').textContent = result.depthBits + '-bit depth'
      document.body.dataset.frame = JSON.stringify(result)
    } catch (error) { fail(error) }
  }
  controls.disabled = false
  bindEngines(three => {
    engine.dispose()
    engine = createRenderer(canvas, scene, three)
    update()
  }, fail)
  window.addEventListener('pagehide', event => { if (!event.persisted) engine.dispose() })
  controls.addEventListener('change', update)
  update()
} catch (error) { fail(error) }
