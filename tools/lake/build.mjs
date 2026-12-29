import { renameSync, writeFileSync } from 'node:fs'
import { buildLakeImage } from '../runners/images.mjs'

const image = buildLakeImage()
const output = new URL('../../.lake-image.local', import.meta.url)
const pending = new URL('.lake-' + process.pid + '.local', output)
writeFileSync(pending, image + '\n', { mode: 0o600, flag: 'wx' })
renameSync(pending, output)
console.log('Image DuckLake disponible dans .lake-image.local')
