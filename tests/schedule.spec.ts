import { test, expect } from '@playwright/test';
import { addWorkdays, conflicts, onOrAfter, onOrBefore, planBack, planForward, taskDays } from '../src/lib/schedule';

// 2026-12-07 is a Monday.
const t = (id: string, days: number, deps: string[] = []) => ({ id, days, deps });

test('working days skip the weekend', () => {
  expect(addWorkdays('2026-12-04', 1)).toBe('2026-12-07'); // Friday -> Monday
  expect(addWorkdays('2026-12-07', -1)).toBe('2026-12-04'); // Monday -> Friday
  expect(addWorkdays('2026-12-07', 0)).toBe('2026-12-07');
  expect(addWorkdays('2026-12-07', 7)).toBe('2026-12-16');
  expect(onOrAfter('2026-12-05')).toBe('2026-12-07');
  expect(onOrBefore('2026-12-06')).toBe('2026-12-04');
});

test('a task takes its estimate in working days, at least one', () => {
  expect(taskDays(null, 480)).toBe(1);
  expect(taskDays(30, 480)).toBe(1);
  expect(taskDays(480, 480)).toBe(1);
  expect(taskDays(481, 480)).toBe(2);
  expect(taskDays(2400, 480)).toBe(5);
});

test('forward: independent tasks start together, dependent ones after', () => {
  const p = planForward([t('a', 2), t('b', 1), t('c', 3, ['a', 'b'])], '2026-12-07');
  expect(p.slots.get('a')).toEqual({ start: '2026-12-07', end: '2026-12-08' });
  expect(p.slots.get('b')).toEqual({ start: '2026-12-07', end: '2026-12-07' });
  expect(p.slots.get('c')).toEqual({ start: '2026-12-09', end: '2026-12-11' });
  expect(p.from).toBe('2026-12-07');
  expect(p.to).toBe('2026-12-11');
});

test('forward: a start on the weekend moves to Monday, and plans run across weekends', () => {
  const p = planForward([t('a', 3), t('b', 2, ['a'])], '2026-12-05');
  expect(p.slots.get('a')).toEqual({ start: '2026-12-07', end: '2026-12-09' });
  expect(p.slots.get('b')).toEqual({ start: '2026-12-10', end: '2026-12-11' });
  const q = planForward([t('a', 2), t('b', 1, ['a'])], '2026-12-04');
  expect(q.slots.get('a')).toEqual({ start: '2026-12-04', end: '2026-12-07' });
  expect(q.slots.get('b')).toEqual({ start: '2026-12-08', end: '2026-12-08' });
});

test('back: the last tasks end on the due date, the rest the day before they are needed', () => {
  const p = planBack([t('a', 2), t('b', 1), t('c', 3, ['a', 'b'])], '2026-12-18');
  expect(p.slots.get('c')).toEqual({ start: '2026-12-16', end: '2026-12-18' });
  expect(p.slots.get('a')).toEqual({ start: '2026-12-14', end: '2026-12-15' });
  expect(p.slots.get('b')).toEqual({ start: '2026-12-15', end: '2026-12-15' });
  expect(p.from).toBe('2026-12-14');
});

test('back: a due date on a weekend ends on the Friday before', () => {
  const p = planBack([t('a', 1)], '2026-12-13');
  expect(p.slots.get('a')).toEqual({ start: '2026-12-11', end: '2026-12-11' });
});

test('a task that several tasks wait for ends before the earliest of them starts', () => {
  const p = planBack([t('base', 1), t('x', 2, ['base']), t('y', 1, ['base'])], '2026-12-11');
  // x: Thu-Fri, y: Fri; base must end the day before the earliest start (Wed).
  expect(p.slots.get('x')).toEqual({ start: '2026-12-10', end: '2026-12-11' });
  expect(p.slots.get('base')).toEqual({ start: '2026-12-09', end: '2026-12-09' });
});

test('dependencies outside the set are ignored, and a loop is reported', () => {
  expect(planForward([t('a', 1, ['gone'])], '2026-12-07').slots.get('a')?.start).toBe('2026-12-07');
  expect(() => planForward([t('a', 1, ['b']), t('b', 1, ['a'])], '2026-12-07')).toThrow('loop');
  expect(() => planBack([t('a', 1, ['b']), t('b', 1, ['a'])], '2026-12-07')).toThrow('loop');
});

test('conflicts: a task starting before what it waits for has ended', () => {
  const bad = conflicts([
    { id: 'a', start: '2026-12-07', end: '2026-12-09', deps: [] },
    { id: 'b', start: '2026-12-09', end: '2026-12-10', deps: ['a'] },
    { id: 'c', start: '2026-12-10', end: '2026-12-10', deps: ['a'] },
  ]);
  expect([...bad]).toEqual(['b']);
});
