// CSV import/export for region data. Geography is always the built-in Natural
// Earth data and is never accepted from user input.

export function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

/** Name / ISO / admin-code lookup shared by every CSV importer. */
export function buildMatcher(regions) {
  const byName = new Map(), byCode = new Map();
  for (const r of regions) {
    byName.set(r.name.toLowerCase(), r.key);
    if (r.iso) byCode.set(r.iso.toLowerCase(), r.key);
    if (r.admin) byCode.set(r.admin.toLowerCase(), r.key);
    byCode.set(r.key.toLowerCase(), r.key);
  }
  // Codes win over names, so "Georgia" the country never shadows a state code.
  return (id) => {
    const k = String(id).trim().toLowerCase();
    return byCode.get(k) ?? byName.get(k) ?? null;
  };
}

/**
 * CSV → region data patch. First column matches region name or ISO/admin code;
 * a color-ish column sets fill; every other column becomes a data field.
 */
export function csvToData(text, regions) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error('CSV needs a header row plus at least one data row.');
  const header = rows[0];
  const colorCol = header.findIndex((h) => /^(color|colour|fill|hex)$/i.test(h.trim()));
  const match = buildMatcher(regions);
  const patch = {};
  let matched = 0, missed = [];
  for (const row of rows.slice(1)) {
    const id = (row[0] || '').trim();
    if (!id) continue;
    const key = match(id);
    if (!key) { missed.push(id); continue; }
    matched++;
    const entry = { fields: [] };
    for (let c = 1; c < header.length; c++) {
      const v = (row[c] ?? '').trim();
      if (!v) continue;
      if (c === colorCol) entry.color = v;
      else entry.fields.push({ k: header[c].trim(), v });
    }
    patch[key] = entry;
  }
  return { patch, matched, missed };
}

// --- timeline CSVs -----------------------------------------------------------
// Wide format: region code down the first column, year across the top row, the
// value for that region in that year in the crossing cell.
//
//   Population,2019,2020,2021
//   USA,328.3,331.5,332.0
//   CAN,37.6,38.0,38.2

const YEAR_HEADER = /^-?\d{4}$/;

function yearCells(header) {
  return header.slice(1)
    .map((h, i) => ({ year: String(h ?? '').trim(), column: i + 1 }))
    .filter((c) => YEAR_HEADER.test(c.year));
}

/** True when a CSV's header row is mostly four-digit years. */
export function isTimelineCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2 || rows[0].length < 3) return false;
  const columns = rows[0].length - 1;
  return yearCells(rows[0]).length >= 2 && yearCells(rows[0]).length / columns >= 0.6;
}

// The top-left cell names the series — but real-world exports put "Country Code"
// or "Region name" there, which would end up as the legend's title. Anything
// that only identifies the row is treated as unnamed.
const GENERIC_HEADER = /^(codes?|regions?|country|countries|states?|provinces?|subdivisions?|divisions?|names?|id|iso|iso2|iso3|key|area|geo|location|entity)$/i;
const GENERIC_PHRASE = /\b(code|name|id|iso|key|abbreviation)\b/i;

function isGenericHeader(text) {
  return !text || GENERIC_HEADER.test(text) || GENERIC_PHRASE.test(text);
}

/**
 * Wide year CSV → timeline. Values stay raw strings so the choropleth's own
 * number parsing ("1.2M", "18%", "(3,200)") applies exactly as it does to
 * hand-entered fields.
 */
export function csvToTimeline(text, regions) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error('Timeline CSV needs a header row plus at least one region row.');
  const cells = yearCells(rows[0]);
  if (cells.length < 2) throw new Error('Timeline CSV needs at least two year columns in the top row.');
  const first = String(rows[0][0] ?? '').trim();
  const label = isGenericHeader(first) ? 'Value' : first;
  const match = buildMatcher(regions);
  const years = cells.map((c) => c.year);
  const values = {};
  let matched = 0;
  const missed = [];
  for (const row of rows.slice(1)) {
    const id = (row[0] || '').trim();
    if (!id) continue;
    const key = match(id);
    if (!key) { missed.push(id); continue; }
    const byYear = values[key] || (values[key] = {});
    let any = false;
    for (const c of cells) {
      const v = (row[c.column] ?? '').trim();
      if (!v) continue;
      byYear[c.year] = v;
      any = true;
    }
    if (any) matched++; else delete values[key];
  }
  return { label, years, values, matched, missed };
}

// --- example / template CSVs --------------------------------------------------

const esc = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/**
 * One row per region, each carrying the friendliest code that still round-trips
 * back to that exact region through the importer's own matcher. ISO 3166-2 is
 * preferred, but it is not unique across Natural Earth's admin-1 set (95 of the
 * 4,599 subdivisions share or lack one), so an ambiguous code falls back to the
 * internal key rather than quietly pointing two rows at one region.
 */
function templateRows(regions, detail) {
  const match = buildMatcher(regions);
  return regions
    .map((r) => {
      const code = [r.iso, r.admin, r.key].find((c) => c && match(c) === r.key) || r.key;
      return {
        code,
        name: r.name,
        country: detail === 'provinces' ? (r.feature?.properties?.admin || '') : ''
      };
    })
    .sort((a, b) => a.country.localeCompare(b.country) || a.code.localeCompare(b.code));
}

/** One row per region: its code, its name, and an empty value column to fill. */
export function codesTemplateCSV(regions, detail) {
  const province = detail === 'provinces';
  const header = province ? ['code', 'name', 'country', 'value'] : ['code', 'name', 'value'];
  const lines = [header.join(',')];
  for (const r of templateRows(regions, detail)) {
    lines.push((province ? [r.code, r.name, r.country, ''] : [r.code, r.name, '']).map(esc).join(','));
  }
  return lines.join('\n');
}

/** The same codes in the timeline's wide layout, with a year across the top. */
export function timelineTemplateCSV(regions, detail, years) {
  const lines = [['Value', ...years].map(esc).join(',')];
  for (const r of templateRows(regions, detail)) {
    lines.push([r.code, ...years.map(() => '')].map(esc).join(','));
  }
  return lines.join('\n');
}

export function dataToCSV(data, regions) {
  const keys = new Set();
  Object.values(data).forEach((d) => (d.fields || []).forEach((f) => keys.add(f.k)));
  const cols = ['region', 'color', ...keys];
  const byKey = new Map(regions.map((r) => [r.key, r]));
  const lines = [cols.map(esc).join(',')];
  for (const [key, d] of Object.entries(data)) {
    const r = byKey.get(key);
    const row = [r ? (r.iso || r.name) : key, d.color || ''];
    for (const k of keys) row.push((d.fields || []).find((f) => f.k === k)?.v || '');
    lines.push(row.map((v) => esc(String(v))).join(','));
  }
  return lines.join('\n');
}
