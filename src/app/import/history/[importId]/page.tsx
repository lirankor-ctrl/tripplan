'use client';
import { useParams } from 'next/navigation';
import { ImportDetail } from '@/components/smart-import/ImportDetail';

export default function ImportDetailPage() {
  const { importId } = useParams<{ importId: string }>();
  return <ImportDetail importId={importId} />;
}
