import { Suspense, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { ImportNav, ImportNavFallback } from '@/components/smart-import/ImportNav';
import { RequireCloudAccount } from '@/components/smart-import/RequireCloudAccount';

export default function ImportLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50" dir="rtl">
      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-xl md:text-2xl font-bold text-gray-900">
            <Sparkles className="w-6 h-6 text-indigo-500" />ייבוא חכם
          </h1>
          <Suspense fallback={<ImportNavFallback />}><ImportNav /></Suspense>
        </div>
        {/* Pages read ?trip= (the trip the import was opened from). */}
        <RequireCloudAccount><Suspense>{children}</Suspense></RequireCloudAccount>
      </div>
    </div>
  );
}
