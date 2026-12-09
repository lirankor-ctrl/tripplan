'use client';
// Batch of uploaded files: validated by their bytes, de-duplicated by hash,
// text extracted one file at a time (OCR is heavy), then imported one by
// one. One file failing never affects the others.

import { useCallback, useEffect, useRef, useState } from 'react';
import { checkFile, FILE_PROBLEM_TEXT, safeFileName, type DetectedType } from '@/lib/smart-import/files/signature';
import { FILE_LIMITS } from '@/lib/smart-import/files/limits';
import { fileErrorText, FileImportError } from '@/lib/smart-import/files/errors';
import { sha256OfBlob } from '@/lib/smart-import/files/storage';
import type { FileExtraction } from '@/lib/smart-import/files/extractFile';
import { newRequestId } from '@/lib/smart-import/api';
import { runSmartImport } from '@/lib/smart-import/importFlow';
import { useLeaveGuard } from './useImportNav';

export type JobStatus =
  | 'queued' | 'extracting' | 'ready' | 'importing'
  | 'saved' | 'review' | 'duplicate' | 'no_booking' | 'failed' | 'cancelled' | 'skipped';

export interface FileJob {
  id: string;
  file: File;
  name: string;
  type?: DetectedType;
  sha256?: string;
  status: JobStatus;
  progress: number;                      // 0–1
  stage?: string;
  text: string;
  edited: boolean;
  extraction?: FileExtraction;
  error?: string;
  failedAt?: 'extract' | 'import';
  notes?: string[];
  requestId: string;
  importId?: string;
  counts?: { saved: number; review: number; duplicate: number };
  originalStored?: boolean;
}

export const DONE: JobStatus[] = ['saved', 'review', 'duplicate', 'no_booking', 'failed', 'cancelled', 'skipped'];

