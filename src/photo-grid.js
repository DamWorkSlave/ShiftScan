import { normalizeDigits } from './model.js';

function raster(canvas) {
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  return (x, y) => pixels[(Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))) * 4 + 1];
}
const contrast = (pixel, x, y, dx, dy) => Math.max(0, (pixel(x - dx, y - dy) + pixel(x + dx, y + dy)) / 2 - pixel(x, y));
const columnX = (rail, y, pivot) => rail.x + (y - pivot) * rail.slope;

function columnCandidates(canvas, pixel, pivot) {
  const span = Math.round(canvas.height * .12);
  const peaks = [];
  for (let x = 8; x < canvas.width - 8; x++) {
    let best = { x, slope: 0, score: 0 };
    for (const slope of [-.12, -.09, -.06, -.03, 0, .03, .06, .09, .12]) {
      let total = 0, samples = 0;
      for (let dy = -span; dy <= span; dy += 3) {
        total += contrast(pixel, Math.round(x + dy * slope), pivot + dy, 3, 0);
        samples++;
      }
      const score = total / samples;
      if (score > best.score) best = { x, slope, score };
    }
    if (best.score >= 28) peaks.push(best);
  }
  const selected = [];
  const separation = Math.max(4, canvas.width * .007);
  for (const peak of peaks.sort((a, b) => b.score - a.score)) {
    if (selected.every((other) => Math.abs(peak.x - other.x) > separation)) selected.push(peak);
  }
  return selected.sort((a, b) => a.x - b.x);
}

export function detectPhotoLayout(canvas, words, count) {
  const numbers = words.flatMap((word) => {
    const text = normalizeDigits(word.text).trim();
    const day = Number(text);
    return /^\d{1,2}$/.test(text) && day > 0 && day <= count
      ? [{ day, x: word.x + word.w / 2, y: word.y + word.h / 2 }] : [];
  });
  if (numbers.length < 3) return null;
  const pixel = raster(canvas);
  let best = null, competing = null;
  for (const relativeHeight of [.38, .48, .30]) {
    const pivot = Math.round(canvas.height * relativeHeight);
    const candidates = columnCandidates(canvas, pixel, pivot);
    for (let first = 0; first + count < candidates.length; first++) {
      const rails = candidates.slice(first, first + count + 1);
      const step = (rails.at(-1).x - rails[0].x) / count;
      if (step < canvas.width * .013 || step > canvas.width * .033 ||
          rails.slice(1).some((rail, i) => rail.x - rails[i].x < step * .69 || rail.x - rails[i].x > step * 1.33)) continue;
      const anchors = numbers.filter(({ day, x, y }) => {
        const left = columnX(rails[day - 1], y, pivot), right = columnX(rails[day], y, pivot);
        return y < pivot - step && x > left + .04 * step && x < right - .04 * step;
      });
      for (const anchor of anchors) {
        const sameHeader = anchors.filter(({ y }) => Math.abs(y - anchor.y) <= step * .86);
        const days = new Set(sameHeader.map(({ day }) => day));
        const span = Math.max(...days) - Math.min(...days);
        const acrossTable = days.size >= 4 && span >= count * .31;
        const compactSequence = days.size >= 3 && span === days.size - 1
          && Math.max(...sameHeader.map(({ y }) => y)) - Math.min(...sameHeader.map(({ y }) => y)) <= step * .50;
        if (!acrossTable && !compactSequence) continue;
        const header = Math.max(...sameHeader.map(({ y }) => y));
        const marginRails = candidates.slice(0, first);
        const match = { rails, marginRails, pivot, step, header, count: days.size, acrossTable };
        const different = (other) => other && Math.abs(columnX(rails[0], pivot, pivot) - columnX(other.rails[0], pivot, other.pivot)) > step * .6;
        if (!best || match.count > best.count) {
          if (different(best)) competing = best;
          best = match;
        } else if (different(best) && (!competing || match.count > competing.count)) competing = match;
      }
    }
  }
  return best && (!competing || best.count > competing.count) ? best : null;
}

function horizontalScore(pixel, x, y) {
  let score = 0;
  for (let dx = -8; dx <= 8; dx++) score += contrast(pixel, x + dx, y, 0, 3);
  return score / 17;
}
function rowEdges(pixel, x, y, step) {
  const edge = (direction) => {
    let best = { score: 0 };
    for (let i = 3; i <= step * .91; i++) {
      const yy = y + i * direction;
      const score = horizontalScore(pixel, x, yy) - i * .8;
      if (score > best.score) best = { y: yy, score };
    }
    return best.score >= 12 ? best.y : null;
  };
  const top = edge(-1), bottom = edge(1);
  return top !== null && bottom !== null && bottom - top >= step * .50 && bottom - top <= step * 1.38
    ? [top, bottom] : null;
}

export function photoRowFromCenters(canvas, points, count) {
  const { width, height } = canvas;
  const [[left, yLeft], [right, yRight]] = points.map(([x, y]) => [Math.round(x * width), Math.round(y * height)]);
  const step = (right - left) / (count - 1);
  if (step < width * .010 || step > width * .04 || Math.abs(yRight - yLeft) > (right - left) * .19) return null;
  const pixel = raster(canvas);
  const a = rowEdges(pixel, left, yLeft, step);
  const b = rowEdges(pixel, right, yRight, step);
  if (!a || !b) return null;
  const outer = (x, y, direction) => {
    let best = { x: x + step * .5 * direction, score: 0 };
    for (let delta = Math.round(step * .25); delta <= step * .78; delta++) {
      const xx = x + delta * direction;
      let total = 0;
      for (let dy = -Math.round(step); dy <= step; dy++) total += contrast(pixel, xx, y + dy, 3, 0);
      if (total > best.score) best = { x: xx, score: total };
    }
    return best.x / width;
  };
  const x1 = outer(left, yLeft, -1), x2 = outer(right, yRight, 1);
  return [[x1, a[0] / height], [x2, b[0] / height], [x2, b[1] / height], [x1, a[1] / height]];
}

function followTo(pixel, x, y, target) {
  while (Math.abs(target - x) > 0) {
    const delta = Math.min(7, Math.abs(target - x)) * Math.sign(target - x);
    x += delta;
    let best = { y, score: -Infinity };
    for (let offset = -3; offset <= 3; offset++) {
      const score = horizontalScore(pixel, x, y + offset) - Math.abs(offset) * 5;
      if (score > best.score) best = { y: y + offset, score };
    }
    y = best.y;
  }
  return y;
}

export function photoRowCorners(canvas, layout, point) {
  const { width, height } = canvas;
  const x = Math.round(point[0] * width), y = Math.round(point[1] * height);
  const { pivot, rails, step, header } = layout;
  if (y <= header + 2 || x < width * .02 || x > columnX(rails.at(-1), y, pivot)) return null;
  const pixel = raster(canvas);
  const bounds = rowEdges(pixel, x, y, step);
  if (!bounds) return null;
  const [top, bottom] = bounds;
  const endpoint = (rail, start) => {
    const target = Math.round(columnX(rail, start, pivot));
    const yy = followTo(pixel, x, start, target);
    return [columnX(rail, yy, pivot) / width, yy / height];
  };
  const corners = [endpoint(rails[0], top), endpoint(rails.at(-1), top), endpoint(rails.at(-1), bottom), endpoint(rails[0], bottom)];
  if (![corners[3][1] - corners[0][1], corners[2][1] - corners[1][1]].every((h) => h * height > step * .45 && h * height < step * 1.45)) return null;
  return corners;
}
