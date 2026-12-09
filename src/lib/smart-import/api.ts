'use client';
// Smart Import I/O: Supabase RPCs (all writes go through SECURITY DEFINER
// functions that check ownership) and read-only loaders (RLS select-own).

import { getSupabaseBrowser } from '../supabase/client';
import { eventsStorage, flightsStorage, hotelsStorage, restaurantsStorage } from '../storage';
import type { ExistingBookings } from './duplicates';
import type { CommitPayload, StoredExtracted } from './stored';
import { StoredIssueSchema, parseStored } from './stored';
import type { BookingCategory, TargetTable } from './types';

const ERRORS: Record<string, string> = {
  smart_import_disabled: 'הייבוא החכם מושבת כרגע.',
  rate_limited: 'הגעת למגבלת הייבואים היומית. אפשר לנסות שוב מחר.',
  too_many_items: 'נמצאו יותר מדי הזמנות בייבוא אחד. נסו לפצל את הטקסט.',
  text_too_long: 'הטקסט ארוך מדי לייבוא אחד.',
  user_quota_exceeded: 'נגמר נפח האחסון שלך לייבוא. אפשר למחוק מקורות ישנים בהיסטוריית הייבוא.',
  app_quota_exceeded: 'נפח האחסון הכולל של האפליקציה לייבוא מלא. נסו שוב מאוחר יותר.',
  trip_not_found: 'הטיול לא נמצא או שאינו שייך לך.',
  item_not_found: 'הפריט לא נמצא.',
  item_reverted: 'הפריט כבר בוטל.',
  import_reverted: 'הייבוא כבר בוטל.',
  booking_not_found: 'ההזמנה הקיימת לא נמצאה (ייתכן שנמחקה).',
  invalid_date: 'אחד התאריכים אינו תקין.',
  not_authenticated: 'יש להתחבר כדי להשתמש בייבוא חכם.',
  file_too_large: 'הקובץ גדול מדי (עד 10MB).',
  unsupported_file_type: 'סוג הקובץ אינו נתמך.',
  source_not_reserved: 'שמירת הקובץ המקורי לא הושלמה. נסו שוב.',
  invalid_file: 'הקובץ אינו תקין.',
};

export class SmartImportError extends Error {}

function toError(err: unknown): SmartImportError {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code === 'PGRST202' || e?.code === '42883' || e?.code === 'PGRST205') {
    return new SmartImportError('מסד הנתונים אינו מעודכן. יש להריץ את קובץ ההגירה supabase/migrations/2026_12_08_smart_import.sql ו-2026_12_09_smart_import_files.sql.');
  }
  const msg = e?.message ?? '';
  const key = Object.keys(ERRORS).find(k => msg.includes(k));
  return new SmartImportError(key ? ERRORS[key] : `שגיאה בייבוא: ${msg || 'לא ידועה'}`);
}

export function client() {
  const supabase = getSupabaseBrowser();
  if (!supabase) throw new SmartImportError('ייבוא חכם דורש חיבור לחשבון.');
  return supabase;
}

export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw toError(error);
  return data as T;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function newRequestId(): string {
  return crypto.randomUUID();
}

export type ItemResult = 'saved' | 'needs_review' | 'duplicate' | 'skipped' | 'failed';

export interface CommitResult {
  import_id: string;
  replayed: boolean;
  items?: Array<{ item_id: string; position: number; result: ItemResult }>;
}

export const commitImport = (p: CommitPayload) => rpc<CommitResult>('smart_import_commit', { p });

export const saveItem = (a: {
  itemId: string; tripId: string; table: TargetTable; booking: Record<string, unknown>;
  fingerprint: string | null; hasExpense: boolean; docCategory: string; docName: string; force?: boolean;
}) => rpc<string>('smart_import_save_item', {
  p_item_id: a.itemId, p_trip_id: a.tripId, p_target_table: a.table, p_booking: a.booking,
  p_fingerprint: a.fingerprint, p_has_expense: a.hasExpense, p_doc_category: a.docCategory,
  p_doc_name: a.docName, p_force: a.force ?? false,
});

export const applyUpdate = (a: { itemId: string; table: TargetTable; targetId: string; patch: Record<string, unknown>; action: 'update' | 'cancel' }) =>
  rpc<string>('smart_import_apply_update', {
    p_item_id: a.itemId, p_target_table: a.table, p_target_id: a.targetId, p_patch: a.patch, p_action: a.action,
  });

export const skipItem = (itemId: string) => rpc<string>('smart_import_skip_item', { p_item_id: itemId });

export type RevertResult =
  | { status: 'reverted'; removed: number; restored: number }
  | { status: 'already_reverted' }
  | { status: 'confirm_required'; modified: Array<{ item_id: string; table: string; id: string }> };

