import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmLeave, hasUnsavedImportWork, isTripId, setLeaveGuard, withTrip } from '@/lib/smart-import/nav';

const TRIP = '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c';

describe('Smart Import trip context', () => {
  it('adds the originating trip to import links', () => {
    expect(withTrip('/import/history', TRIP)).toBe(`/import/history?trip=${TRIP}`);
    expect(withTrip('/import/history?x=1', TRIP)).toBe(`/import/history?x=1&trip=${TRIP}`);
  });

  it('leaves links unchanged without a valid trip (opened from the main page)', () => {
    expect(withTrip('/import/history')).toBe('/import/history');
    expect(withTrip('/import/history', 'javascript:alert(1)')).toBe('/import/history');
    expect(isTripId('../../x')).toBe(false);
    expect(isTripId(TRIP)).toBe(true);
  });
});

describe('leave guard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks only while work is pending, and tracks the browser unload prompt', () => {
    const win = { addEventListener: vi.fn(), removeEventListener: vi.fn(), confirm: vi.fn(() => false) };
    vi.stubGlobal('window', win);
    expect(confirmLeave()).toBe(true);
    expect(win.confirm).not.toHaveBeenCalled();

    setLeaveGuard('a', true);
    setLeaveGuard('b', true);
    expect(win.addEventListener).toHaveBeenCalledTimes(1);
    expect(confirmLeave()).toBe(false);        // user stays
    win.confirm.mockReturnValue(true);
    expect(confirmLeave()).toBe(true);         // user agrees to leave

    setLeaveGuard('a', false);
    expect(hasUnsavedImportWork()).toBe(true);
    setLeaveGuard('b', false);
    expect(hasUnsavedImportWork()).toBe(false);
    expect(win.removeEventListener).toHaveBeenCalledTimes(1);
  });
});
