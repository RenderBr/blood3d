import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { serve } from './server.mjs'
import { buildRunner } from './runner.mjs'
import { poses } from '../web/world.js'

export function renderOptions(args) {
  const required = []
  const optional = new Set(['id','time','previous-time','previous-pose'])
  const seen = new Set()
  const opts = { pose: 'home', size: '640x480', passes: 'color,id', out: 'out/frame' }
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2)
    const value = args[i+1]
    if (args[i] === '--require-visible' && value && !value.startsWith('--')) {
      required.push(value)
      continue
    }
    if (!args[i].startsWith('--') || (!Object.hasOwn(opts,key) && !optional.has(key)) ||
        !value || value.startsWith('--') || seen.has(key)) return null
    seen.add(key)
    opts[key] = value
  }
  if (!Object.hasOwn(poses, opts.pose) || !/^\d+x\d+$/.test(opts.size)) return null
  const [width, height] = opts.size.split('x').map(Number)
  if (Math.min(width, height) < 1 || Math.max(width, height) > 4096) return null
  const passes = opts.passes.split(',')
  const supported = ['color','id','normal','depth','material','shadow','motion']
  if (new Set(passes).size !== passes.length || !passes.every(p => supported.includes(p))) return null
  if (!passes.includes('motion') && (opts['previous-time'] || opts['previous-pose'])) return null
  const time = Number(opts.time ?? 0)
  const previousTime = Number(opts['previous-time'] ?? Math.max(0,time-1/60))
  const previousPose = opts['previous-pose'] ?? opts.pose
  if (![time,previousTime].every(t => Number.isFinite(Math.fround(t)) && t >= 0) ||
      previousTime > time || !Object.hasOwn(poses,previousPose)) return null
  return { width, height, passes, out: opts.out, pose: opts.pose, required,
    id: opts.id, time, previousTime, previousPose }
}

export async function openScene(browser, folder, interactive = false, defer = false) {
  const path = buildRunner(folder, 'report')
  const { server, url } = await serve(0, path)
  let page
  async function close() {
    await page?.close()
    server.close()
  }
  try {
    page = await browser.newPage({ viewport: { width: 1360, height: 940 } })
    await page.goto(url + (interactive ? '' : defer ? '?capture&defer' : '?capture'))
    await page.locator('body[data-frame]').waitFor({ timeout: 15000 })
    if (await page.locator('body').getAttribute('data-frame') === 'error') {
      throw new Error(await page.locator('#status').innerText())
    }
    return { page, close, path }
  } catch (error) {
    await close()
    throw error
  }
}

export async function capture(session, options, includeImages=false) {
  const { out, ...frame } = options
  const { images, map, metadata } = await session.page.evaluate(opts => window.captureFrame(opts), frame)
  const manifest = {
    schema_version: 1, compiler: 'blood 0.0.30', browser: session.page.context().browser().version(),
    wasmSHA256: createHash('sha256').update(await readFile(session.path)).digest('hex'),
    ...metadata, id_map: 'ids.json', images: {}
  }
  if (out == null) return includeImages ? { manifest, map, images } : { manifest, map }
  await mkdir(out, { recursive: true })
  for (const [name, url] of Object.entries(images)) {
    const data = Buffer.from(url.split(',')[1], 'base64')
    const file = name + '.png'
    await writeFile(join(out, file), data)
    manifest.images[name] = { file, sha256: createHash('sha256').update(data).digest('hex') }
  }
  await writeFile(join(out, 'ids.json'), JSON.stringify({ background: '#000000', objects: map }, null, 2) + '\n')
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  return { manifest, map }
}

export async function render(folder, options, includeImages=false) {
  const browser = await chromium.launch()
  try {
    const session = await openScene(browser, folder)
    try { return await capture(session, options, includeImages) }
    finally { await session.close() }
  } finally { await browser.close() }
}

export function captureDiagnostics(map,manifest,required) {
  const diagnostics=[...(manifest.capture_errors??[])]
  for (const id of required) {
    const row=map.find(o=>o.id===id)
    if (!row) {
      if (!diagnostics.some(d=>d.object===id)) diagnostics.push({code:'node.not_found',object:id,hint:'Choose an existing mesh ID.'})
    } else if (!row.pixels) diagnostics.push({code:'visibility.hidden',object:id,hint:'Check camera framing and occlusion in the ID pass.'})
  }
  return diagnostics
}
