'use client';
import { useParams } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { ImportWizard } from '@/components/smart-import/ImportWizard';
import { ImportNav } from '@/components/smart-import/ImportNav';
import { RequireCloudAccount } from '@/components/smart-import/RequireCloudAccount';

// Same wizard, with this trip as the preferred destination for the bookings.
export default function TripImportPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="p-4 md:p-6 max-w-3xl space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-xl md:text-2xl font-bold text-gray-900">
          <Sparkles className="w-6 h-6 text-indigo-500" />ייבוא חכם לטיול
        </h1>
        <ImportNav />
      </div>
      <RequireCloudAccount><ImportWizard preferredTripId={id} /></RequireCloudAccount>
    </div>
  );
}
