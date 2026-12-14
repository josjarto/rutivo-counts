/**
 * Receptor de conteos agregados anónimos de Rutivo.
 *
 * Recibe POST /counts con { v: 1, days: [{ day, region, opens,
 * departures, routes, incidents }] } y acumula SOLO totales por
 * ciudad/región y día. Rechaza cualquier campo extra (ningún
 * identificador de persona o dispositivo puede entrar), no almacena
 * IP, cabeceras ni ningún dato de la petición.
 *
 * Escrituras acotadas: un único Durable Object agrega en su almacén
 * SQLite y vuelca una foto de los totales a KV como máximo una vez
 * por hora (alarma), es decir ≤24 escrituras KV al día, muy por
 * debajo del límite gratuito de 1.000 escrituras diarias, lleguen
 * los conteos que lleguen.
 *
 * GET /totals?days=21 devuelve los totales agregados recientes
 * (para el resumen semanal). POST con cabecera x-rutivo-test: 1
 * va a una tabla de prueba separada que nunca contamina los totales.
 */

const EVENTS = ['opens', 'departures', 'routes', 'incidents'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const REGION_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_ENTRIES = 100;
const MAX_PER_DAY = 100000;
const SNAPSHOT_MS = 60 * 60 * 1000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
  });
}

/** Valida el cuerpo: solo agregados, ningún campo identificador. */
export function validatePayload(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== 2 || raw.v !== 1 || !Array.isArray(raw.days)) return null;
  if (!raw.days.length || raw.days.length > MAX_ENTRIES) return null;
  const today = new Date(now).toISOString().slice(0, 10);
  const oldest = new Date(now - 31 * 86400000).toISOString().slice(0, 10);
  const out = [];
  for (const d of raw.days) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    const dk = Object.keys(d).sort().join(',');
    if (dk !== 'day,departures,incidents,opens,region,routes') return null;
    if (!DAY_RE.test(d.day) || d.day > today || d.day < oldest) return null;
    if (!REGION_RE.test(d.region)) return null;
    const clean = { day: d.day, region: d.region };
    for (const ev of EVENTS) {
      if (!Number.isInteger(d[ev]) || d[ev] < 0 || d[ev] > MAX_PER_DAY) return null;
      clean[ev] = d[ev];
    }
    if (EVENTS.some((ev) => clean[ev] > 0)) out.push(clean);
  }
  return out.length ? out : null;
}

export class CountsAggregator {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS totals (
      day TEXT NOT NULL, region TEXT NOT NULL,
      opens INTEGER NOT NULL DEFAULT 0, departures INTEGER NOT NULL DEFAULT 0,
      routes INTEGER NOT NULL DEFAULT 0, incidents INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, region))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS test_totals (
      day TEXT NOT NULL, region TEXT NOT NULL,
      opens INTEGER NOT NULL DEFAULT 0, departures INTEGER NOT NULL DEFAULT 0,
      routes INTEGER NOT NULL DEFAULT 0, incidents INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, region))`);
  }

  add(entries, test) {
    const table = test ? 'test_totals' : 'totals';
    for (const d of entries) {
      this.sql.exec(
        `INSERT INTO ${table} (day, region, opens, departures, routes, incidents)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(day, region) DO UPDATE SET
           opens = opens + excluded.opens,
           departures = departures + excluded.departures,
           routes = routes + excluded.routes,
           incidents = incidents + excluded.incidents`,
        d.day, d.region, d.opens, d.departures, d.routes, d.incidents,
      );
    }
  }

  totals(days, test) {
    const table = test ? 'test_totals' : 'totals';
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    return [...this.sql.exec(
      `SELECT day, region, opens, departures, routes, incidents FROM ${table}
       WHERE day >= ? ORDER BY day, region`, since,
    )];
  }

  async snapshot() {
    if (!this.env.COUNTS_KV) return;
    const rows = this.totals(400, false);
    await this.env.COUNTS_KV.put('totals', JSON.stringify({
      updatedAt: new Date().toISOString(), rows,
    }));
  }

  async alarm() {
    await this.snapshot();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/counts') {
      let raw;
      try { raw = await request.json(); } catch (_) { return json({ error: 'json' }, 400); }
      const entries = validatePayload(raw);
      if (!entries) return json({ error: 'invalid' }, 400);
      const test = request.headers.get('x-rutivo-test') === '1';
      this.add(entries, test);
      if (!test) {
        const alarm = await this.state.storage.getAlarm();
        if (!alarm) await this.state.storage.setAlarm(Date.now() + SNAPSHOT_MS);
      }
      return json({ ok: true, accepted: entries.length, test });
    }
    if (request.method === 'GET' && url.pathname === '/totals') {
      const days = Math.max(1, Math.min(400, Number(url.searchParams.get('days')) || 21));
      const test = url.searchParams.get('test') === '1';
      return json({ rows: this.totals(days, test) });
    }
    return json({ error: 'not found' }, 404);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type, x-rutivo-test',
      } });
    }
    const url = new URL(request.url);
    if (url.pathname === '/' && request.method === 'GET') {
      return json({
        service: 'rutivo-counts',
        description: 'Conteos agregados anónimos de Rutivo por ciudad y día. Sin identificadores.',
        endpoints: ['POST /counts', 'GET /totals?days=21'],
      });
    }
    if (url.pathname !== '/counts' && url.pathname !== '/totals') {
      return json({ error: 'not found' }, 404);
    }
    const id = env.COUNTS_DO.idFromName('rutivo-counts');
    return env.COUNTS_DO.get(id).fetch(request);
  },
};
