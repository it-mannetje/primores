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

/** Shown to the visitor (flash message) when an upload can't be used. */
export class PhotoError extends Error {}

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

function validUpload(file: FormDataEntryValue | null): file is File {
  if (!(file instanceof File) || file.size === 0 || !file.name) return false; // no file chosen
  if (!ALLOWED_EXT.has(extOf(file.name))) {
    throw new PhotoError('Alleen JPG-, PNG-, GIF-, WebP- of HEIC-foto\'s zijn toegestaan.');
  }
  return true;
}

const UNREADABLE =
  'Deze foto kon niet worden gelezen. Probeer een JPG-, PNG- of WebP-bestand (HEIC werkt niet in elke browser).';

async function store(ctx: Context, filename: string, data: Buffer | ArrayBuffer) {
  const body = data instanceof Buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
  await photoStore(ctx).set(filename, body as ArrayBuffer, {
    metadata: { contentType: contentTypeFor(filename) },
  });
}

/**
 * Resizes/re-encodes an upload with sharp. GIFs are stored as-is (keeps animation).
 * Anything sharp can't read is rejected rather than stored, so Blobs only ever holds real images.
 */
async function processImage(file: File, ext: string, resize: sharp.ResizeOptions, quality: number): Promise<Buffer> {
  const original = Buffer.from(await file.arrayBuffer());
  if (ext === 'gif') return original;
  try {
    return await sharp(original)
      .rotate()
      .resize(resize)
      .toFormat(ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : (ext as 'png' | 'webp'), { quality })
      .toBuffer();
  } catch (err) {
    console.error('Image processing failed:', err);
    throw new PhotoError(UNREADABLE);
  }
}

/** iOS sends JPEG data even for HEIC-named files; those are stored as .jpg. */
const storedExt = (name: string) => {
  const ext = extOf(name);
  return ext === 'heic' || ext === 'heif' ? 'jpg' : ext;
};

/** Event photo: auto-rotate from EXIF, fit within 1200x900. Returns the stored filename. */
export async function saveEventPhoto(ctx: Context, file: FormDataEntryValue | null): Promise<string | null> {
  if (!validUpload(file)) return null;
  const ext = storedExt(file.name);
  const out = await processImage(file, ext, { width: 1200, height: 900, fit: 'inside', withoutEnlargement: true }, 85);
  const filename = `${randomUUID().replace(/-/g, '')}.${ext}`;
  await store(ctx, filename, out);
  return filename;
}

/** Profile photo: square centre-crop, 300x300. */
export async function saveProfilePhoto(ctx: Context, personName: string, file: FormDataEntryValue | null): Promise<string | null> {
  if (!validUpload(file)) return null;
  const ext = storedExt(file.name);
  const out = await processImage(file, ext, { width: 300, height: 300, fit: 'cover', position: 'centre' }, 90);
  const slug = personName.toLowerCase().replace(/[ -]/g, '_');
  const filename = `profile_${slug}.${ext}`;
  await store(ctx, filename, out);
  return filename;
}

export async function deletePhoto(ctx: Context, filename: string | null | undefined) {
  if (filename) await photoStore(ctx).delete(filename);
}
