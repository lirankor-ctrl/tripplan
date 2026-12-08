import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight, Sparkles } from 'lucide-react';
import { RequireCloudAccount } from '@/components/smart-import/RequireCloudAccount';

export default function ImportLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50" dir="rtl">
      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="flex items-center gap-2 text-xl md:text-2xl font-bold text-gray-900">
            <Sparkles className="w-6 h-6 text-indigo-500" />ייבוא חכם
          </h1>
          <Link href="/" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
            <ChevronRight className="w-4 h-4" />לטיולים
          </Link>
        </div>
        <RequireCloudAccount>{children}</RequireCloudAccount>
      </div>
    </div>
  );
}
