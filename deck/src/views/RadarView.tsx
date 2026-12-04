import { useEffect, useMemo, useState } from 'react';
import { useResource } from '../lib/api';
import { navigate, useSearch } from '../lib/router';
import { deckPaths } from '../lib/paths';
import type { Radar, RadarDetail, RadarItem } from '../lib/types';
import { applyFilters, activeCount, DEFAULTS, itemKey, parseFilters, writeFilters, type Filters } from './radar/filters';
import { FilterPanel, SearchBox } from './radar/FilterPanel';
import { ItemDetail } from './radar/ItemDetail';
import { ItemList } from './radar/ItemList';

/**
 * Radar: issues and pull requests across the projects this home manages.
 * Three columns on a wide screen (filters, list, detail), two on a tablet, and
 * one on a phone where picking an item opens it full width. The filters and the
 * open item live in the address, so a view can be linked and survives a reload.
 */
export function RadarView() {
  const search = useSearch();
  const filters = parseFilters(search);
  const sel = search.get('sel');
  const [refreshing, setRefreshing] = useState(false);
  const radar = useResource<Radar>('/api/radar', 60_000);

  const selected = useMemo(() => radar.data?.items.find((i) => itemKey(i) === sel) ?? null, [radar.data, sel]);
  const detailPath = selected ? `/api/radar/item?repo=${encodeURIComponent(selected.repo)}&kind=${selected.kind}&number=${selected.number}` : null;
  // The open item refreshes faster than the list so a reply or a new check shows up soon.
  const detail = useResource<RadarDetail>(detailPath, 20_000);
  // A summary that was asked for is polled until the reply lands.
  const asked = detail.data?.summary.state === 'asked';

  const items = useMemo(() => (radar.data ? applyFilters(radar.data.items, filters) : []), [radar.data, search.toString()]);
  const go = (mutate: (p: URLSearchParams) => void, replace = true) => {
    const p = new URLSearchParams(location.search);
    mutate(p);
    const q = p.toString();
    navigate(deckPaths.radar + (q ? `?${q}` : ''), { replace });
  };
  const setFilters = (f: Filters) => go((p) => { writeFilters(p, f); });
  const hrefFor = (i: RadarItem) => {
    const p = new URLSearchParams(location.search);
    p.set('sel', itemKey(i));
    return `${deckPaths.radar}?${p}`;
  };
  const refresh = async () => {
    setRefreshing(true);
    try {
      await fetch('/api/radar?refresh=1').then((r) => r.json());
    } catch { /* the next poll reports it */ }
    radar.refresh();
    detail.refresh();
    setRefreshing(false);
  };
  // Poll the open item quickly while it waits on a summary.
  useAskedPoll(asked, detail.refresh);

  const allLabels = radar.data?.repos.find((r) => r.repo === selected?.repo)?.labels ?? [];
  const hasSel = !!sel;
  return (
    <div className={`grid h-full min-h-0 grid-cols-1 ${hasSel ? 'grid-rows-[minmax(0,1fr)]' : 'grid-rows-[auto_minmax(0,1fr)]'} md:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)] xl:grid-cols-[230px_minmax(300px,360px)_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)]`}>
      <div className={hasSel ? 'max-md:hidden' : ''}>
        {radar.data && <FilterPanel radar={radar.data} filters={filters} onChange={setFilters} />}
      </div>
      <section aria-label="Issues and pull requests" className={`flex min-h-0 flex-col md:border-r md:border-border ${hasSel ? 'max-md:hidden' : ''}`}>
        <div className="px-4 pb-2 pt-3"><SearchBox value={filters.q} onChange={(q) => setFilters({ ...filters, q })} /></div>
        <ItemList
          radar={radar.data}
          items={items}
          selected={sel}
          filtered={activeCount(filters) > 0}
          error={radar.data ? null : radar.error}
          loading={radar.loading}
          hrefFor={hrefFor}
          onOpen={(i) => go((p) => p.set('sel', itemKey(i)), false)}
          onRefresh={refresh}
          onClear={() => setFilters(DEFAULTS)}
          refreshing={refreshing}
        />
      </section>
      <section aria-label="Details" className={`min-h-0 md:max-xl:col-start-2 md:max-xl:row-span-2 md:max-xl:row-start-1 ${hasSel ? '' : 'max-md:hidden'}`}>
        <ItemDetail
          detail={detail.data}
          error={detail.error ?? (sel && radar.data && !selected ? 'That item is not in the current list. It may be filtered out or closed.' : null)}
          loading={detail.loading && !!selected}
          onBack={() => go((p) => p.delete('sel'), false)}
          onChanged={() => { radar.refresh(); detail.refresh(); }}
          allLabels={allLabels}
        />
      </section>
    </div>
  );
}

function useAskedPoll(asked: boolean, refresh: () => void) {
  useEffect(() => {
    if (!asked) return;
    const t = setInterval(refresh, 4_000);
    return () => clearInterval(t);
  }, [asked, refresh]);
}
