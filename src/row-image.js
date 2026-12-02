import { canvasOf, rectify } from './image.js';

// Follow the local contrast of a printed rule, using the selected corners as anchors.
function followRule(get, width, left, right, radius) {
  const count = Math.ceil((right[0] - left[0]) / 8);
  const guess = (step) => left[1] + (right[1] - left[1]) * step / count;
  const columns = Array.from({ length: count + 1 }, (_, step) => {
    const x = Math.round(left[0] + (right[0] - left[0]) * step / count);
    const center = Math.round(guess(step));
    const positions = [];
    for (let dy = -radius; dy <= radius; dy++) {
      const y = center + dy;
      let contrast = 0;
      for (let xx = Math.max(0, x - 5); xx < Math.min(width, x + 6); xx++) {
        contrast += Math.max(0, (get(xx, y - 3) + get(xx, y + 3)) / 2 - get(xx, y));
      }
      positions.push({ x, y, dy, contrast: contrast / 11, score: -Infinity });
    }
    return positions;
  });
  for (const point of columns[0]) point.score = point.contrast - Math.abs(point.dy) * 5;
  for (let index = 1; index < columns.length; index++) {
    for (const point of columns[index]) {
      for (const prev of columns[index - 1]) {
        const change = Math.abs(point.dy - prev.dy);
        if (change > 3) continue;
        const score = prev.score + point.contrast - change * 6 - Math.abs(point.dy) * (index === count ? 5 : .25);
        if (score > point.score) Object.assign(point, { score, prev });
      }
    }
  }
  let point = columns.at(-1).reduce((a, b) => a.score > b.score ? a : b);
  const path = [];
  while (point) { path.push(point); point = point.prev; }
  if (path.filter(({ contrast }) => contrast >= 13).length < path.length * .55) return null;
  path.reverse();
  return (x) => {
    const index = Math.max(0, Math.min(count - 1, Math.floor((x - left[0]) / (right[0] - left[0]) * count)));
    const a = path[index], b = path[index + 1];
    return a.y + (b.y - a.y) * Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)));
  };
}

export function straightenRow(source, points, count, layout) {
  // The homography is also the fallback when the selected row has no visible rules.
  const straight = rectify(source, points);
  const { width, height } = source;
  const [tl, tr, br, bl] = points.map(([x, y]) => [x * width, y * height]);
  const rowHeight = straight.height;
  if (straight.width / count < 7 || rowHeight < 7 || rowHeight > straight.width / 7) throw Error('badCrop');
  const image = source.getContext('2d').getImageData(0, 0, width, height);
  const data = image.data;
  const get = (x, y) => data[(Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))) * 4 + 1];
  const radius = Math.max(2, Math.min(30, Math.round(rowHeight * .48)));
  const top = followRule(get, width, tl, tr, radius);
  const bottom = followRule(get, width, bl, br, radius);
  if (!top || !bottom || Array.from({ length: 24 }, (_, i) => {
    const x = tl[0] + (tr[0] - tl[0]) * i / 23;
    return bottom(x) - top(x);
  }).some((h) => h < rowHeight * .53 || h > rowHeight * 1.65)) return straight;

  const roughStep = (tr[0] + br[0] - tl[0] - bl[0]) / 2 / count;
  const first = layout?.rails[0], last = layout?.rails.at(-1);
  const project = (rail, y) => rail.x + (y - layout.pivot) * rail.slope;
  const aligned = layout?.rails.length === count + 1
    && Math.abs(tl[0] - project(first, tl[1])) < roughStep * .24
    && Math.abs(tr[0] - project(last, tr[1])) < roughStep * .24;
  const edges = Array.from({ length: count + 1 }, (_, i) => {
    const u = i / count;
    const a = tl[0] + (tr[0] - tl[0]) * u, b = bl[0] + (br[0] - bl[0]) * u;
    if (i === 0 || i === count) return { a, b };
    const mid = (a + b) / 2;
    if (aligned) {
      const rail = layout.rails[i];
      return { a: project(rail, top(rail.x)), b: project(rail, bottom(rail.x)) };
    }
    const y = Math.round((top(mid) + bottom(mid)) / 2);
    let best = { shift: 0, slope: 0, score: 0 };
    const span = Math.round(rowHeight * 2.4);
    for (let shift = -Math.round(roughStep * .48); shift <= roughStep * .48; shift++) {
      for (const slope of [-.12, -.06, 0, .06, .12]) {
        let score = 0;
        for (let dy = -span; dy <= span; dy += 2) {
          const x = Math.round(mid + shift + dy * slope);
          score += Math.max(0, (get(x - 3, y + dy) + get(x + 3, y + dy)) / 2 - get(x, y + dy));
        }
        score = score / (span + 1) - Math.abs(shift) * .8;
        if (score > best.score) best = { shift, slope, score };
      }
    }
    return best.score >= 14
      ? { a: mid + best.shift - rowHeight / 2 * best.slope, b: mid + best.shift + rowHeight / 2 * best.slope }
      : { a, b };
  });
  for (let i = 1; i < edges.length; i++) {
    const size = ((edges[i].a + edges[i].b) - (edges[i-1].a + edges[i-1].b)) / 2;
    if (size < roughStep * .55 || size > roughStep * 1.45) {
      // An ambiguous divider should never shift the numbering of adjacent days.
      for (let j = 0; j <= count; j++) edges[j] = {
        a: tl[0] + (tr[0] - tl[0]) * j / count, b: bl[0] + (br[0] - bl[0]) * j / count,
      };
      break;
    }
  }
  const tileWidth = Math.max(32, Math.round(roughStep * 2));
  const output = canvasOf(tileWidth * count, Math.max(24, rowHeight * 2));
  const ctx = output.getContext('2d');
  const result = ctx.createImageData(output.width, output.height);
  const verticalInset = rowHeight <= roughStep ? .12 : .045;
  for (let v = 0; v < output.height; v++) for (let u = 0; u < output.width; u++) {
    const col = Math.floor(u / tileWidth), fraction = .035 + .93 * (u % tileWidth) / (tileWidth - 1);
    const yRatio = verticalInset + (1 - 2 * verticalInset) * v / (output.height - 1);
    const a = edges[col].a * (1 - fraction) + edges[col + 1].a * fraction;
    const b = edges[col].b * (1 - fraction) + edges[col + 1].b * fraction;
    const x = Math.max(0, Math.min(width - 1, Math.round(a * (1 - yRatio) + b * yRatio)));
    const y = Math.max(0, Math.min(height - 1, Math.round(top(x) * (1 - yRatio) + bottom(x) * yRatio)));
    const from = (y * width + x) * 4, to = (v * output.width + u) * 4;
    for (let ch = 0; ch < 4; ch++) result.data[to + ch] = data[from + ch];
  }
  ctx.putImageData(result, 0, 0);
  straight.width = straight.height = 1;
  return output;
}
