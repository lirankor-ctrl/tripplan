// Non-destructive duplicate handling for list reads.
//
// History: list reads used to DELETE rows (cloud and localStorage) whenever a
// few key fields matched another row — a clean-up for an old mobile
// double-tap bug. That could silently remove legitimate bookings (e.g. two
// separate rooms in the same hotel on the same dates), so it was replaced:
//   * nothing is ever deleted or rewritten on read;
//   * only EXACT copies (same id, or every field identical apart from
//     id/createdAt/updatedAt) are hidden from the in-memory list.
// The stored data is untouched, so a hidden copy reappears if the visible
// one is deleted — nothing is lost.

const VOLATILE_KEYS = new Set(['id', 'createdAt', 'updatedAt']);

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .map(k => [k, stableValue((value as Record<string, unknown>)[k])]);
  }
  return value ?? null;
}

export function exactContentKey(item: object): string {
  const entries = Object.entries(item as Record<string, unknown>)
    .filter(([k, v]) => !VOLATILE_KEYS.has(k) && v !== undefined && v !== '' && v !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [k, stableValue(v)]);
  return JSON.stringify(entries);
}

export function hideExactDuplicates<T extends { id: string }>(items: T[], label = 'items'): T[] {
  const seenIds = new Set<string>();
  const seenContent = new Set<string>();
  const kept: T[] = [];
  let hidden = 0;
  for (const item of items) {
    const key = exactContentKey(item);
    if (seenIds.has(item.id) || seenContent.has(key)) { hidden++; continue; }
    seenIds.add(item.id);
    seenContent.add(key);
    kept.push(item);
  }
  // Counts only — never log row content (may contain booking details).
  if (hidden > 0) console.warn(`[storage] ${hidden} exact duplicate ${label} hidden from view (not deleted).`);
  return kept;
}
