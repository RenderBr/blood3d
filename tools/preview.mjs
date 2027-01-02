import { serveSite } from './site.mjs'
const source = process.argv[2]
const route = source === '--depth' ? 'depth' : source === '--street' ? 'street' : ''
const { url } = await serveSite(Number(process.env.PORT || 4173), route ? undefined : source)
console.log('blood-web3d listening at ' + url + (route || (source ? 'viewer?scene=custom' : '')))
console.log('Trade Winds  ' + url + 'beach')
console.log('Golden Hour  ' + url + 'street')
console.log('Benchmarks   ' + url + 'benchmarks')
