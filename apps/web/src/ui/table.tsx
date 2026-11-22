import { useMemo, useState, type ReactNode } from 'react';

import { Button, EmptyState } from './core';

export type Column<T> = Readonly<{
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Value used for client-side sorting; omit for unsortable columns. */
  sortValue?: (row: T) => string | number;
  align?: 'left' | 'right' | 'center';
  width?: string;
}>;

/**
 * Dense, keyboard-friendly data table: sortable headers (buttons), client-side paging for the
 * bounded lists the API returns, optional row action on Enter/click.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  empty = 'Nothing to show.',
  pageSize = 25,
  caption,
  searchText,
  searchLabel = 'Filter this list',
}: {
  rows: readonly T[];
  columns: readonly Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: ((row: T) => void) | undefined;
  empty?: string | undefined;
  pageSize?: number | undefined;
  caption?: string | undefined;
  /** Enables a filter box: the text each row is matched against (case-insensitive). */
  searchText?: ((row: T) => string) | undefined;
  searchLabel?: string | undefined;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searchText || q === '') return rows;
    return rows.filter((r) => searchText(r).toLowerCase().includes(q));
  }, [rows, query, searchText]);

  const sorted = useMemo(() => {
    if (sort === null) return filtered;
    const col = columns.find((c) => c.key === sort.key);
    const value = col?.sortValue;
    if (!value) return filtered;
    return [...filtered].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [filtered, columns, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const visible = sorted.slice(safePage * pageSize, safePage * pageSize + pageSize);

  if (rows.length === 0) return <EmptyState title={empty} />;

  return (
    <div className="table-wrap">
      {searchText ? (
        <div className="table-filter">
          <label className="sr-only" htmlFor={`${caption ?? 'table'}-filter`}>
            {searchLabel}
          </label>
          <input
            id={`${caption ?? 'table'}-filter`}
            className="input"
            type="search"
            placeholder={searchLabel}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          <span className="muted">
            {filtered.length} of {rows.length}
          </span>
        </div>
      ) : null}
      {filtered.length === 0 ? <EmptyState title="No rows match the filter." /> : null}
      <table className="table">
        {caption !== undefined ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  style={{ textAlign: c.align ?? 'left', width: c.width }}
                  aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                >
                  {c.sortValue ? (
                    <button
                      type="button"
                      className="th-sort"
                      onClick={() => {
                        setSort((s) =>
                          s?.key === c.key
                            ? { key: c.key, dir: s.dir === 1 ? -1 : 1 }
                            : { key: c.key, dir: 1 },
                        );
                      }}
                    >
                      {c.header}
                      <span aria-hidden="true">{active ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr
              key={rowKey(row)}
              className={onRowClick ? 'row-link' : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onClick={
                onRowClick
                  ? () => {
                      onRowClick(row);
                    }
                  : undefined
              }
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if (e.key === 'Enter') onRowClick(row);
                    }
                  : undefined
              }
            >
              {columns.map((c) => (
                <td key={c.key} style={{ textAlign: c.align ?? 'left' }}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {pages > 1 ? (
        <Pagination
          page={safePage}
          pages={pages}
          total={sorted.length}
          onPage={(p) => {
            setPage(p);
          }}
        />
      ) : null}
    </div>
  );
}

export function Pagination({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <nav className="pagination" aria-label="Pages">
      <span>
        Page {page + 1} of {pages} · {total} rows
      </span>
      <Button
        variant="ghost"
        disabled={page === 0}
        onClick={() => {
          onPage(page - 1);
        }}
      >
        Previous
      </Button>
      <Button
        variant="ghost"
        disabled={page >= pages - 1}
        onClick={() => {
          onPage(page + 1);
        }}
      >
        Next
      </Button>
    </nav>
  );
}
