// Where generated media lives. With BUCKET_NAME set it's an S3-compatible bucket (Tigris on Fly),
// so disk space doesn't limit generations and the app can run on more than one machine. Without
// it (local dev, mock mode) files stay on disk in config.dataDir/media, as before.
// Keys are the assets.file names (e.g. 123-0.mp4); a video's poster is posters/<file>.jpg.
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { config } from './config.ts'

const bucket = config.media.bucket
// Credentials and region come from the standard AWS_* variables that `fly storage create` sets.
const s3 = bucket ? new S3Client({
  endpoint: config.media.endpoint || undefined,
  region: config.media.region,
  forcePathStyle: config.media.forcePathStyle,
}) : null

const diskDir = join(config.dataDir, 'media')
if (!s3) mkdirSync(diskDir, { recursive: true })
const diskPath = (key: string) => join(diskDir, key)
// Cutover from the volume: while it's still mounted, a file not yet copied to the bucket
// (scripts/media-to-bucket.ts) is read from disk. Once the volume is gone this never matches.
const leftOnDisk = (key: string) => !!s3 && existsSync(diskPath(key))

export const mediaStore = s3 ? `bucket ${bucket}` : `disk ${diskDir}`

export const posterKey = (file: string) => `posters/${file}.jpg`

function missing(err: unknown) {
  const e = err as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.code === 'ENOENT' || e?.$metadata?.httpStatusCode === 404
}

export async function putMedia(key: string, bytes: Buffer, mime: string) {
  if (!s3) {
    mkdirSync(dirname(diskPath(key)), { recursive: true })
    writeFileSync(diskPath(key), bytes)
    return
  }
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: mime, ContentLength: bytes.length }))
}

// The whole file, or null if there is none.
export async function getMedia(key: string): Promise<Buffer | null> {
  try {
    if (!s3) return readFileSync(diskPath(key))
    const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    return Buffer.from(await out.Body!.transformToByteArray())
  } catch (err) {
    if (!missing(err)) throw err
    return leftOnDisk(key) ? readFileSync(diskPath(key)) : null
  }
}

export async function readMedia(key: string): Promise<Buffer> {
  const bytes = await getMedia(key)
  if (!bytes) throw new Error(`Media file ${key} is missing`)
  return bytes
}

// Size in bytes, or null if there is no such file.
export async function mediaSize(key: string): Promise<number | null> {
  if (!s3) {
    try { return statSync(diskPath(key)).size } catch (err) { if (missing(err)) return null; throw err }
  }
  return await bucketSize(key) ?? (leftOnDisk(key) ? statSync(diskPath(key)).size : null)
}

// Size of the copy in the bucket only, or null if it isn't there.
export async function bucketSize(key: string): Promise<number | null> {
  if (!s3) throw new Error('No bucket is set up (BUCKET_NAME)')
  try {
    const out = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return out.ContentLength ?? null
  } catch (err) {
    if (missing(err)) return null
    throw err
  }
}

// Bytes start..end (inclusive) as a web stream, for serving with Range support.
export async function mediaStream(key: string, start: number, end: number): Promise<ReadableStream> {
  if (!s3 || leftOnDisk(key)) return Readable.toWeb(createReadStream(diskPath(key), { start, end })) as ReadableStream
  const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=${start}-${end}` }))
  return out.Body!.transformToWebStream()
}

export async function deleteMedia(key: string) {
  if (s3) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
  // In the bucket, also any copy still on the old volume.
  rmSync(diskPath(key), { force: true })
}

// A path ffmpeg can read. On disk that's the file itself; from the bucket it's a copy in `dir`
// (a temp dir the caller removes).
export async function localMedia(key: string, dir: string): Promise<string> {
  if (!s3 || leftOnDisk(key)) return diskPath(key)
  const path = join(dir, `in-${key.replace(/[^\w.-]/g, '_')}`)
  writeFileSync(path, await readMedia(key))
  return path
}
