'use client';
import { useState } from 'react';
import type { Trip } from '@/lib/types';
import type { Fields } from '@/lib/smart-import/types';
import { applyUpdate, loadExistingBookings, saveItem, skipItem, type ImportItem } from '@/lib/smart-import/api';
import { bookingFor, candidateFromStored } from '@/lib/smart-import/stored';
import { fingerprint } from '@/lib/smart-import/duplicates';
import { buildCancelPatch, buildUpdatePatch } from '@/lib/smart-import/patches';
import { tripsStorage } from '@/lib/storage';

async function existingDetails(tripId: string, table: string, id: string) {
  const existing = (await loadExistingBookings([tripId]))[tripId];
  const rows = (existing as unknown as Record<string, Array<{ id: string; details?: object }>>)[table] ?? [];
  return rows.find(r => r.id === id)?.details;
}

export function useReviewActions(item: ImportItem, onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsForce, setNeedsForce] = useState(false);
  const x = item.extracted;

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const save = (tripId: string, fields: Fields, force = false) => guard(async () => {
    const p = bookingFor(x.category, fields, { priceIncludedWith: x.priceIncludedWith, details: x.details });
    const result = await saveItem({
      itemId: item.id, tripId, table: p.table, booking: p.booking, fingerprint: fingerprint(candidateFromStored(x, fields)),
      hasExpense: p.hasExpense, docCategory: p.docCategory, docName: p.docName, force,
    });
    if (result === 'needs_review') { setNeedsForce(true); return; }
    onChanged();
  });

  const update = (fields: Fields) => guard(async () => {
    const dup = x.duplicate;
    if (!dup || !item.tripId) return;
    const p = bookingFor(x.category, fields, { priceIncludedWith: x.priceIncludedWith, details: x.details });
    const patch = buildUpdatePatch(dup.diffs, p.booking, await existingDetails(item.tripId, dup.table, dup.id));
    await applyUpdate({ itemId: item.id, table: dup.table, targetId: dup.id, patch, action: 'update' });
    onChanged();
  });

  const cancelExisting = (fields: Fields) => guard(async () => {
    const dup = x.duplicate;
    if (!dup || !item.tripId) return;
    const refund = fields.refundAmount ? Number(fields.refundAmount) : undefined;
    const patch = buildCancelPatch(refund, fields.currency, await existingDetails(item.tripId, dup.table, dup.id));
    await applyUpdate({ itemId: item.id, table: dup.table, targetId: dup.id, patch, action: 'cancel' });
    onChanged();
  });

  const skip = () => guard(async () => { await skipItem(item.id); onChanged(); });

  const createTrip = async (onCreated: (t: Trip) => void) => guard(async () => {
    const s = x.suggestedTrip;
    if (!s) return;
    const trip = await tripsStorage.create({ name: s.destination || 'טיול חדש', destination: s.destination, startDate: s.startDate, endDate: s.endDate });
    onCreated(trip);
  });

  return { busy, error, needsForce, save, update, cancelExisting, skip, createTrip };
}
