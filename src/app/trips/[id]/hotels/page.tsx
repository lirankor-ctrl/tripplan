'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Flight, Hotel, Trip } from '@/lib/types';
import { flightsStorage, hotelsStorage, tripsStorage } from '@/lib/storage';
import { getTripDefaultDate, sortByDate } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { HotelCard } from '@/components/hotels/HotelCard';
import { SourceViewer } from '@/components/smart-import/SourceViewer';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/LoadingState';
import { HotelForm } from '@/components/hotels/HotelForm';
import { Plus, Hotel as HotelIcon } from 'lucide-react';

export default function HotelsPage() {
  const { id } = useParams<{ id: string }>();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editHotel, setEditHotel] = useState<Hotel | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const [items, t, f] = await Promise.all([
          hotelsStorage.getByTrip(id),
          tripsStorage.getById(id),
          flightsStorage.getByTrip(id),
        ]);
        if (cancelled) return;
        setHotels(items);
        setTrip(t ?? null);
        setFlights(f);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  const tripDefaultDate = useMemo(() => getTripDefaultDate(trip, flights), [trip, flights]);
  const sortedHotels = useMemo(() => sortByDate(hotels, h => h.arrivalDate), [hotels]);

  const handleAdd = async (data: Omit<Hotel, 'id'>) => {
    const h = await hotelsStorage.create(data);
    setHotels(prev => [...prev, h]);
    setShowAdd(false);
  };

  const handleEdit = async (data: Omit<Hotel, 'id'>) => {
    if (!editHotel) return;
    await hotelsStorage.update(editHotel.id, data);
    setHotels(await hotelsStorage.getByTrip(id));
    setEditHotel(null);
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    await hotelsStorage.delete(deleteId);
    setHotels(prev => prev.filter(h => h.id !== deleteId));
    setDeleteId(null);
  };

  return (
    <div className="p-4 md:p-6" dir="rtl">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900">מלונות</h1>
        <Button onClick={() => setShowAdd(true)} size="sm">
          <Plus className="w-4 h-4" />
          הוסף מלון
        </Button>
      </div>

      {loading ? (
        <LoadingState />
      ) : hotels.length === 0 ? (
        <EmptyState
          icon={HotelIcon}
          title="אין מלונות עדיין"
          description="הוסף פרטי לינה לטיול שלך"
          action={<Button onClick={() => setShowAdd(true)}><Plus className="w-4 h-4" />הוסף מלון</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sortedHotels.map(hotel => (
            <HotelCard
              key={hotel.id}
              hotel={hotel}
              onEdit={() => setEditHotel(hotel)}
              onDelete={() => setDeleteId(hotel.id)}
              onShowSource={hotel.importSourceId ? () => setSourceId(hotel.importSourceId!) : undefined}
            />
          ))}
        </div>
      )}

      <SourceViewer sourceId={sourceId} onClose={() => setSourceId(null)} />
      <Modal isOpen={showAdd} onClose={() => setShowAdd(false)} title="הוסף מלון">
        <HotelForm tripId={id} tripDefaultDate={tripDefaultDate} onSubmit={handleAdd} onCancel={() => setShowAdd(false)} />
      </Modal>
      <Modal isOpen={!!editHotel} onClose={() => setEditHotel(null)} title="עריכת מלון">
        {editHotel && <HotelForm tripId={id} initialData={editHotel} onSubmit={handleEdit} onCancel={() => setEditHotel(null)} />}
      </Modal>
      <Modal isOpen={!!deleteId} onClose={() => setDeleteId(null)} title="מחיקת מלון" size="sm">
        <div className="space-y-4 text-center">
          <p className="text-gray-600">האם למחוק את המלון?</p>
          <div className="flex gap-3">
            <Button variant="danger" className="flex-1" onClick={handleDelete}>מחק</Button>
            <Button variant="secondary" className="flex-1" onClick={() => setDeleteId(null)}>ביטול</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
