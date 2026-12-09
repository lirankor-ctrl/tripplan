// File type detection from the actual bytes (never from the name or the
// browser-reported type alone), plus safe display names. Pure.

import { FILE_LIMITS } from './limits';

export type FileKind = 'pdf' | 'image';
export interface DetectedType { kind: FileKind; mime: string; label: string }

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function detectFileType(head: Uint8Array): DetectedType | null {
  if (head.length < 12) return null;
  // PDF: "%PDF-" within the first bytes (some generators prepend junk).
  const start = ascii(head, 0, Math.min(head.length, 1024));
  if (start.includes('%PDF-')) return { kind: 'pdf', mime: 'application/pdf', label: 'PDF' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', label: 'JPG' };
  if (head[0] === 0x89 && ascii(head, 1, 4) === 'PNG' && head[4] === 0x0d && head[5] === 0x0a) return { kind: 'image', mime: 'image/png', label: 'PNG' };
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp', label: 'WEBP' };
  if (ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (/^(?:heic|heix|hevc|hevx|heim|heis)$/.test(brand)) return { kind: 'image', mime: 'image/heic', label: 'HEIC' };
    if (/^(?:mif1|msf1|heif)$/.test(brand)) return { kind: 'image', mime: 'image/heif', label: 'HEIF' };
  }
  return null;
}

export type FileProblem = 'empty' | 'too_large' | 'unsupported' | 'wrong_kind';

export const FILE_PROBLEM_TEXT: Record<FileProblem, string> = {
  empty: 'הקובץ ריק.',
  too_large: `הקובץ גדול מדי (עד ${FILE_LIMITS.maxFileBytes / 1024 / 1024}MB).`,
  unsupported: 'סוג הקובץ אינו נתמך. אפשר להעלות PDF, JPG, PNG, WEBP או HEIC.',
  wrong_kind: 'סוג הקובץ אינו מתאים לאפשרות שנבחרה.',
};

export function checkFile(size: number, head: Uint8Array, expected?: FileKind): { type: DetectedType } | { problem: FileProblem } {
  if (size <= 0) return { problem: 'empty' };
  if (size > FILE_LIMITS.maxFileBytes) return { problem: 'too_large' };
  const type = detectFileType(head);
  if (!type) return { problem: 'unsupported' };
  if (expected && type.kind !== expected) return { problem: 'wrong_kind' };
  return { type };
}

// Display name only: no folders, no control or markup characters, capped.
// Storage paths never use it (they are {user}/{sha256}.{ext}).
export function safeFileName(name: string, fallback = 'קובץ'): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim();
  return (base || fallback).slice(0, 120);
}
