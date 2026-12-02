export function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}
export async function imageCanvas(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 2600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = canvasOf(image.naturalWidth * scale, image.naturalHeight * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}
export function rotate(source) {
  const output = canvasOf(source.height, source.width);
  const context = output.getContext('2d');
  context.translate(output.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(source, 0, 0);
  return output;
}
function polygon(points) {
  return points.every(([x, y], i) => {
    const [a, b] = points[(i + 1) % 4];
    const [c, d] = points[(i + 2) % 4];
    return (a - x) * (d - b) - (b - y) * (c - a) > .005;
  });
}
export function rectify(source, points) {
  if (!polygon(points)) throw Error('badCrop');
  const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = points.map(([x, y]) => [x * (source.width - 1), y * (source.height - 1)]);
  const width = Math.max(Math.hypot(bx - ax, by - ay), Math.hypot(cx - dx, cy - dy));
  const height = Math.max(Math.hypot(dx - ax, dy - ay), Math.hypot(cx - bx, cy - by));
  const output = canvasOf(width, height);
  const context = output.getContext('2d');
  const result = context.createImageData(output.width, output.height);
  const original = source.getContext('2d').getImageData(0, 0, source.width, source.height).data;
  const a = bx - cx, b = dx - cx, c = ax - bx + cx - dx;
  const d = by - cy, e = dy - cy, f = ay - by + cy - dy;
  const det = a * e - b * d;
  const g = (c * e - b * f) / det;
  const h = (a * f - c * d) / det;
  const sx = bx - ax + g * bx, sy = by - ay + g * by;
  const tx = dx - ax + h * dx, ty = dy - ay + h * dy;
  for (let y = 0; y < output.height; y++) for (let x = 0; x < output.width; x++) {
    const u = x / Math.max(1, output.width - 1), v = y / Math.max(1, output.height - 1);
    const w = g * u + h * v + 1;
    const ox = Math.max(0, Math.min(source.width - 1, Math.round((sx * u + tx * v + ax) / w)));
    const oy = Math.max(0, Math.min(source.height - 1, Math.round((sy * u + ty * v + ay) / w)));
    const from = (oy * source.width + ox) * 4, to = (y * output.width + x) * 4;
    for (let channel = 0; channel < 4; channel++) result.data[to + channel] = original[from + channel];
  }
  context.putImageData(result, 0, 0);
  return output;
}
function grayscale(source, width, height) {
  const canvas = canvasOf(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const values = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < values.length; i++) values[i] = Math.round(image.data[4 * i] * .299 + image.data[4 * i + 1] * .587 + image.data[4 * i + 2] * .114);
  return { canvas, context, image, values };
}
export function detectGrid(source) {
  const scale = Math.min(1, 580 / Math.max(source.width, source.height));
  const { canvas, values } = grayscale(source, source.width * scale, source.height * scale);
  const { width, height } = canvas;
  const dark = (x, y) => {
    const i = y * width + x;
    return values[i] < 220 && values[i] + 12 < (values[i - width * 3] + values[i + width * 3] + values[i - 3] + values[i + 3]) / 4;
  };
  function lines(horizontal) {
    const length = horizontal ? width : height;
    const breadth = horizontal ? height : width;
    const candidates = [];
    for (let pivot = 5; pivot < breadth - 5; pivot += 1) {
      let strongest;
      for (let tilt = -12; tilt <= 12; tilt++) {
        const slope = tilt * .015;
        const hits = [];
        for (let i = 5; i < length - 5; i += 2) {
          const j = Math.round(pivot + (i - length / 2) * slope);
          if (j < 5 || j >= breadth - 5) continue;
          if ([-1, 0, 1].some((offset) => horizontal ? dark(i, j + offset) : dark(j + offset, i))) hits.push(i);
        }
        if (!strongest || hits.length > strongest.hits.length) strongest = { pivot, slope, hits };
      }
      if (strongest.hits.length >= length * (horizontal ? .21 : .08)) candidates.push(strongest);
    }
    return candidates.sort((a, b) => b.hits.length - a.hits.length).reduce((selected, line) => {
      if (selected.every((other) => Math.abs(other.pivot - line.pivot) > 5)) selected.push(line);
      return selected;
    }, []).sort((a, b) => a.pivot - b.pivot);
  }
  const horizontal = lines(true), vertical = lines(false);
  if (horizontal.length < 5 || vertical.length < 8) return null;
  // Select rules with comparable lengths so page edges and short totals boxes are excluded.
  const relevant = (items) => {
    const peak = Math.max(...items.map(({ hits }) => hits.length));
    return items.filter(({ hits }) => hits.length >= peak * .72);
  };
  const ys = relevant(horizontal), xs = relevant(vertical);
  if (ys.length < 4 || xs.length < 8) return null;
  const crossing = (u, v) => {
    const a = u.pivot - u.slope * width / 2;
    const b = v.pivot - v.slope * height / 2;
    const x = (b + v.slope * a) / (1 - v.slope * u.slope);
    return [x / width, (a + u.slope * x) / height];
  };
  const points = [crossing(ys[0], xs[0]), crossing(ys[0], xs.at(-1)), crossing(ys.at(-1), xs.at(-1)), crossing(ys.at(-1), xs[0])];
  if (!polygon(points) || points.some((point) => point.some((value) => value < 0 || value > 1)) ||
      points[1][0] - points[0][0] < .40 || points[3][1] - points[0][1] < .16) return null;
  return points;
}
export function enhance(source, removeRules = true) {
  const scale = Math.min(2.6, 2500 / Math.max(source.width, source.height));
  const { canvas, context, image, values } = grayscale(source, source.width * scale, source.height * scale);
  const { width, height } = canvas;
  const stride = width + 1;
  const sums = new Uint32Array(stride * (height + 1));
  for (let y = 1; y <= height; y++) {
    let running = 0;
    for (let x = 1; x <= width; x++) {
      running += values[(y - 1) * width + x - 1];
      sums[y * stride + x] = sums[(y - 1) * stride + x] + running;
    }
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = Math.max(0, x - 16), b = Math.min(width, x + 17);
    const c = Math.max(0, y - 16), d = Math.min(height, y + 17);
    const local = (sums[d * stride + b] - sums[c * stride + b] - sums[d * stride + a] + sums[c * stride + a]) / ((d - c) * (b - a));
    const i = y * width + x;
    values[i] = values[i] < local - 15 ? 0 : 255;
  }
  const rules = new Uint8Array(values.length);
  if (removeRules) {
    function trace(offset, step, length, minimum) {
      let start = 0, lastInk = -4;
      for (let i = 0; i <= length; i++) {
        if (i < length && !values[offset + i * step]) {
          if (i - lastInk > 3) start = i;
          lastInk = i;
        } else if ((i - lastInk === 3 || i === length) && lastInk - start >= minimum) {
          for (let j = start; j <= lastInk; j++) rules[offset + j * step] = 1;
        }
      }
    }
    for (let y = 0; y < height; y++) trace(y * width, 1, width, Math.max(20, width * .20));
    const minimumVertical = Math.max(33, height * (width / height > 9 ? .77 : .11));
    for (let x = 0; x < width; x++) trace(x, width, height, minimumVertical);
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const value = rules[i / 4] ? 255 : values[i / 4];
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}
export function region(source, first, last) {
  const [left, right] = [first[0], last[0]].map((x) => x * source.width).sort((a, b) => a - b);
  const [top, bottom] = [first[1], last[1]].map((y) => y * source.height).sort((a, b) => a - b);
  if (right - left < 40 || bottom - top < 6) throw Error('badCrop');
  const result = canvasOf(right - left, bottom - top);
  result.getContext('2d').drawImage(source, left, top, right - left, bottom - top, 0, 0, result.width, result.height);
  return result;
}
