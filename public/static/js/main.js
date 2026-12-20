/* Canon Primores — algemene JS */

// Flash berichten automatisch verbergen
document.querySelectorAll('.flash').forEach(el => {
  setTimeout(() => {
    el.style.transition = 'opacity .4s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 400);
  }, 4500);
});

// Foto's verkleinen in de browser vóór het uploaden: Netlify accepteert maximaal ~6 MB per
// verzoek en foto's van een iPad/telefoon zijn vaak groter. De server verkleint daarna nogmaals.
const MAX_SIDE = 1600;
const MAX_BYTES = 1.5 * 1024 * 1024;

async function shrinkImage(file) {
  if (file.type === 'image/gif' || !/^image\/|\.(jpe?g|png|webp|heic|heif)$/i.test(file.type || file.name)) {
    return file;
  }
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= MAX_BYTES) { bmp.close(); return file; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob || (scale === 1 && blob.size >= file.size)) return file;
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file; // browser kan het bestand niet decoderen: stuur het origineel
  }
}
window.shrinkImage = shrinkImage;

document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (form.dataset.photosShrunk) return;
  const inputs = [...form.querySelectorAll('input[type=file]')].filter(i => i.files && i.files.length);
  if (!inputs.length) return;
  e.preventDefault();
  for (const input of inputs) {
    const dt = new DataTransfer();
    for (const f of input.files) dt.items.add(await shrinkImage(f));
    input.files = dt.files;
  }
  form.dataset.photosShrunk = '1';
  form.requestSubmit(e.submitter || undefined);
}, true);