export function useFileQueue(preferredTripId?: string) {
  const [jobs, setJobs] = useState<FileJob[]>([]);
  const jobsRef = useRef<FileJob[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const extracting = useRef(false);
  const importing = useRef(false);
  // Files still processing, or recognised but not imported yet.
  useLeaveGuard(jobs.some(j => ['queued', 'extracting', 'ready', 'importing'].includes(j.status)));

  const commit = (next: FileJob[]) => { jobsRef.current = next; setJobs(next); };
  const update = useCallback((id: string, patch: Partial<FileJob>) => {
    commit(jobsRef.current.map(j => (j.id === id ? { ...j, ...patch } : j)));
  }, []);
  const get = (id: string) => jobsRef.current.find(j => j.id === id);

  // Stop all work when the page is left.
  useEffect(() => {
    const map = controllers.current;
    return () => { for (const c of map.values()) c.abort(); };
  }, []);

  const pump = useCallback(async () => {
    if (extracting.current) return;
    extracting.current = true;
    try {
      for (let job = jobsRef.current.find(j => j.status === 'queued'); job; job = jobsRef.current.find(j => j.status === 'queued')) {
        const id = job.id;
        const ctrl = new AbortController();
        controllers.current.set(id, ctrl);
        update(id, { status: 'extracting', progress: 0, stage: 'מתחיל', error: undefined });
        try {
          const { extractFileText } = await import('@/lib/smart-import/files/extractFile');
          const extraction = await extractFileText(job.file, job.type!, {
            signal: ctrl.signal,
            onProgress: (progress, stage) => { if (get(id)?.status === 'extracting') update(id, { progress, stage }); },
          });
          if (get(id)?.status === 'extracting') {
            update(id, { status: 'ready', progress: 1, stage: undefined, text: extraction.text, extraction, edited: false });
          }
        } catch (e) {
          const cancelled = e instanceof FileImportError && e.code === 'cancelled';
          update(id, { status: cancelled ? 'cancelled' : 'failed', error: cancelled ? undefined : fileErrorText(e), failedAt: 'extract', stage: undefined });
        } finally {
          controllers.current.delete(id);
        }
      }
    } finally {
      extracting.current = false;
    }
  }, [update]);

  const addFiles = useCallback(async (list: FileList | File[]) => {
    const files = [...list];
    const room = FILE_LIMITS.maxFiles - jobsRef.current.filter(j => j.status !== 'cancelled').length;
    const accepted: FileJob[] = [];
    for (const [i, file] of files.entries()) {
      const base: FileJob = {
        id: newRequestId(), file, name: safeFileName(file.name), status: 'queued', progress: 0,
        text: '', edited: false, requestId: newRequestId(),
      };
      if (i >= room) {
        accepted.push({ ...base, status: 'skipped', error: `אפשר לייבא עד ${FILE_LIMITS.maxFiles} קבצים בכל פעם.` });
        continue;
      }
      const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      const check = checkFile(file.size, head);
      if ('problem' in check) {
        accepted.push({ ...base, status: 'failed', failedAt: 'extract', error: FILE_PROBLEM_TEXT[check.problem] });
        continue;
      }
      const sha256 = await sha256OfBlob(file);
      const twin = [...jobsRef.current, ...accepted].find(j => j.sha256 === sha256 && j.status !== 'cancelled');
      accepted.push(twin
        ? { ...base, type: check.type, sha256, status: 'skipped', error: `הקובץ זהה ל-"${twin.name}" שכבר ברשימה.` }
        : { ...base, type: check.type, sha256 });
    }
    commit([...jobsRef.current, ...accepted]);
    void pump();
  }, [pump]);

  const cancel = useCallback((id: string) => {
    const c = controllers.current.get(id);
    if (c) c.abort();
    else if (get(id)?.status === 'queued') update(id, { status: 'cancelled' });
  }, [update]);

  const remove = useCallback((id: string) => {
    const j = get(id);
    if (!j || j.status === 'importing' || j.status === 'extracting') return;
    commit(jobsRef.current.filter(x => x.id !== id));
  }, []);

  const retry = useCallback((id: string) => {
    const j = get(id);
    if (!j?.type) return;
    // Import failed / nothing recognised: keep the (possibly corrected) text.
    if ((j.failedAt === 'import' || j.status === 'no_booking') && j.text) update(id, { status: 'ready', error: undefined, notes: undefined });
    else { update(id, { status: 'queued', error: undefined, progress: 0 }); void pump(); }
  }, [pump, update]);

  const setText = useCallback((id: string, text: string) => {
    // Edited text is a different import: new idempotency key.
    update(id, { text: text.slice(0, FILE_LIMITS.maxTextChars), edited: true, requestId: newRequestId() });
  }, [update]);

  const importReady = useCallback(async () => {
    if (importing.current) return;
    importing.current = true;
    try {
      for (const job of jobsRef.current.filter(j => j.status === 'ready')) {
        update(job.id, { status: 'importing', error: undefined });
        try {
          const ex = job.extraction!;
          const r = await runSmartImport({
            text: job.text, requestId: job.requestId, preferredTripId,
            file: {
              file: job.file, kind: job.type!.kind, mime: job.type!.mime, sha256: job.sha256!, name: job.name,
              extraction: { method: ex.method, pages: ex.pages, ocrConfidence: ex.ocr?.confidence, ...(job.edited ? { edited: true } : {}) },
              ocr: ex.ocr,
            },
          });
          if (r.status === 'no_booking') {
            update(job.id, { status: 'no_booking', notes: r.notes });
            continue;
          }
          const items = r.result.items ?? [];
          const counts = {
            saved: items.filter(i => i.result === 'saved').length,
            review: items.filter(i => i.result === 'needs_review').length,
            duplicate: items.filter(i => i.result === 'duplicate').length,
          };
          const status: JobStatus = counts.review || (!items.length && r.result.replayed) ? 'review' : counts.saved ? 'saved' : 'duplicate';
          update(job.id, { status, counts, importId: r.result.import_id, originalStored: r.originalStored });
        } catch (e) {
          // Import errors are already Hebrew (SmartImportError).
          update(job.id, { status: 'failed', failedAt: 'import', error: e instanceof Error && e.message ? e.message : fileErrorText(e) });
        }
      }
    } finally {
      importing.current = false;
    }
  }, [preferredTripId, update]);

  const clearFinished = useCallback(() => {
    commit(jobsRef.current.filter(j => !DONE.includes(j.status)));
  }, []);

  return { jobs, addFiles, cancel, remove, retry, setText, importReady, clearFinished };
}
