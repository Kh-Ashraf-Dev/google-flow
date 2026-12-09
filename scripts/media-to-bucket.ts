// One-off: copies the media still on disk (DATA_DIR/media and its posters/) into the bucket,
// under the same names, so assets.file keeps working as the object key. Files already in the
// bucket with the same size are skipped, so it is safe to run again. Nothing on disk is deleted.
// With DATABASE_URL set it also stores each MP4's length (assets.seconds) while it has the bytes.
//
// On the Fly machine, once the bucket secrets are set:
//   fly ssh console -C "node --disable-warning=ExperimentalWarning scripts/media-to-bucket.ts"
// Add --dry-run to only list what would be copied.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { config } from '../server/config.ts'
import { mp4Seconds } from '../server/provider.ts'
import { bucketSize, mediaStore, putMedia } from '../server/storage.ts'

const dryRun = process.argv.includes('--dry-run')
if (!config.media.bucket) throw new Error('BUCKET_NAME is not set, so there is no bucket to copy into')

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
}

const root = join(config.dataDir, 'media')
const keys: string[] = []
for (const name of readdirSync(root)) {
  if (name === 'posters') keys.push(...readdirSync(join(root, name)).map((p) => `posters/${p}`))
  else if (statSync(join(root, name)).isFile()) keys.push(name)
}
const db = process.env.DATABASE_URL ? (await import('../server/db.ts')).db : null
// The app adds this column on start too; here so the script doesn't depend on that.
if (db && !dryRun) await db.exec('ALTER TABLE assets ADD COLUMN IF NOT EXISTS seconds DOUBLE PRECISION')
console.log(`${keys.length} files in ${root} → ${mediaStore}${dryRun ? ' (dry run)' : ''}`)

let copied = 0, skipped = 0, failed = 0, lengths = 0
const queue = [...keys]
async function worker() {
  for (let key = queue.shift(); key; key = queue.shift()) {
    try {
      const path = join(root, key)
      const size = statSync(path).size
      const mime = MIME[extname(key).toLowerCase()] ?? 'application/octet-stream'
      const clip = mime === 'video/mp4' && !key.startsWith('posters/')
      const inBucket = (await bucketSize(key)) === size
      if (inBucket && !(db && clip)) { skipped++; continue }
      const bytes = readFileSync(path)
      if (db && clip && !dryRun) {
        const seconds = mp4Seconds(bytes)
        if (seconds != null && await db.run('UPDATE assets SET seconds = ? WHERE file = ? AND seconds IS NULL', seconds, key)) lengths++
      }
      if (inBucket) { skipped++; continue }
      if (!dryRun) await putMedia(key, bytes, mime)
      copied++
      console.log(`${dryRun ? 'would copy' : 'copied'} ${key} (${(size / 1e6).toFixed(1)} MB)`)
    } catch (err) {
      failed++
      console.error(`FAILED ${key}: ${(err as Error).message}`)
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker))
console.log(`Done: ${copied} ${dryRun ? 'to copy' : 'copied'}, ${skipped} already there, ${failed} failed${db ? `, ${lengths} clip lengths stored` : ''}`)
process.exit(failed ? 1 : 0)
