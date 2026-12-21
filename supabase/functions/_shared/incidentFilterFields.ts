import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { toInclusiveDateTo } from './dateRangeFilter.ts';

/**
 * Declarative registry for the incidents-list filter fields that map onto a
 * single column with a single operator (category/subcategory/location/
 * facility/priority/status/date range). Both `fetch-incidents`'s list query
 * and its tab-counts query are built by running this SAME registry through
 * `resolveFilterIds` + `applyIncidentFilters` — adding a new filter of this
 * shape means adding one entry here, not editing either query's code.
 *
 * Deliberately NOT covered by this registry (stay hand-written in
 * fetch-incidents/index.ts, on purpose):
 *   - `search` — a free-text OR across ticket_id + several resolved-name-
 *     match id sets, not a single column/operator pair.
 *   - visibility scoping (client_id, created_by/assigned_to) — never
 *     user-controlled, applied unconditionally before any registry logic.
 *   - the `'Reopen'` pseudo-status inside `status`, which maps to a
 *     different column (`reopen`) entirely.
 *   - pagination (`.range`) and sort (`.order`).
 */

export const OVERDUE_DAYS = 30;

export type FilterOperator = 'eq' | 'in' | 'gte' | 'lte' | 'lt';

export interface FilterFieldResolve {
  /** Table to look the name(s) up in, e.g. 'incident_categories'. */
  table: string;
  /** Column on that table holding the display name — almost always 'name'. */
  nameColumn: string;
  /** Whether that table is scoped by client_id. */
  scopeByClient?: boolean;
  /** Whether that table is scoped by client_type_id (only applied when one is given). */
  scopeByClientType?: boolean;
}

export interface FilterFieldDef {
  /** Payload key — matches a ServerFilters field, e.g. 'dateFrom'. */
  key: string;
  /** Column on `incidents` this field filters, e.g. 'date' | 'category_id'. */
  column: string;
  operator: FilterOperator;
  /** Payload value is a string[] (status/priority) rather than a single string. */
  isArray?: boolean;
  /** Present only for name -> id lookups against a joined table. */
  resolve?: FilterFieldResolve;
  /** Applied to the raw payload value before it's used as the query value
   * (e.g. toInclusiveDateTo for dateTo). Only meaningful when `resolve` is absent. */
  transform?: (raw: unknown) => unknown;
}

export const INCIDENT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'category',
    column: 'category_id',
    operator: 'eq',
    resolve: { table: 'incident_categories', nameColumn: 'name', scopeByClient: true, scopeByClientType: true },
  },
  {
    key: 'subcategory',
    column: 'subcategory_id',
    operator: 'in',
    isArray: true,
    resolve: { table: 'incident_subcategories', nameColumn: 'name', scopeByClient: true, scopeByClientType: true },
  },
  {
    key: 'location',
    column: 'location_id',
    operator: 'eq',
    resolve: { table: 'campuses', nameColumn: 'name', scopeByClient: true, scopeByClientType: true },
  },
  {
    key: 'facility',
    column: 'facility_id',
    operator: 'in',
    isArray: true,
    resolve: { table: 'facilities', nameColumn: 'name', scopeByClient: true, scopeByClientType: true },
  },
  {
    key: 'priority',
    column: 'priority_id',
    operator: 'in',
    isArray: true,
    resolve: { table: 'incident_priorities', nameColumn: 'name', scopeByClient: true, scopeByClientType: true },
  },
  {
    key: 'status',
    column: 'status_id',
    operator: 'in',
    isArray: true,
    // incident_status is global (no client_id column) — same as today's code.
    resolve: { table: 'incident_status', nameColumn: 'name' },
  },
  { key: 'dateFrom', column: 'date', operator: 'gte' },
  { key: 'dateTo', column: 'date', operator: 'lte', transform: (raw) => toInclusiveDateTo(raw as string) },
  {
    key: 'overdueOnly',
    column: 'created_at',
    operator: 'lt',
    transform: () => new Date(Date.now() - OVERDUE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  },
];

type ResolvedFilterIds = Record<string, string | string[] | null>;

/**
 * Batches every registry field's name -> id lookup in one Promise.all, keyed
 * by field.key. Call once per request; the result is reused for both the
 * list query and the counts query (neither varies these between the two).
 */
export async function resolveFilterIds(
  supabaseClient: SupabaseClient,
  // deno-lint-ignore no-explicit-any
  payload: Record<string, any>,
  clientId: string,
  clientTypeId: string | undefined,
  fields: FilterFieldDef[] = INCIDENT_FILTER_FIELDS
): Promise<ResolvedFilterIds> {
  const entries = await Promise.all(
    fields
      .filter((f) => f.resolve)
      .map(async (f) => {
        const resolve = f.resolve!;
        const rawValue = payload[f.key];

        if (f.isArray) {
          const names: string[] = (Array.isArray(rawValue) ? rawValue : rawValue ? [rawValue] : []).filter(Boolean);
          if (names.length === 0) return [f.key, []] as const;

          let q = supabaseClient.from(resolve.table).select('id').in(resolve.nameColumn, names);
          if (resolve.scopeByClient) q = q.eq('client_id', clientId);
          if (resolve.scopeByClientType && clientTypeId) q = q.eq('client_type_id', clientTypeId);
          const { data } = await q;
          return [f.key, (data || []).map((r: { id: string }) => r.id)] as const;
        }

        if (!rawValue) return [f.key, null] as const;

        let q = supabaseClient.from(resolve.table).select('id').eq(resolve.nameColumn, rawValue);
        if (resolve.scopeByClient) q = q.eq('client_id', clientId);
        if (resolve.scopeByClientType && clientTypeId) q = q.eq('client_type_id', clientTypeId);
        const { data } = await q.limit(1).maybeSingle();
        return [f.key, data?.id ?? null] as const;
      })
  );

  return Object.fromEntries(entries);
}

export function applyIncidentFilters(
  // deno-lint-ignore no-explicit-any
  query: any,
  // deno-lint-ignore no-explicit-any
  payload: Record<string, any>,
  resolvedIds: ResolvedFilterIds,
  fields: FilterFieldDef[] = INCIDENT_FILTER_FIELDS,
  opts: { skipKeys?: string[] } = {}
  // deno-lint-ignore no-explicit-any
): any {
  const skip = new Set(opts.skipKeys ?? []);

  for (const field of fields) {
    if (skip.has(field.key)) continue;

    if (field.resolve) {
      const resolved = resolvedIds[field.key];
      if (field.isArray) {
        const ids = (resolved as string[] | undefined) ?? [];
        if (ids.length > 0) query = query[field.operator](field.column, ids);
      } else if (resolved) {
        query = query[field.operator](field.column, resolved);
      }
      continue;
    }

    const rawValue = payload[field.key];
    if (!rawValue) continue;
    const value = field.transform ? field.transform(rawValue) : rawValue;
    query = query[field.operator](field.column, value);
  }

  return query;
}
