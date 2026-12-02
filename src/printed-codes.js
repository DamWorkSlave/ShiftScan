import { canvasOf } from './image.js';

function inkShape(source, context) {
  const { width, height } = source;
  const { data } = context.getImageData(0, 0, width, height);
  const levels = new Uint32Array(256);
  for (let i = 1; i < data.length; i += 4) levels[data[i]]++;
  let paper = 0, accumulated = levels[0];
  while (accumulated < width * height / 2) accumulated += levels[++paper];
  const mask = context.createImageData(width, height);
  let left = width, right = 0, top = height, bottom = 0;
  for (let x = 0; x < width; x++) {
    let verticalInk = 0;
    for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 1] < paper - 36) verticalInk++;
    if ((x < width * .20 || x >= width * .80) && verticalInk > height * .55) continue;
    for (let y = 0; y < height; y++) {
      const index = (y * width + x) * 4;
      const strength = Math.min(255, Math.max(0, (paper - data[index + 1] - 16) * 5));
      mask.data[index + 3] = strength;
      if (strength > 80) {
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
  }
  const w = right - left + 1, h = bottom - top + 1;
  if (w < 5 || h < 5 || w / h < .52 || w / h > 3.2) return null;
  context.putImageData(mask, 0, 0);
  const normalized = canvasOf(20, 24), normal = normalized.getContext('2d');
  normal.drawImage(source, left, top, w, h, 0, 0, 20, 24);
  return normal.getImageData(0, 0, 20, 24).data.filter((_, i) => i % 4 === 3);
}

export function printedCodeMatcher(codes) {
  const canvas = canvasOf(110, 64);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const templates = codes.filter(({ code }) => /^\d[a-z]$/i.test(code)).map(({ code }) => ({
    code, shapes: ['36px Arial', 'bold 36px Arial', '36px sans-serif'].map((font) => {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#000';
      context.font = font;
      context.fillText(code.toLowerCase(), 10, 48);
      return inkShape(canvas, context);
    }).filter(Boolean),
  })).filter(({ shapes }) => shapes.length);
  return (source, x, width) => {
    if (templates.length < 2) return null;
    const tile = canvasOf(width, source.height);
    const ctx = tile.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, x, 0, width, source.height, 0, 0, tile.width, tile.height);
    const sample = inkShape(tile, ctx);
    if (!sample) return null;
    const distance = (template) => {
      let total = 0;
      for (let i = 0; i < sample.length; i++) total += (sample[i] - template[i]) ** 2;
      return total / (sample.length * 255 ** 2);
    };
    const [first, second] = templates.map(({ code, shapes }) => ({ code, error: Math.min(...shapes.map(distance)) }))
      .sort((a, b) => a.error - b.error);
    return first.error <= .20 && second.error - first.error >= .018 ? first.code : null;
  };
}