export const revertImport = (importId: string, force = false) =>
  rpc<RevertResult>('smart_import_revert', { p_import_id: importId, p_force: force });

export const deleteSource = (sourceId: string) =>
  rpc<{ status: 'in_use' | 'deleted'; storage_path?: string | null }>('smart_import_delete_source', { p_source_id: sourceId });

// ---------- Loaders (RLS: own rows only) ----------

export interface ImportSummary {
  id: string;
  status: string;
  createdAt: string;
  itemCount: number;
  savedCount: number;
  reviewCount: number;
  duplicateCount: number;
  expenseCount: number;
  revertedAt?: string;
  preferredTripId?: string;
}

export interface ImportItem {
  id: string;
  importId: string;
  sourceId?: string;
  tripId?: string;
  position: number;
  category: BookingCategory;
  status: string;
  action?: string;
  targetTable?: TargetTable;
  targetId?: string;
  fingerprint?: string;
  hasExpense: boolean;
  extracted: StoredExtracted;
  issues: Array<{ field?: string; code: string; message?: string }>;
  duplicateOf?: { table: string; id: string };
}

export interface ImportSource {
  id: string;
  kind: string;
  description?: string;
  byteSize: number;
  createdAt: string;
}

type Row = Record<string, unknown>;

const summaryFromRow = (r: Row): ImportSummary => ({
  id: r.id as string, status: r.status as string, createdAt: r.created_at as string,
  itemCount: r.item_count as number, savedCount: r.saved_count as number, reviewCount: r.review_count as number,
  duplicateCount: r.duplicate_count as number, expenseCount: r.expense_count as number,
  revertedAt: (r.reverted_at as string) ?? undefined, preferredTripId: (r.preferred_trip_id as string) ?? undefined,
});

function itemFromRow(r: Row): ImportItem | null {
  const extracted = parseStored(r.extracted);
  if (!extracted) return null;
  const issues = Array.isArray(r.issues) ? r.issues.filter(i => StoredIssueSchema.safeParse(i).success) : [];
  return {
    id: r.id as string, importId: r.import_id as string, sourceId: (r.source_id as string) ?? undefined,
    tripId: (r.trip_id as string) ?? undefined, position: r.position as number,
    category: r.category as BookingCategory, status: r.status as string, action: (r.action as string) ?? undefined,
    targetTable: (r.target_table as TargetTable) ?? undefined, targetId: (r.target_id as string) ?? undefined,
    fingerprint: (r.fingerprint as string) ?? undefined, hasExpense: !!r.has_expense,
    extracted, issues, duplicateOf: (r.duplicate_of as ImportItem['duplicateOf']) ?? undefined,
  };
}

export async function listImports(limit = 50): Promise<ImportSummary[]> {
  const { data, error } = await client().from('smart_imports').select('*').order('created_at', { ascending: false }).limit(limit);
  if (error) throw toError(error);
  return (data as Row[]).map(summaryFromRow);
}

export async function getImport(importId: string): Promise<{ summary: ImportSummary; items: ImportItem[]; sources: ImportSource[] } | null> {
  const supabase = client();
  const [imp, items, links] = await Promise.all([
    supabase.from('smart_imports').select('*').eq('id', importId).maybeSingle(),
    supabase.from('import_items').select('*').eq('import_id', importId).order('position'),
    supabase.from('smart_import_source_links').select('source_id, import_sources(id, kind, description, byte_size, created_at)').eq('import_id', importId),
  ]);
  if (imp.error) throw toError(imp.error);
  if (!imp.data) return null;
  if (items.error) throw toError(items.error);
  const sources = ((links.data ?? []) as Row[])
    .map(l => l.import_sources as Row | null)
    .filter((s): s is Row => !!s)
    .map(s => ({ id: s.id as string, kind: s.kind as string, description: (s.description as string) ?? undefined, byteSize: s.byte_size as number, createdAt: s.created_at as string }));
  return {
    summary: summaryFromRow(imp.data as Row),
    items: (items.data as Row[]).map(itemFromRow).filter((i): i is ImportItem => !!i),
    sources,
  };
}

export async function getSourceText(sourceId: string): Promise<string | null> {
  const { data, error } = await client().from('import_sources').select('raw_text').eq('id', sourceId).maybeSingle();
  if (error) throw toError(error);
  return (data?.raw_text as string) ?? null;
}

export async function loadExistingBookings(tripIds: string[]): Promise<Record<string, ExistingBookings>> {
  const entries = await Promise.all(tripIds.map(async id => {
    const [flights, hotels, restaurants, events] = await Promise.all([
      flightsStorage.getByTrip(id), hotelsStorage.getByTrip(id), restaurantsStorage.getByTrip(id), eventsStorage.getByTrip(id),
    ]);
    return [id, { flights, hotels, restaurants, events }] as const;
  }));
  return Object.fromEntries(entries);
}
