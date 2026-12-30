import { describe, expect, it } from 'vitest';
import { isTaskOverdue } from './isTaskOverdue';

describe('isTaskOverdue (BL-15 / AUD-12)', () => {
  it('marks yesterday overdue', () => {
    const now = new Date(2026, 2, 15, 12, 0);
    expect(isTaskOverdue('2026-03-14', false, now)).toBe(true);
  });

  it('does not mark a task due today overdue', () => {
    const now = new Date(2026, 2, 15, 12, 0);
    expect(isTaskOverdue('2026-03-15', false, now)).toBe(false);
  });

  it('does not mark a task due tomorrow overdue', () => {
    const now = new Date(2026, 2, 15, 12, 0);
    expect(isTaskOverdue('2026-03-16', false, now)).toBe(false);
  });

  it('never marks tasks without a due date overdue', () => {
    const now = new Date(2026, 2, 15, 12, 0);
    expect(isTaskOverdue(null, false, now)).toBe(false);
  });

  it('never marks completion-state tasks overdue', () => {
    const now = new Date(2026, 2, 15, 12, 0);
    expect(isTaskOverdue('2026-03-14', true, now)).toBe(false);
    expect(isTaskOverdue('2026-03-15', true, now)).toBe(false);
  });

  it('handles calendar month boundaries', () => {
    const now = new Date(2026, 2, 1, 12, 0);
    expect(isTaskOverdue('2026-02-28', false, now)).toBe(true);
    expect(isTaskOverdue('2026-03-01', false, now)).toBe(false);
  });

  it('handles calendar year boundaries', () => {
    const now = new Date(2026, 0, 1, 12, 0);
    expect(isTaskOverdue('2025-12-31', false, now)).toBe(true);
    expect(isTaskOverdue('2026-01-01', false, now)).toBe(false);
  });

  it('handles leap-day transitions', () => {
    const now = new Date(2024, 2, 1, 12, 0);
    expect(isTaskOverdue('2024-02-29', false, now)).toBe(true);
  });

  it('handles single-digit months and days', () => {
    const now = new Date(2026, 0, 9, 12, 0);
    expect(isTaskOverdue('2026-01-08', false, now)).toBe(true);
    expect(isTaskOverdue('2025-12-09', false, now)).toBe(true);
  });

  it('does not mutate the supplied date', () => {
    const now = new Date(2026, 2, 15, 23, 30);
    const before = now.getTime();
    isTaskOverdue('2026-03-14', false, now);
    expect(now.getTime()).toBe(before);
  });

  // Local-midnight boundary matrix. Run this spec under TZ=Etc/GMT+8,
  // Etc/UTC and Etc/GMT-3: the legacy UTC calculation fails the 23:30
  // case in UTC-8 (the UTC day is already tomorrow) and the 00:30 case
  // in UTC+3 (the UTC day is still yesterday).
  it('treats yesterday as overdue and due-today as on time at 00:30 local', () => {
    const now = new Date(2026, 0, 16, 0, 30);
    expect(isTaskOverdue('2026-01-15', false, now)).toBe(true);
    expect(isTaskOverdue('2026-01-16', false, now)).toBe(false);
    expect(isTaskOverdue('2026-01-17', false, now)).toBe(false);
  });

  it('treats yesterday as overdue and due-today as on time at 23:30 local', () => {
    const now = new Date(2026, 0, 15, 23, 30);
    expect(isTaskOverdue('2026-01-14', false, now)).toBe(true);
    expect(isTaskOverdue('2026-01-15', false, now)).toBe(false);
    expect(isTaskOverdue('2026-01-16', false, now)).toBe(false);
  });
});
