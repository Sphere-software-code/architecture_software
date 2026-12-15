// Allowed values come from the database's own CHECK constraints, so the importers, the Excel
// template and the Claude prompt can never drift from the schema.
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface Vocab {
  /** 'table.column' → allowed values, e.g. 'measurement.source' → ['tape','laser','app'] */
  values: Map<string, string[]>;
  trades: { id: number; code: string; name: string }[];
}

export async function loadVocab(db: Db): Promise<Vocab> {
  const values = new Map<string, string[]>();
  const r = await db.query(`
    SELECT conrelid::regclass::text AS tbl, pg_get_constraintdef(oid) AS def
      FROM pg_constraint
     WHERE contype = 'c' AND connamespace = 'public'::regnamespace`);
  for (const { tbl, def } of r.rows as { tbl: string; def: string }[]) {
    const m = def.match(/\((\w+) = ANY \(ARRAY\[(.*?)\]\)\)/);
    if (!m) continue;
    const list = [...m[2].matchAll(/'([^']*)'::text/g)].map((x) => x[1]);
    values.set(`${tbl}.${m[1]}`, list);
  }
  const trades = (await db.query('SELECT id, code, name FROM trade ORDER BY sort_order, id')).rows;
  return { values, trades };
}

export function allowed(vocab: Vocab, key: string): string[] {
  const list = vocab.values.get(key);
  if (!list) throw new Error(`No CHECK list for ${key}`);
  return list;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s\-/&]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');

/**
 * Match typed text to one allowed value: exact (ignoring case, spaces, hyphens) or a unique prefix
 * ('bed' → 'bedroom', 'damp' → 'damp_seepage'). Returns the value or an error listing the options.
 */
export function matchChoice(input: string, options: string[]): { value: string } | { error: string } {
  const n = norm(input);
  const exact = options.find((o) => norm(o) === n);
  if (exact) return { value: exact };
  const prefixed = options.filter((o) => norm(o).startsWith(n));
  if (n && prefixed.length === 1) return { value: prefixed[0] };
  return { error: `"${input}" is not one of: ${options.join(', ')}` };
}

/** A trade by code or name ('ac_hvac', 'AC / HVAC', 'electrical', 'Curtains & blinds'). */
export function matchTrade(input: string, vocab: Vocab): { id: number; code: string; name: string } | { error: string } {
  const n = norm(input);
  const t = vocab.trades.find((x) => norm(x.code) === n || norm(x.name) === n)
    ?? (vocab.trades.filter((x) => norm(x.code).startsWith(n)).length === 1
      ? vocab.trades.find((x) => norm(x.code).startsWith(n)) : undefined);
  return t ?? { error: `"${input}" is not a trade. Trades: ${vocab.trades.map((x) => x.code).join(', ')}` };
}
