import { serve } from './server.mjs'
import { buildRunner } from './runner.mjs'
const source = process.argv[2] || 'examples/still-life'
const { url } = await serve(Number(process.env.PORT || 4173), source === '--depth' ? undefined : buildRunner(source, 'report'))
console.log('blood-web3d listening at ' + url)
