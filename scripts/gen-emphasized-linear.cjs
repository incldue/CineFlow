'use strict';

const SPLIT_X = 0.166666;
const SPLIT_Y = 0.4;
const SEG1 = [0.3, 0, 0.8, 0.15];
const SEG2 = [0.05, 0.7, 0.1, 1];

function bezierAxis(t, p1, p2) {
  const inv = 1 - t;
  return 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t;
}

function cubicBezier(y, p1x, p1y, p2x, p2y) {
  if (y <= 0) return 0;
  if (y >= 1) return 1;
  let low = 0;
  let high = 1;
  let t = y;
  for (let i = 0; i < 60; i += 1) {
    const x = bezierAxis(t, p1x, p2x);
    if (Math.abs(x - y) < 1e-7) break;
    if (x < y) low = t;
    else high = t;
    t = (low + high) / 2;
  }
  return bezierAxis(t, p1y, p2y);
}

function emphasized(fraction) {
  if (fraction <= 0) return 0;
  if (fraction >= 1) return 1;
  if (fraction < SPLIT_X) {
    const local = fraction / SPLIT_X;
    return cubicBezier(local, SEG1[0], SEG1[1], SEG1[2], SEG1[3]) * SPLIT_Y;
  }
  const local = (fraction - SPLIT_X) / (1 - SPLIT_X);
  return SPLIT_Y + (1 - SPLIT_Y) * cubicBezier(local, SEG2[0], SEG2[1], SEG2[2], SEG2[3]);
}

const stops = Number(process.argv[2] || 32);
if (!Number.isFinite(stops) || stops < 2 || stops > 128) {
  console.error('stops 必须是 2..128 的整数');
  process.exit(1);
}

const parts = ['0'];
for (let index = 1; index < stops; index += 1) {
  const x = index / stops;
  const y = emphasized(x);
  parts.push(y.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') + ' ' + (x * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '') + '%');
}
parts.push('1');

console.log('linear(' + parts.join(', ') + ')');
