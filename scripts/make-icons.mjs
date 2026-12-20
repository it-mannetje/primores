// Generates the app icons from the logo:  node scripts/make-icons.mjs
// Writes public/static/img/icon-192.png, icon-512.png, icon-maskable-512.png and apple-touch-icon.png.
import sharp from 'sharp';

const LOGO = 'public/static/img/logo.png';
const BG = { r: 245, g: 242, b: 237, alpha: 1 }; // the site's background colour (#f5f2ed)

async function icon(size, badgeRatio, out) {
  const badge = await sharp(LOGO)
    .resize(Math.round(size * badgeRatio), Math.round(size * badgeRatio), { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: badge, gravity: 'centre' }])
    .png()
    .toFile(out);
  console.log('wrote', out);
}

await icon(192, 0.92, 'public/static/img/icon-192.png');
await icon(512, 0.92, 'public/static/img/icon-512.png');
// Maskable icons are cropped to a circle/squircle by the OS: keep the badge inside the central 70% "safe zone".
await icon(512, 0.68, 'public/static/img/icon-maskable-512.png');
await icon(180, 0.92, 'public/static/img/apple-touch-icon.png');
