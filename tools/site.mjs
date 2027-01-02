import { fileURLToPath, pathToFileURL } from 'node:url'
import { showcaseRoutes } from './showcase.mjs'
import { serve } from './server.mjs'
import { buildRunner } from './runner.mjs'
import { renderReport,streetResult } from './report.mjs'

export function serveSite(port, scene) {
  const gallery = showcaseRoutes()
  if (scene) gallery.set('showcase/custom.wasm',pathToFileURL(buildRunner(scene,'report')))
  return serve(port, buildRunner(fileURLToPath(new URL('../examples/still-life',import.meta.url)),'report'), false, {
    gallery,
    beach: buildRunner(fileURLToPath(new URL('../bench/beach',import.meta.url)), 'report'),
    street: buildRunner(fileURLToPath(new URL('../bench/street',import.meta.url)), 'report'),
    streetResult, report: renderReport
  })
}
