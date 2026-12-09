'use client';
// Original files in the PRIVATE 'smart-import-sources' bucket. Paths are
// {user}/{sha256}.{ext}, reserved by the server first; files are only ever
// read back through short-lived signed URLs.

import { client, rpc } from '../api';
import type { FileKind } from './signature';

export const SOURCE_BUCKET = 'smart-import-sources';
const SIGNED_URL_SECONDS = 300;

export interface Reservation {
  source_id: string;
  storage_path: string;
  upload_status: 'pending' | 'uploaded' | 'failed' | 'none';
  existing: boolean;
  cleanup: string[];
}

export async function sha256OfBlob(blob: Blob): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Reserve (or reuse) the stored original, upload it if needed, verify it.
// Returns whether the original is safely stored; a failed upload never
// blocks the import itself (the extracted text is still kept).
export async function storeOriginal(a: { file: Blob; kind: FileKind; mime: string; sha256: string; name: string }): Promise<{ sourceId: string; stored: boolean }> {
  const r = await rpc<Reservation>('smart_import_reserve_file', {
    p: { kind: a.kind, mime_type: a.mime, byte_size: a.file.size, sha256: a.sha256, description: a.name },
  });
  if (r.cleanup?.length) void removeObjects(r.cleanup);
  if (r.upload_status === 'uploaded') return { sourceId: r.source_id, stored: true };
  const { error } = await client().storage.from(SOURCE_BUCKET).upload(r.storage_path, a.file, {
    contentType: a.mime, upsert: false, cacheControl: '3600',
  });
  // "already exists": an earlier attempt uploaded it but never confirmed.
  const ok = !error || /exists|duplicate/i.test(error.message);
  const status = await rpc<string>('smart_import_finish_upload', { p_source_id: r.source_id, p_ok: ok });
  return { sourceId: r.source_id, stored: status === 'uploaded' };
}

export async function removeObjects(paths: string[]): Promise<void> {
  if (!paths.length) return;
  await client().storage.from(SOURCE_BUCKET).remove(paths).catch(() => {});
}

export interface SourceRecord {
  id: string;
  kind: 'text' | 'pdf' | 'image';
  description?: string;
  mimeType?: string;
  rawText?: string;
  storageBucket?: string;
  storagePath?: string;
  uploadStatus: string;
  extraction?: { method?: string; pages?: number; ocrConfidence?: number };
}

export async function getSource(sourceId: string): Promise<SourceRecord | null> {
  const { data, error } = await client().from('import_sources')
    .select('id, kind, description, mime_type, raw_text, storage_bucket, storage_path, upload_status, extraction')
    .eq('id', sourceId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    id: data.id, kind: data.kind, description: data.description ?? undefined, mimeType: data.mime_type ?? undefined,
    rawText: data.raw_text ?? undefined, storageBucket: data.storage_bucket ?? undefined, storagePath: data.storage_path ?? undefined,
    uploadStatus: data.upload_status, extraction: data.extraction ?? undefined,
  };
}

// Short-lived link to the owner's file (RLS: own folder only).
export async function signedUrl(path: string, download?: string): Promise<string> {
  const { data, error } = await client().storage.from(SOURCE_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS, download ? { download } : undefined);
  if (error || !data?.signedUrl) throw new Error('לא ניתן לפתוח את הקובץ המקורי.');
  return data.signedUrl;
}
