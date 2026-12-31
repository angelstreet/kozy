import { useCallback } from 'react';
import { apiFetch } from '@/api';
import { useData } from '@/hooks/useData';

export interface Property {
  id: number;
  name: string;
  address: string;
  ical_airbnb?: string;
  ical_booking?: string;
  checkout_time: string;
  checkin_time: string;
  cleaning_mins: number;
  rate: number;
  sunday_rate: number;
  color: string;
  smoobu_apartment_id?: number | null;
  enabled: number;
  purchase_price?: number;
  travaux?: number;
  monthly_charges?: number;
  monthly_revenue?: number;
  credit_mensuel?: number;
}

const NONE: Property[] = [];

export function useProperties() {
  const { data, loading, refresh } = useData<Property[]>('/properties');
  const properties = Array.isArray(data) ? data : NONE;


  const deleteProperty = useCallback(async (id: number) => {
    const res = await apiFetch(`/properties/${id}`, { method: 'DELETE' });
    if (res.ok) await refresh();
    return res.status;
  }, [refresh]);

  const updateProperty = useCallback(async (id: number, data: Partial<Property>) => {
    const res = await apiFetch(`/properties/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const updated = await res.json();
    await refresh();
    return updated;
  }, [refresh]);

  const toggleEnabled = useCallback(async (id: number, enabled: boolean) => {
    await apiFetch(`/properties/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    await refresh();
  }, [refresh]);

  return { properties, loading, refresh, isEmpty: !loading && properties.length === 0, deleteProperty, updateProperty, toggleEnabled };
}
