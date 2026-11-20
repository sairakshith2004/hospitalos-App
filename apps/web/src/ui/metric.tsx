import { formatCount, formatPaise } from '../lib/format';
import { Link } from '../lib/router';

/** One server-computed figure. Never a hard-coded number. */
export function MetricCard({
  label,
  value,
  unit = 'count',
  hint,
  to,
}: {
  label: string;
  value: number;
  unit?: 'count' | 'paise' | undefined;
  hint?: string | null | undefined;
  to?: string | undefined;
}) {
  const body = (
    <>
      <span className="metric-label">{label}</span>
      <span className="metric-value">
        {unit === 'paise' ? formatPaise(value) : formatCount(value)}
      </span>
      {hint ? <span className="metric-hint">{hint}</span> : null}
    </>
  );
  return to ? (
    <Link to={to} className="metric metric-link">
      {body}
    </Link>
  ) : (
    <div className="metric">{body}</div>
  );
}

export function MetricGrid({ children }: { children: React.ReactNode }) {
  return <div className="metric-grid">{children}</div>;
}
