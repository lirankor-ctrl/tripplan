'use client';
import type { MouseEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { confirmLeave } from '@/lib/smart-import/nav';
import { useImportTripId } from './useImportNav';

const guard = (e: MouseEvent) => { if (!confirmLeave()) e.preventDefault(); };

// "חזרה לטיול" (only when opened from a trip) + the existing "לטיולים".
export function ImportNav() {
  const tripId = useImportTripId();
  return (
    <nav className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1" aria-label="ניווט">
      {tripId && (
        <Link href={`/trips/${tripId}`} onClick={guard} data-testid="si-back-to-trip"
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-indigo-600 hover:bg-indigo-50 hover:text-indigo-700">
          <ArrowRight className="w-4 h-4" aria-hidden />חזרה לטיול
        </Link>
      )}
      <Link href="/" onClick={guard} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ChevronRight className="w-4 h-4" aria-hidden />לטיולים
      </Link>
    </nav>
  );
}

// Server-rendered placeholder while search params resolve (same as before).
export function ImportNavFallback() {
  return (
    <Link href="/" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
      <ChevronRight className="w-4 h-4" aria-hidden />לטיולים
    </Link>
  );
}
