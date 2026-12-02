import { deflateSync, crc32 } from 'node:zlib';

function chunk(name, data) {
  const label = Buffer.from(name);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([label, data])));
  return Buffer.concat([length, label, data, crc]);
}
export function icon(size) {
  const pixels = Buffer.alloc((size * 3 + 1) * size);
  const rect = (x, y, a, b, c, d) => x >= a && x < b && y >= c && y < d;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i + .5) / size * 100;
    const y = (j + .5) / size * 100;
    const ox = Math.min(x, 100 - x);
    const oy = Math.min(y, 100 - y);
    const bracket = rect(ox, oy, 22, 34, 22, 26) || rect(ox, oy, 22, 26, 22, 34);
    const body = rect(x, y, 34, 66, 36, 65) && !rect(x, y, 38, 62, 46, 61);
    const rings = (rect(x, y, 40, 44, 32, 40) || rect(x, y, 56, 60, 32, 40));
    const checks = [42, 49, 56].some((left) => rect(x, y, left, left + 3, 50, 54));
    const rgb = body || rings ? [248, 250, 255] : bracket || checks ? [172, 190, 255] : [59 + y * .08, 69 + y * .1, 202 + y * .2];
    pixels.set(rgb, j * (size * 3 + 1) + 1 + i * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
