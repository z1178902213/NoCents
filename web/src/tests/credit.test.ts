import { expect, it } from 'vitest';
import { creditFigures } from '../utils/credit';

it('uses positive debt and shows remaining credit', () => {
  expect(creditFigures('5000', '1250.73')).toEqual({ opening: '-1250.73', available: '3749.27' });
  expect(creditFigures('100', '120').available).toBe('-20');
  expect(creditFigures('', '')).toEqual({ opening: '0', available: '0' });
});
it('preserves prior activity and overpayment on edits', () => {
  const card = { opening_balance: '-50', balance: '-120' };
  expect(creditFigures('200', '120', card).opening).toBe('-50');
  expect(creditFigures('200', '100', card).opening).toBe('-30');
  expect(creditFigures('200', '10', { ...card, balance: '10' })).toEqual({ opening: '-50', available: '200' });
});
