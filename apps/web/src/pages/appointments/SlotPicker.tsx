import { availabilitySchema } from '@hospitalos/contracts';

import { api } from '../../lib/api';
import { formatTime } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { EmptyState, ErrorBanner, Spinner } from '../../ui/core';

/** Free slots of one doctor on one hospital date, from the server's schedule and bookings. */
export function SlotPicker({
  doctorId,
  date,
  value,
  onChange,
}: {
  doctorId: string;
  date: string;
  value: string;
  onChange: (slotStart: string) => void;
}) {
  const slots = useApi(
    (signal) =>
      api(`/doctors/${doctorId}/availability`, availabilitySchema, { query: { date }, signal }),
    [doctorId, date],
    doctorId !== '' && date !== '',
  );
  if (doctorId === '' || date === '')
    return <EmptyState title="Choose a doctor and a date to see free times." />;
  if (slots.state === 'error') return <ErrorBanner message={slots.error} onRetry={slots.reload} />;
  if (slots.state === 'loading') return <Spinner label="Checking availability…" />;
  if (slots.data.slots.length === 0)
    return <EmptyState title="No free times on this date.">Try another date or doctor.</EmptyState>;
  return (
    <div className="slot-grid" role="radiogroup" aria-label="Available times">
      {slots.data.slots.map((s) => (
        <button
          key={s.start}
          type="button"
          role="radio"
          aria-checked={value === s.start}
          className={`slot${value === s.start ? ' selected' : ''}`}
          onClick={() => {
            onChange(s.start);
          }}
        >
          {formatTime(s.start)}
        </button>
      ))}
    </div>
  );
}
