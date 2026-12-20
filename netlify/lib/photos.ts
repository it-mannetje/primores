import { getStore } from '@netlify/blobs';
import type { Context } from '@netlify/functions';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { ALLOWED_EXT } from './config.ts';

const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

export const contentTypeFor = (filename: string) =>
  CONTENT_TYPES[filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/** Site-wide Blobs stores are shared by all deploy contexts, so previews get their own store. */
export function photoStore(ctx: Context) {
  const c = ctx.deploy?.context ?? 'dev';
  return getStore(c === 'production' ? 'photos' : `photos-${c}`);
}

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

function validUpload(file: FormDataEntryValue | null): file is File {
  return file instanceof File && file.size > 0 && !!file.name && ALLOWED_EXT.has(extOf(file.name));
}

async function store(ctx: Context, filename: string, data: Buffer | ArrayBuffer) {
  const body = data instanceof Buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
  await photoStore(ctx).set(filename, body as ArrayBuffer, {
    metadata: { contentType: contentTypeFor(filename) },
  });
}

/** Event photo: auto-rotate from EXIF, fit within 1200x900. Returns the stored filename. */
export async function saveEventPhoto(ctx: Context, file: FormDataEntryValue | null): Promise<string | null> {
  if (!validUpload(file)) return null;
  let ext = extOf(file.name);
  // iOS sends JPEG data even for HEIC-named files; store as jpg
  if (ext === 'heic' || ext === 'heif') ext = 'jpg';
  const filename = `${randomUUID().replace(/-/g, '')}.${ext}`;
  const original = Buffer.from(await file.arrayBuffer());
  try {
    if (ext === 'gif') throw new Error('gif: stored unprocessed');
    const out = await sharp(original)
      .rotate()
      .resize(1200, 900, { fit: 'inside', withoutEnlargement: true })
      .toFormat(ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : (ext as 'png' | 'webp'), { quality: 85 })
      .toBuffer();
    await store(ctx, filename, out);
  } catch (err) {
    if (ext !== 'gif') console.error('Image processing failed, storing original:', err);
    await store(ctx, filename, original);
  }
  return filename;
}

/** Profile photo: square centre-crop, 300x300. */
export async function saveProfilePhoto(ctx: Context, personName: string, file: FormDataEntryValue | null): Promise<string | null> {
  if (!validUpload(file)) return null;
  let ext = extOf(file.name);
  if (ext === 'heic' || ext === 'heif') ext = 'jpg';
  const slug = personName.toLowerCase().replace(/[ -]/g, '_');
  const filename = `profile_${slug}.${ext}`;
  const original = Buffer.from(await file.arrayBuffer());
  try {
    if (ext === 'gif') throw new Error('gif: stored unprocessed');
    const out = await sharp(original)
      .rotate()
      .resize(300, 300, { fit: 'cover', position: 'centre' })
      .toFormat(ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : (ext as 'png' | 'webp'), { quality: 90 })
      .toBuffer();
    await store(ctx, filename, out);
  } catch (err) {
    if (ext !== 'gif') console.error('Profile image processing failed, storing original:', err);
    await store(ctx, filename, original);
  }
  return filename;
}

export async function deletePhoto(ctx: Context, filename: string | null | undefined) {
  if (filename) await photoStore(ctx).delete(filename);
}
