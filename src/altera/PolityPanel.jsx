import { useMemo, useRef, useState } from 'react';
import {
  absorbPolity,
  assignNaturalEarthCountry,
  clearPolarCutoffs,
  createPolityFromNaturalEarthCountry,
  fillPolarCutoffs,
  mergePolities,
  snapCountryToNaturalEarthBorder,
  splitPolityPieces
} from './polityExtract.js';
import { EditorIcon } from './EditorIcons.jsx';
import { ColorPicker } from '../ui/common/ColorPicker.jsx';
import { SearchableSelect } from '../ui/common/SearchableSelect.jsx';

const formatArea = (km2) => (km2 >= 1e6 ? `${(km2 / 1e6).toFixed(1)}M km²` : `${Math.round(km2 || 0).toLocaleString()} km²`);

/** Side panel: the selected polity and the full list first, map-wide settings folded below. */
export function PolityPanel({
  doc, earthMask, alignment, selected, onSelect, onToggleSelect, onCommit, onUpdateSelected, onAddPolity,
  mergeChecks, setMergeChecks,
  extractOptions, onChangeExtractOptions, onReExtract,
  worldName, onChangeWorldName, onReplace, onBack, onImportWorld
}) {
  const [search, setSearch] = useState('');
  const [northCutoffLat, setNorthCutoffLat] = useState(() => {
    const raw = doc?.coverage?.maxLat ?? alignment?.maxLat ?? 75;
    return Math.max(45, Math.min(88, Math.round(raw >= 85 ? 75 : raw)));
  });
  const [southCutoffLat, setSouthCutoffLat] = useState(() => {
    const raw = doc?.coverage?.minLat ?? alignment?.minLat ?? -60;
    return Math.max(-88, Math.min(-40, Math.round(raw <= -85 ? -60 : raw)));
  });
  const [neCountryIdx, setNeCountryIdx] = useState('');
  const [lastSmoothLevel, setLastSmoothLevel] = useState('gentle');
  const neRef = useRef(null);

  const naturalEarthCountryOptions = useMemo(() => {
    if (!earthMask?.names?.length) return [];
    return earthMask.names
      .map((name, idx) => ({ value: String(idx), label: name }))
      .filter((o) => o.label)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [earthMask]);

  const unassignedLandCells = useMemo(() => {
    if (!earthMask?.land || !doc?.labels) return 0;
    const { land } = earthMask;
    const { labels } = doc;
    let cnt = 0;
    const n = Math.min(land.length, labels.length);
    for (let i = 0; i < n; i++) if (land[i] && labels[i] === 0) cnt++;
    return cnt;
  }, [doc, earthMask]);

  const handleMergeInto = (targetId) => {
    if (!selected || !targetId || targetId === selected.id) return;
    const next = mergePolities(doc, earthMask, [selected.id], Number(targetId));
    onCommit(next);
    onSelect(Number(targetId));
  };

  const handleBatchMerge = () => {
    const ids = [...mergeChecks];
    if (ids.length < 2) return;
    const target = selected && mergeChecks.has(selected.id) ? selected.id : ids[0];
    const next = mergePolities(doc, earthMask, ids, target);
    onCommit(next);
    onSelect(target);
    setMergeChecks(new Set());
  };

  const handleSplitSelected = () => {
    if (!selected) return;
    const next = splitPolityPieces(doc, earthMask, selected.id, 14);
    if (next.polities.length > doc.polities.length) onCommit(next);
  };

  const handleAbsorbSelected = () => {
    if (!selected || doc.polities.length <= 1) return;
    const next = absorbPolity(doc, earthMask, selected.id);
    onCommit(next);
    if (next.polities[0]) onSelect(next.polities[0].id);
  };

  const handleFillUnmappedOnly = () => {
    if (!unassignedLandCells) return;
    const next = fillPolarCutoffs(doc, earthMask, { fillNorth: true, fillSouth: true });
    if (next !== doc) onCommit(next);
  };

  const handleFillPolar = ({ fillNorth, fillSouth }) => {
    const next = fillPolarCutoffs(doc, earthMask, {
      fillNorth,
      fillSouth,
      northLat: fillNorth ? northCutoffLat : null,
      southLat: fillSouth ? southCutoffLat : null
    });
    if (next !== doc) onCommit(next);
  };

  const handleClearPolar = () => {
    const next = clearPolarCutoffs(doc, earthMask, {
      northLat: northCutoffLat,
      southLat: southCutoffLat
    });
    if (next !== doc) onCommit(next);
  };

  const selectedNeIdx = neCountryIdx === '' ? -1 : Number(neCountryIdx);
  const selectedNeName = selectedNeIdx >= 0 ? (earthMask?.names?.[selectedNeIdx] || '') : '';

  const handleAssignNeToSelected = () => {
    if (selectedNeIdx < 0 || !selected) return;
    const next = assignNaturalEarthCountry(doc, earthMask, selectedNeIdx, selected.id);
    if (next !== doc) onCommit(next);
  };

  const handleAddNeAsPolity = () => {
    if (selectedNeIdx < 0) return;
    const { doc: next, polity } = createPolityFromNaturalEarthCountry(doc, earthMask, selectedNeIdx);
    if (polity && next !== doc) {
      onCommit(next);
      onSelect(polity.id);
    }
  };

  const handleSnapNeCountry = () => {
    if (selectedNeIdx < 0) return;
    const next = snapCountryToNaturalEarthBorder(doc, earthMask, selectedNeIdx);
    if (next !== doc) onCommit(next);
  };

  const selectTerritoryForNe = (name) => {
    const idx = earthMask?.names?.indexOf(name) ?? -1;
    if (idx < 0) return;
    setNeCountryIdx(String(idx));
    if (neRef.current) {
      neRef.current.open = true;
      neRef.current.scrollIntoView({ block: 'nearest' });
    }
  };

  const borderSmoothing = extractOptions?.borderSmoothing ?? 'gentle';
  const smoothingEnabled = borderSmoothing !== 'off';
  const setBorderSmoothing = (mode) => {
    if (mode !== 'off') setLastSmoothLevel(mode);
    onChangeExtractOptions({ ...extractOptions, borderSmoothing: mode });
  };

  const filteredPolities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return doc.polities;
    return doc.polities.filter((p) => (
      p.name.toLowerCase().includes(q)
      || (p.code || '').toLowerCase().includes(q)
      || (p.territories || []).some((t) => t.toLowerCase().includes(q))
    ));
  }, [doc.polities, search]);

  return (
    <aside className="altera-side-panel altera-polity-panel" aria-label="Polities">
      <div className="altera-panel-scroll">
        {onChangeWorldName && <input
          type="text"
          className="altera-world-title"
          aria-label="World title"
          value={worldName}
          onChange={(e) => onChangeWorldName(e.target.value)}
          placeholder="Name your world"
        />}

        {unassignedLandCells > 0 && (
          <div className="altera-notice">
            <span>Some land belongs to no polity.</span>
            <button className="btn" onClick={handleFillUnmappedOnly} title="Extend neighboring polities over unmapped land">Fill it</button>
          </div>
        )}

        {selected && (
          <section className="altera-selected-card" aria-label="Selected polity">
            <div className="altera-polity-inputs">
              <ColorPicker label="Polity" value={selected.color} onChange={(e) => onUpdateSelected({ color: e.target.value })} />
              <input
                type="text"
                aria-label="Polity name"
                value={selected.name}
                onChange={(e) => onUpdateSelected({ name: e.target.value })}
                placeholder="Polity name"
              />
              <input
                type="text"
                className="altera-code-input"
                aria-label="Polity code"
                value={selected.code || ''}
                onChange={(e) => onUpdateSelected({ code: e.target.value.toUpperCase().slice(0, 6) })}
                placeholder="CODE"
              />
            </div>
            <span className="dim small">{formatArea(selected.areaKm2)}</span>
            {selected.territories?.length > 0 && (
              <div className="altera-territory-chips" aria-label="Territories held">
                {selected.territories.map((t) => (
                  <button key={t} type="button" className="altera-territory-tag"
                    title={`Use ${t}'s real borders`} onClick={() => selectTerritoryForNe(t)}>
                    {t}
                  </button>
                ))}
              </div>
            )}
            <input
              type="text"
              aria-label="Polity notes"
              value={selected.notes || ''}
              onChange={(e) => onUpdateSelected({ notes: e.target.value })}
              placeholder="Notes, alliance, ideology…"
            />
            <div className="altera-btn-row">
              <button className="btn" onClick={handleSplitSelected} title="Make each disconnected territory its own polity">Split pieces</button>
              <button className="btn" disabled={doc.polities.length <= 1} onClick={handleAbsorbSelected}
                title="Remove this polity and give its land to its neighbors">Absorb</button>
            </div>
            {doc.polities.length > 1 && (
              <SearchableSelect
                aria-label="Merge into another polity"
                value=""
                onChange={(e) => handleMergeInto(e.target.value)}
                placeholder="Merge into…"
                searchPlaceholder="Search polities…"
                options={doc.polities.filter((p) => p.id !== selected.id).map((p) => ({
                  value: String(p.id),
                  label: p.name,
                  keywords: `${p.code} ${(p.territories || []).join(' ')}`
                }))}
              />
            )}
          </section>
        )}

        <section className="altera-polity-list-section" aria-label="All polities">
          <div className="altera-selected-head">
            <h3>Polities <span className="dim">{doc.polities.length}</span></h3>
            <button className="btn altera-icon-btn" onClick={onAddPolity}><EditorIcon name="plus" />New</button>
          </div>
          {doc.polities.length > 8 && (
            <input type="search" aria-label="Filter polities" value={search}
              onChange={(e) => setSearch(e.target.value)} placeholder="Filter by name or territory…" />
          )}
          {mergeChecks.size >= 2 && (
            <div className="altera-btn-row">
              <button className="btn primary wide" onClick={handleBatchMerge}>Merge {mergeChecks.size} polities</button>
              <button className="btn" onClick={() => setMergeChecks(new Set())}>Clear</button>
            </div>
          )}
          <ul className="altera-polity-list">
            {filteredPolities.map((p) => {
              const isActive = p.id === selected?.id || mergeChecks.has(p.id);
              return (
                <li key={p.id} className={`altera-polity-row ${isActive ? 'active' : ''}`}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${p.name}`}
                    checked={mergeChecks.has(p.id)}
                    onChange={(e) => {
                      const { checked } = e.target;
                      setMergeChecks((prev) => {
                        const next = new Set(prev);
                        if (checked) next.add(p.id);
                        else next.delete(p.id);
                        return next;
                      });
                    }}
                  />
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey) onToggleSelect?.(p.id);
                      else onSelect(p.id);
                    }}
                    title={`${p.name} (Ctrl-click to multi-select)`}
                  >
                    <span className="altera-swatch" style={{ background: p.color }} />
                    <span className="altera-polity-name">{p.name}</span>
                    <span className="dim small altera-polity-code">{formatArea(p.areaKm2)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!filteredPolities.length && <p className="dim small">No polity matches “{search}”.</p>}
        </section>

        <section className="altera-settings" aria-label="Map settings">
          <h3>Map settings</h3>
          <details className="altera-setting">
            <summary>Border smoothing</summary>
          <label className="check">
            <input
              type="checkbox"
              checked={smoothingEnabled}
              onChange={(e) => setBorderSmoothing(e.target.checked ? lastSmoothLevel : 'off')}
            />
            Smooth custom borders
          </label>
          {smoothingEnabled ? (
            <div className="btn-group wide" role="group" aria-label="Border smoothing strength">
              {[['gentle', 'Gentle'], ['medium', 'Medium'], ['strong', 'Strong']].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`btn ${borderSmoothing === id ? 'active' : ''}`}
                  onClick={() => setBorderSmoothing(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="dim small">Custom borders keep exact unsmoothed grid edges; coastlines still use Natural Earth 10m.</div>
          )}
          </details>

        <details className="altera-setting">
          <summary>Fill cut-off north &amp; south land</summary>
          <p className="dim small">
            For maps cropped near the poles, extend whatever land is colored in across the cut-off north and south regions (keeping Greenland, Canada, and Russia continuous before nearest-neighbor fill).
          </p>
          <label className="control-label">
            North cutoff latitude ({northCutoffLat}°N)
            <input type="range" min={45} max={88} step={1} value={northCutoffLat}
              onChange={(e) => setNorthCutoffLat(Number(e.target.value))} />
          </label>
          <label className="control-label">
            South cutoff latitude ({Math.abs(southCutoffLat)}°S)
            <input type="range" min={-88} max={-40} step={1} value={southCutoffLat}
              onChange={(e) => setSouthCutoffLat(Number(e.target.value))} />
          </label>
          <div className="altera-btn-row">
            <button className="btn" onClick={() => handleFillPolar({ fillNorth: true, fillSouth: true })}
              title="Extend colored territories northward above the North cutoff and southward below the South cutoff">
              Fill N &amp; S
            </button>
            <button className="btn" onClick={() => handleFillPolar({ fillNorth: true, fillSouth: false })}
              title="Extend colored territories northward above the North cutoff">
              Fill North
            </button>
            <button className="btn" onClick={() => handleFillPolar({ fillNorth: false, fillSouth: true })}
              title="Extend colored territories southward below the South cutoff">
              Fill South
            </button>
            <button className="btn" onClick={handleClearPolar}
              title="Clear land outside the North and South cutoffs back to unmapped">
              Clear N/S
            </button>
          </div>
        </details>

        {naturalEarthCountryOptions.length > 0 && (
          <details className="altera-setting" ref={neRef}>
            <summary>Natural Earth borders</summary>
            <p className="dim small">
              Replace custom or blocky borders with verbatim Natural Earth 10m country borders. Choose any country below to assign its real borders to the selected polity, add it as a new polity, or snap it cleanly.
            </p>
            <label className="control-label">
              Country (Natural Earth 10m)
              <SearchableSelect
                aria-label="Natural Earth country"
                value={neCountryIdx}
                onChange={(e) => setNeCountryIdx(e.target.value)}
                options={naturalEarthCountryOptions}
                placeholder="Choose a country…"
                searchPlaceholder="Search countries…"
              />
            </label>
            <div className="altera-btn-row">
              <button
                className="btn"
                disabled={selectedNeIdx < 0 || !selected}
                onClick={handleAssignNeToSelected}
                title={selectedNeName && selected ? `Assign ${selectedNeName}'s exact Natural Earth borders to ${selected.name}` : 'Select a country and polity'}
              >
                Use borders for selected
              </button>
              <button
                className="btn"
                disabled={selectedNeIdx < 0}
                onClick={handleAddNeAsPolity}
                title={selectedNeName ? `Add ${selectedNeName} as a new polity with Natural Earth borders` : 'Select a country'}
              >
                Add as new polity
              </button>
              <button
                className="btn"
                disabled={selectedNeIdx < 0}
                onClick={handleSnapNeCountry}
                title={selectedNeName ? `Snap ${selectedNeName} to its dominant polity using verbatim Natural Earth borders` : 'Select a country'}
              >
                Snap original borders
              </button>
            </div>
          </details>
        )}

        {onReExtract && (
          <details className="altera-setting" open>
            <summary>Detection tolerances &amp; re-run</summary>
            <p className="dim small">
              Tune how borders, province lines, and similar colors are separated, then click Re-detect polities.
            </p>
            <label className="control-label" title="Maximum CIE Lab color distance allowed to merge territories into one polity">
              Color merge sensitivity (ΔE {extractOptions.colorTolerance ?? 18})
              <input type="range" min={6} max={44} step={1} value={extractOptions.colorTolerance ?? 18}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, colorTolerance: Number(e.target.value) })} />
            </label>
            <label className="control-label" title="Maximum hue angle difference allowed when merging muted or dark colors (lower keeps dark greens, teals, and greys separate)">
              Muted-color hue separation ({extractOptions.hueToleranceDeg ?? 21}°)
              <input type="range" min={5} max={60} step={1} value={extractOptions.hueToleranceDeg ?? 21}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, hueToleranceDeg: Number(e.target.value) })} />
            </label>
            <label className="control-label" title="Pixels darker than this brightness (with low saturation) are treated as drawn black borders or text. Lower preserves dark polities; raise for lighter grey outlines.">
              Dark border brightness cutoff ({extractOptions.darkBorderLum ?? 62})
              <input type="range" min={20} max={110} step={2} value={extractOptions.darkBorderLum ?? 62}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, darkBorderLum: Number(e.target.value) })} />
            </label>
            <label className="control-label" title="Maximum stroke width erased as border lines or labels; solid dark territories wider than this are preserved">
              Max border / text thickness ({extractOptions.borderMaxWidth ?? 3} px)
              <input type="range" min={1} max={6} step={1} value={extractOptions.borderMaxWidth ?? 3}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, borderMaxWidth: Number(e.target.value) })} />
            </label>
            <label className="control-label" title="Share of a border that must be a strong drawn line to split same-color neighbors. Raise to ignore internal province lines; lower to split faint national borders.">
              National vs. province border strength ({Math.round((extractOptions.borderBarrierRatio ?? 0.45) * 100)}%)
              <input type="range" min={0} max={90} step={5} value={Math.round((extractOptions.borderBarrierRatio ?? 0.45) * 100)}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, borderBarrierRatio: Number(e.target.value) / 100 })} />
            </label>
            <label className="control-label" title="Smallest territory kept as its own polity (lower preserves tiny states)">
              Min territory size ({extractOptions.minAreaPct ?? 0.02}%)
              <input type="range" min={0.005} max={1.0} step={0.005} value={extractOptions.minAreaPct ?? 0.02}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, minAreaPct: Number(e.target.value) })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.snapNaturalBorders !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, snapNaturalBorders: e.target.checked })} />
              Snap natural borders to Natural Earth 10m
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.separateBorderedPolities !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, separateBorderedPolities: e.target.checked })} />
              Separate same-color countries across drawn borders
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.keepWhiteSeparate !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, keepWhiteSeparate: e.target.checked })} />
              Keep white/neutral bordered countries separate
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.fillCutoffPoles !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, fillCutoffPoles: e.target.checked })} />
              Auto-fill cut-off north &amp; south land
            </label>
            <label className="check">
              <input type="checkbox" checked={extractOptions.cleanTextAndBorders !== false}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, cleanTextAndBorders: e.target.checked })} />
              Erase thin text labels &amp; border lines
            </label>
            <label className="check">
              <input type="checkbox" checked={!!extractOptions.splitDisconnected}
                onChange={(e) => onChangeExtractOptions({ ...extractOptions, splitDisconnected: e.target.checked })} />
              Split disconnected territories into separate polities
            </label>
            <div className="altera-btn-row">
              <button className="btn primary wide" onClick={onReExtract}>Re-detect polities</button>
              <button
                type="button"
                className="btn"
                onClick={() => onChangeExtractOptions({
                  ...extractOptions,
                  colorTolerance: 18,
                  hueToleranceDeg: 21,
                  darkBorderLum: 62,
                  borderMaxWidth: 3,
                  borderBarrierRatio: 0.45,
                  minAreaPct: 0.02
                })}
                title="Reset all detection tolerances to defaults"
              >
                Reset
              </button>
            </div>
          </details>
        )}

        </section>
      </div>

      <div className="altera-actions-footer">
        {onBack && <button className="btn" onClick={onBack}>← Re-align</button>}
        {onReplace && <button className="btn" onClick={onReplace}>Replace map picture</button>}
        <button className="btn primary" onClick={onImportWorld}>{onChangeWorldName ? 'Finish →' : 'Apply borders'}</button>
      </div>
    </aside>
  );
}
