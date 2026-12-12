import { expect, it } from 'vitest';
import { initialCrop, moveCrop } from '../utils/avatarCrop';

const size = { width: 1600, height: 800 };
const start = initialCrop(size);
it('centers the photo and retains the focal point while pinching', () => {
  const point = { x: .75, y: .25 };
  expect(start).toEqual({ x: 800, y: 400, zoom: 1 });
  expect(moveCrop(size, start, 2, point, point)).toEqual({ x: 900, y: 300, zoom: 2 });
});
it('clamps both orientations and zoom without revealing empty areas', () => {
  const a = { x: 0, y: 0 }, b = { x: 4, y: -4 };
  expect(moveCrop(size, start, 9, a, b)).toEqual({ x: 100, y: 700, zoom: 4 });
  const portrait = { width: 800, height: 1600 };
  expect(moveCrop(portrait, initialCrop(portrait), .4, a, b)).toEqual({ x: 400, y: 1200, zoom: 1 });
});
