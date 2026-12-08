'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { LoadingState } from '@/components/ui/LoadingState';
import { Card, CardBody } from '@/components/ui/Card';
import { Lock } from 'lucide-react';

// Smart Import keeps original confirmations in the user's private cloud
// storage, so it is available to signed-in users only.
export function RequireCloudAccount({ children }: { children: ReactNode }) {
  const { user, loading, configured } = useAuth();
  if (loading) return <LoadingState />;
  if (configured && user) return <>{children}</>;
  return (
    <Card>
      <CardBody className="flex flex-col items-center text-center gap-3 py-10">
        <Lock className="w-8 h-8 text-gray-400" />
        <p className="font-medium text-gray-800">ייבוא חכם זמין למשתמשים מחוברים בלבד</p>
        <p className="text-sm text-gray-500">אישורי ההזמנה נשמרים באופן פרטי בחשבון שלך.</p>
        {configured && <Link href="/login" className="text-sm text-indigo-600 hover:underline">התחברות</Link>}
      </CardBody>
    </Card>
  );
}
