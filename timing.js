// Shared WebGL measurements. A synchronized sample includes the pixel readback.
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function timingStats(data) {
  const sorted = data.toSorted((a,b) => a-b)
  return { median: sorted[Math.floor(data.length/2)], p95: sorted[Math.ceil(.95 * data.length)-1], samples: data }
}

export function timer(engine) {
  const gl = engine.gl
  const pixel = new Uint8Array(4)
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const pending = [], submitted = [], completed = [], gpu = []
  const sync = () => gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  function sample(c, record) {
    const q = record && ext ? gl.createQuery() : null
    if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
    const start = performance.now()
    engine.draw(c)
    const sent = performance.now()
    if (q) gl.endQuery(ext.TIME_ELAPSED_EXT)
    sync()
    const end = performance.now()
    if (record) {
      submitted.push(sent - start)
      completed.push(end - start)
      if (q) pending.push(q)
    }
  }
  async function finish() {
    const deadline = performance.now() + 3000
    while (pending.length && !gl.getQueryParameter(pending.at(-1), gl.QUERY_RESULT_AVAILABLE) &&
           performance.now() < deadline) await sleep(10)
    const disjoint = ext && gl.getParameter(ext.GPU_DISJOINT_EXT)
    for (const q of pending) {
      if (!disjoint && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
        gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6)
      }
      gl.deleteQuery(q)
    }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('Invalid benchmark frame')
    return { submission_ms: timingStats(submitted), synchronized_ms: timingStats(completed),
      gpu_ms: gpu.length === submitted.length && gpu.every(x => x > 0) ? timingStats(gpu) : null,
      timerExtension: !!ext, disjoint: !!disjoint }
  }
  return { sample, finish }
}
