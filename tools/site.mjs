import { serve } from './server.mjs'
import { buildRunner } from './runner.mjs'
import { renderReport } from './report.mjs'

export function serveSite(port, scene = 'examples/still-life') {
  return serve(port, buildRunner(scene, 'report'), false, {
    street: buildRunner('bench/street', 'report'),
    report: renderReport
  })
}
