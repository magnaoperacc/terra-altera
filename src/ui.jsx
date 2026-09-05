import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SWATCHES, getMapPalette } from './palette.js';
import { DEFAULT_CUSTOM_COLORS, RAMPS, formatCell, formatFull, formatNumber, prefixFor, resolveRamp, withPrefix } from './choropleth.js';
import { schemeTableau10 } from 'd3-scale-chromatic';
import { useStore, set, setRegionColor, clearRegionColor, setRegionFields, resetRegion, undo, redo, canUndo, canRedo, commit, getState, activateSeries, DEFAULT_RPM } from './store.js';
import { clampIndex, coverageAt, hasTimeline, switchableFields, timelineExtent, yearAt } from './timeline.js';
import { EXPORT_FORMATS } from './exporter.js';
import { regionCodes, searchRegions } from './geo.js';
import { isBoxFocus } from './focus.js';
import { placeLabels } from './labels.js';

// --- small helpers -----------------------------------------------------------

export function download(filename, dataUrlOrText, mime = 'text/plain') {
  const a = document.createElement('a');
  a.href = dataUrlOrText.startsWith('data:') ? dataUrlOrText
    : URL.createObjectURL(new Blob([dataUrlOrText], { type: mime }));
  a.download = filename;
  a.click();
  if (!dataUrlOrText.startsWith('data:')) setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Hand the browser a Blob (GIF bytes) under a filename. */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// --- shared panel dismissal ----------------------------------------------------

// Every open panel registers here so Escape can be answered by one of them
// rather than by all of them at once.
const openPanels = [];

/**
 * Outside-click and Escape dismissal, shared by every panel in the workspace.
 *
 * Two details do most of the work:
 *
 * A click is a press *and a release in the same place*, not a press. Dismissing
 * on `pointerdown` alone also dismisses on the first pixel of a globe orbit or
 * a map pan, so a panel could not survive the gesture it was opened to watch.
 * Tracking the pair costs one more listener and lets the map be dragged behind
 * an open panel.
 *
 * Focus is never consulted. Native `<select>` popups, colour pickers and file
 * choosers all steal focus and fire blur/focusout with no document-level
 * pointer event at all, so closing on focus loss would make half the controls
 * inside these panels impossible to use.
 *
 * `level` decides who answers Escape when several panels are open: the region
 * panel is a transient response to a click and outranks a panel the user parked
 * open, and the timeline dock — the one panel meant to stay — ranks lowest.
 */
export function useDismiss(ref, onDismiss, { enabled = true, level = 0, guard, ignore } = {}) {
  const latest = useRef(null);
  latest.current = { onDismiss, guard, ignore };

  useEffect(() => {
    if (!enabled) return undefined;
    const entry = { level, at: openPanels.length ? openPanels[openPanels.length - 1].at + 1 : 0 };
    openPanels.push(entry);

    const allowed = () => latest.current.guard?.() !== false;
    const outside = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      if (ref.current?.contains(target)) return false;
      // The section toggles own their own open/closed state; letting the
      // outside handler fire too would close and immediately reopen a panel.
      // `data-panel-keep` marks the floating map controls, which are chrome in
      // the same sense: using one must not dismiss a panel the user left open.
      if (target.closest('[data-panel-nav], [data-panel-keep]')) return false;
      return !latest.current.ignore?.(target);
    };

    let start = null;
    const onDown = (e) => { start = outside(e.target) ? { x: e.clientX, y: e.clientY } : null; };
    const onCancel = () => { start = null; };
    const onUp = (e) => {
      const from = start;
      start = null;
      if (!from || !outside(e.target)) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return; // a drag, not a click
      if (allowed()) latest.current.onDismiss();
    };

    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      const top = openPanels.reduce((best, p) => (
        !best || p.level > best.level || (p.level === best.level && p.at > best.at) ? p : best
      ), null);
      if (top !== entry) return;
      const active = document.activeElement;
      const tag = active?.tagName;
      // Escape inside a field belongs to the field first: it clears or reverts
      // what is being typed, and only a second press closes the panel.
      if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && ref.current?.contains(active)) {
        active.blur();
        return;
      }
      if (!allowed()) return;
      e.stopPropagation();
      latest.current.onDismiss();
    };

    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onKey);
    return () => {
      const i = openPanels.indexOf(entry);
      if (i >= 0) openPanels.splice(i, 1);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, enabled, level]);
}

/** Panel ranks for the Escape stack. Higher answers first. */
export const DISMISS_LEVEL = { dock: 0, panel: 1, region: 2, popover: 3, onboarding: 4 };

export function Toast({ msg }) {
  if (!msg) return null;
  return <div className="toast">{msg}</div>;
}

// --- search ------------------------------------------------------------------

export function SearchBox({ regions, onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const results = q ? searchRegions(regions, q) : [];
  return (
    <div className="search-box">
      <input
        placeholder="Search name / ISO / admin code…"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && results.length > 0 && (
        <div className="search-results">
          {results.map((r) => (
            <button key={r.key} onMouseDown={() => { onPick(r); setQ(''); setOpen(false); }}>
              <span>{r.name}</span>
              <span className="dim">{regionCodes(r).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Arbitrary Label → Value pairs for one region key. */
export function FieldEditor({ regionKey, fields }) {
  const [draftK, setDraftK] = useState('');
  const [draftV, setDraftV] = useState('');

  const updateField = (i, k, v) => setRegionFields(regionKey, fields.map((f, j) => (j === i ? { k, v } : f)));
  const removeField = (i) => setRegionFields(regionKey, fields.filter((_, j) => j !== i));
  const addField = () => {
    if (!draftK.trim()) return;
    setRegionFields(regionKey, [...fields, { k: draftK.trim(), v: draftV.trim() }]);
    setDraftK(''); setDraftV('');
  };

  return (
    <>
      {fields.map((f, i) => (
        <div className="field-row" key={i}>
          <input value={f.k} onChange={(e) => updateField(i, e.target.value, f.v)} placeholder="Label" />
          <input value={f.v} onChange={(e) => updateField(i, f.k, e.target.value)} placeholder="Value" />
          <button className="icon-btn" onClick={() => removeField(i)} title="Remove">✕</button>
        </div>
      ))}
      <div className="field-row">
        <input value={draftK} onChange={(e) => setDraftK(e.target.value)} placeholder="Label (e.g. Population)"
          onKeyDown={(e) => e.key === 'Enter' && addField()} />
        <input value={draftV} onChange={(e) => setDraftV(e.target.value)} placeholder="Value (e.g. 8.4M)"
          onKeyDown={(e) => e.key === 'Enter' && addField()} />
        <button className="icon-btn add" onClick={addField} title="Add field">＋</button>
      </div>
    </>
  );
}

// --- region info/edit panel ----------------------------------------------------

export function RegionPanel({ region, onClose, readOnly = false, isFocus = false, onFocus, onClearFocus }) {
  const data = useStore((s) => s.data);
  const entry = data[region.key] || {};
  const fields = entry.fields || [];
  const ref = useRef(null);
  useDismiss(ref, onClose, { level: DISMISS_LEVEL.region });

  return (
    <aside className="region-panel" ref={ref} role="dialog" aria-label={region.name}>
      <div className="panel-head">
        <div>
          <h2>{region.name}</h2>
          <div className="dim small">{regionCodes(region).join(' · ')}</div>
        </div>
        <button className="icon-btn" onClick={onClose} title="Close" aria-label={`Close ${region.name}`}>✕</button>
      </div>

      {/* Focusing is a framing decision, not an edit, so a view-only visitor
          gets it too — the same reasoning that leaves them search and zoom. */}
      <div className="inline-actions focus-actions">
        {isFocus ? (
          <button className="btn subtle" onClick={onClearFocus}>Clear focus</button>
        ) : (
          <button className="btn" onClick={onFocus}>Focus on {region.name}</button>
        )}
      </div>

      {readOnly ? (
        <div className="panel-section">
          <h3>Data</h3>
          {(fields.length
            ? fields.map((f, i) => <div className="tt-field" key={i}><span className="dim">{f.k}</span> {formatCell(f.v)}</div>)
            : <div className="dim small">No fields attached to this region.</div>)}
          <div className="dim small">This is a view-only visualization, so its data cannot be changed here.</div>
        </div>
      ) : <>
      <div className="panel-section">
        <h3>Color</h3>
        <div className="swatches">
          {SWATCHES.map((c) => (
            <button
              key={c}
              className={`swatch ${entry.color === c ? 'active' : ''}`}
              style={{ background: c }}
              onClick={() => setRegionColor(region.key, c)}
              title={c}
            />
          ))}
          <label className="swatch custom" title="Custom color">
            <input
              type="color"
              value={entry.color || '#888888'}
              onChange={(e) => setRegionColor(region.key, e.target.value)}
            />
            <span>🎨</span>
          </label>
        </div>
        <div className="inline-actions">
          <button className="btn subtle" onClick={() => clearRegionColor(region.key)} disabled={!entry.color}>Clear color override</button>
          <button className="btn subtle" onClick={() => resetRegion(region.key)}>Clear all</button>
        </div>
      </div>

      <div className="panel-section">
        <h3>Data fields</h3>
        <FieldEditor regionKey={region.key} fields={fields} />
      </div>
      </>}
    </aside>
  );
}

// --- tooltip -------------------------------------------------------------------

// Two numbers, written by one passive listener and read when a tooltip opens,
// so the first frame is already in the right place without React seeing any of
// it. Assigning to this is the entire per-mousemove cost of the app.
const pointer = { x: 0, y: 0 };
if (typeof window !== 'undefined') {
  window.addEventListener('mousemove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
}

export function Tooltip({ hover, regionsByKey, data: dataProp }) {
  const box = useRef(null);
  // Followed by writing to the node, and only while something is hovered.
  //
  // This used to hold the pointer in React state and listen for the whole life
  // of the app, so every mouse move anywhere on the page — over the map, the
  // panels, the landing chrome — re-rendered this component, overwhelmingly to
  // render null. On a long session that is millions of renders for nothing.
  useEffect(() => {
    if (!hover) return undefined;
    const place = (x, y) => {
      const node = box.current;
      if (node) node.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
    };
    place(pointer.x, pointer.y);
    const move = (e) => place(e.clientX, e.clientY);
    window.addEventListener('mousemove', move, { passive: true });
    return () => window.removeEventListener('mousemove', move);
  }, [hover]);
  // Subscribing to the timeline here is what makes an open tooltip follow the
  // year: the frame changes, this re-renders, and the headline value moves with
  // it rather than showing whatever year was current when the pointer arrived.
  const { data: stored, timeline, frameIndex, choropleth } = useStore((s) => s);
  const data = dataProp || stored;
  if (!hover) return null;

  if (hover.lake) {
    const lake = hover.lake;
    return (
      <div className="tooltip" ref={box}>
        <strong>{lake.name || 'Lake'}</strong>
        <div className="dim small">Lake{lake.rank ? ` · mapped size rank #${lake.rank}` : ''}</div>
        {lake.area_sqkm && <div className="tt-field"><span className="dim">Approx. area</span> {formatCell(lake.area_sqkm)} km²</div>}
        {lake.admin && <div className="tt-field"><span className="dim">Location</span> {lake.admin}</div>}
      </div>
    );
  }

  const r = regionsByKey.get(hover);
  if (!r) return null;
  const entry = data[r.key] || {};
  const timed = hasTimeline(timeline);
  const series = timeline.label || 'Value';
  const compact = timeline.compactValues !== false;
  const year = timed ? yearAt(timeline, frameIndex) : null;
  const byYear = timed ? (timeline.values || {})[r.key] : null;
  const active = byYear?.[year];

  // "Latest available" only earns its line when it is a different observation
  // from the one already being shown.
  let latest = null;
  if (timed && byYear) {
    for (let i = timeline.years.length - 1; i >= 0; i--) {
      const candidate = timeline.years[i];
      if (byYear[candidate] != null && byYear[candidate] !== '') { latest = candidate; break; }
    }
  }
  const showLatest = latest && latest !== year;

  // The timeline's own value is the headline, so it must not be repeated in the
  // secondary list below it.
  const others = (entry.fields || []).filter((f) => !(timed && f.k === series));

  return (
    <div className="tooltip" ref={box}>
      <strong>{r.name}</strong>
      <div className="dim small">{regionCodes(r).join(' · ')}</div>

      {timed && <>
        <div className="tt-year">{year}</div>
        {active != null && active !== '' ? (
          <div className="tt-primary">
            <span className="dim">{series}</span>
            <strong>{withPrefix(formatCell(active, compact), prefixFor(choropleth, series))}</strong>
          </div>
        ) : (
          <div className="tt-primary empty">No data for {year}</div>
        )}
      </>}

      {others.map((f, i) => (
        <div className="tt-field" key={i}>
          <span className="dim">{f.k}</span> {withPrefix(formatCell(f.v), prefixFor(choropleth, f.k))}
        </div>
      ))}

      {showLatest && (
        <div className="tt-latest">
          <span className="dim">Latest available</span> {latest} · {withPrefix(formatCell(byYear[latest], compact), prefixFor(choropleth, series))}
        </div>
      )}
    </div>
  );
}

// --- theme switch ---------------------------------------------------------------

const SunIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="4.2" />
    <g strokeLinecap="round">
      <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6" />
    </g>
  </svg>
);

// Half-filled display: the OS decides, so half the screen is light and half dark.
const SystemIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="2.8" y="4.5" width="18.4" height="13" rx="2.4" />
    <path d="M12 4.5h6.8a2.4 2.4 0 0 1 2.4 2.4v8.2a2.4 2.4 0 0 1-2.4 2.4H12z" className="icon-fill" />
    <path d="M8.5 20.6h7" strokeLinecap="round" />
  </svg>
);

const MoonIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M20.4 14.6A8.6 8.6 0 0 1 9.4 3.6a8.6 8.6 0 1 0 11 11z" strokeLinejoin="round" />
  </svg>
);

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'system', label: 'System', icon: SystemIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon }
];

/** Segmented light / system / dark control. */
export function ThemeSwitch() {
  const { themePreference, theme } = useStore((s) => s);
  return (
    <div className="theme-switch" role="radiogroup" aria-label="Color theme">
      {THEME_OPTIONS.map((o) => {
        const active = themePreference === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`theme-option ${active ? 'active' : ''}`}
            onClick={() => set({ themePreference: o.value })}
            title={o.value === 'system' ? `Match the system theme (currently ${theme})` : `${o.label} theme`}
            aria-label={o.value === 'system' ? `System theme, currently ${theme}` : `${o.label} theme`}
          >
            {o.icon}
          </button>
        );
      })}
    </div>
  );
}

// --- timeline -------------------------------------------------------------------

export function TimelinePanel({ onPickCSV, onAddCSV, onDownloadTemplate, onClose, readOnly = false }) {
  const { timeline, playing, frameIndex } = useStore((s) => s);
  const loaded = hasTimeline(timeline);
  const index = clampIndex(timeline, frameIndex);
  const extent = useMemo(() => timelineExtent(timeline), [timeline]);
  const seconds = timeline.secondsPerFrame;

  /**
   * Playback and presentation settings, which a view-only visitor is allowed to
   * change: how fast the years advance and whether the numbers are drawn are
   * questions about watching the animation, not about the data.
   *
   * They go through `set` rather than `commit` in that mode, because a visitor
   * has no undo buttons and should not be filling a history they cannot see.
   */
  const updateTimeline = (patch) => {
    const timeline = { ...getState().timeline, ...patch };
    if (readOnly) set({ timeline });
    else commit({ timeline });
  };

  // Switching between imported measures lives here rather than over the map:
  // it changes which years are playing, so it belongs beside the controls that
  // play them.
  const seriesNames = Object.keys(timeline.series || {});
  const chooseSeries = (name) => {
    const st = getState();
    if (name === st.timeline.label) return;
    commit({
      timeline: activateSeries(st.timeline, name),
      choropleth: { ...st.choropleth, field: name, kind: 'numeric', min: null, max: null, midpoint: null }
    });
    // A different measure covers different years; start it from the beginning
    // rather than on a year it may not have at all.
    set({ frameIndex: 0, playing: false });
  };

  // One interval per (playing, seconds) pair; the tick reads the live index so
  // scrubbing mid-playback picks up from wherever the user dropped the handle.
  useEffect(() => {
    if (!playing) return undefined;
    if (!hasTimeline(getState().timeline)) { set({ playing: false }); return undefined; }
    const ms = Math.max(100, seconds * 1000);
    let id = 0;

    const tick = () => {
      const s = getState();
      const count = s.timeline.years.length;
      if (!count) { set({ playing: false }); return; }
      set({ frameIndex: (clampIndex(s.timeline, s.frameIndex) + 1) % count });
    };

    // Stopped while the tab is hidden. A timer keeps firing in a background
    // tab, and each tick here re-merges the year into as many as 4,596 regions,
    // rebuilds the colour model and repaints the globe's vertex buffer — all of
    // it invisible, and all of it still competing for the machine. Switching
    // away from a playing timeline was the most reliable way to make the tab
    // unresponsive on return.
    const sync = () => {
      clearInterval(id);
      id = document.hidden ? 0 : setInterval(tick, ms);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [playing, seconds, timeline.years.length]);

  // The dock is full-width and its height changes with wrapping, so it measures
  // itself and the stage lifts the legend clear of it.
  const dock = useRef(null);
  // Lowest rank in the Escape stack: the dock is the one panel meant to stay
  // open while the map is used, so anything else answers Escape first.
  useDismiss(dock, onClose, { enabled: !!onClose, level: DISMISS_LEVEL.dock });
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    const stage = el.closest('.stage');
    // Border box, not content box: the dock's own padding and border are part
    // of what the legend has to clear.
    const ro = new ResizeObserver(([entry]) => {
      const h = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
      stage?.style.setProperty('--timeline-height', `${h}px`);
    });
    ro.observe(el);
    return () => { ro.disconnect(); stage?.style.removeProperty('--timeline-height'); };
  }, []);

  return (
    <div className="timeline" ref={dock}>
      <div className="timeline-controls">
        <button className="btn" onClick={() => set({ playing: !playing })} disabled={!loaded}
          title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '⏸' : '▶'}
        </button>
        <div className="frame-year" aria-live="polite">{loaded ? yearAt(timeline, index) : '—'}</div>
        <input
          type="range" className="scrubber"
          min={0} max={Math.max(0, timeline.years.length - 1)} step={1}
          value={index} disabled={!loaded}
          aria-label="Year"
          onChange={(e) => set({ playing: false, frameIndex: +e.target.value })}
        />
        <label className="control-label inline seconds-per-frame">
          <input type="number" min={0.1} max={60} step={0.1} value={seconds}
            onChange={(e) => {
              const n = Number(e.target.value);
              updateTimeline({ secondsPerFrame: Number.isFinite(n) && n > 0 ? Math.min(60, n) : 1 });
            }} />
          <span className="dim">sec / frame</span>
        </label>
        {!readOnly && (
          <button className="btn primary" onClick={onPickCSV}
            title={loaded ? 'Import a CSV that replaces the series on screen' : 'Import a CSV of region codes by year'}>
            {loaded ? 'Replace series' : 'Import timeline CSV'}
          </button>
        )}
        {loaded && !readOnly && onAddCSV && (
          <button className="btn" onClick={onAddCSV} title="Import another measure and keep this one">
            Add series
          </button>
        )}
        {loaded && !readOnly && (
          <button className="btn subtle" onClick={() => {
            const st = getState();
            const series = { ...(st.timeline.series || {}) };
            delete series[st.timeline.label];
            const next = Object.keys(series)[0];
            set({ playing: false, frameIndex: 0 });
            // Dropping one of several series falls back to another rather than
            // leaving the switcher pointing at nothing.
            updateTimeline(next
              ? { series, label: next, years: series[next].years, values: series[next].values }
              : { series, years: [], values: {} });
          }}>Clear</button>
        )}
        {onClose && <button className="icon-btn" onClick={onClose} title="Close timeline" aria-label="Close timeline">✕</button>}
      </div>
      <div className="timeline-meta">
        {loaded ? <>
          {/* A choice, or nothing at all. This was a text box that renamed the
              series, which offered an edit where a reader expected a switch and
              stood there saying "Series: Value" when there was only one thing it
              could possibly mean. With one dataset loaded the legend already
              names it; with several, the only useful question is which. */}
          {seriesNames.length > 1 && (
            <label className="control-label inline series-pick" title="Switch which imported series is playing">
              <span className="dim">Series</span>
              <select value={timeline.label} onChange={(e) => chooseSeries(e.target.value)}>
                {seriesNames.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          )}
          <span className="dim">{timeline.years[0]}–{timeline.years[timeline.years.length - 1]} · {timeline.years.length} years</span>
          <span className="dim">{coverageAt(timeline, index)} regions this year</span>
          {extent && (
            <span className="dim" title={`${formatFull(extent.min)} to ${formatFull(extent.max)}`}>
              range {formatNumber(extent.min)} – {formatNumber(extent.max)}
            </span>
          )}
          <label className="check" title="Draw each region's value for the current year on the map">
            <input type="checkbox" checked={!!timeline.showValues}
              onChange={(e) => updateTimeline({ showValues: e.target.checked })} />
            Show numbers
          </label>
          <label className="check" title="18.3T instead of 18,295,019,000,000">
            <input type="checkbox" checked={timeline.compactValues !== false} disabled={!timeline.showValues}
              onChange={(e) => updateTimeline({ compactValues: e.target.checked })} />
            Shorten them
          </label>
          {/* The one control a visitor does not get: unlocking re-fits the ramp
              to each year on its own, which changes how the sharer's data reads
              rather than how it is watched. */}
          <label className="check" title={readOnly
            ? 'The person who shared this chose how the color scale is fitted'
            : 'Fit the color ramp to every year at once so frames stay comparable'}>
            <input type="checkbox" checked={timeline.lockScale !== false} disabled={readOnly}
              onChange={(e) => updateTimeline({ lockScale: e.target.checked })} />
            Lock color scale
          </label>
        </> : <span className="dim">
          {readOnly
            ? 'This shared visualization has no timeline.'
            : <>Import a CSV with region codes down the first column and years across the top row.
              {onDownloadTemplate && <> <button className="link-btn" onClick={onDownloadTemplate}>Download a template</button></>}</>}
        </span>}
      </div>
    </div>
  );
}

// --- area of focus --------------------------------------------------------------

/**
 * Region search for the focus controls. Deliberately not the top bar's
 * `SearchBox`: that one *selects* a region, which opens its data panel, and the
 * two jobs would fight over the same box.
 */
function RegionPicker({ regions, onPick, autoFocus = false, placeholder = 'Search for a country or subdivision…' }) {
  const [q, setQ] = useState('');
  const results = q ? searchRegions(regions, q) : [];
  const choose = (region) => { onPick(region); setQ(''); };
  return (
    <div className="region-picker">
      <input
        type="search"
        value={q}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label="Search for an area to focus on"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) choose(results[0]); }}
      />
      {!!results.length && (
        <div className="picker-results" role="listbox">
          {results.map((r) => (
            <button key={r.key} type="button" onClick={() => choose(r)}>
              <span>{r.name}</span>
              <span className="dim">{regionCodes(r).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
      {!!q && !results.length && <div className="dim small">Nothing matches “{q}”.</div>}
    </div>
  );
}

const DETAIL_LABEL = { countries: 'national', provinces: 'subnational' };

/**
 * The focus indicator over the map: what the map is about, and the three things
 * that can be done about it.
 *
 * A focus whose region belongs to the other detail level is kept rather than
 * dropped — country codes and subdivision codes come from different files — so
 * this also has to be able to say so and offer the way back.
 */
export function FocusBar({ focus, region, regions, detail, onFocus, onClear, onRefit, onShowDetail, onDraw, drawing }) {
  const [changing, setChanging] = useState(false);
  const ref = useRef(null);
  useDismiss(ref, () => setChanging(false), { enabled: changing, level: DISMISS_LEVEL.popover });
  const drawn = isBoxFocus(focus);
  const elsewhere = !drawn && !region && focus.detail && focus.detail !== detail;
  const name = drawn ? focus.name : (region?.name || focus.name || focus.key);

  return (
    <div className={`focus-bar ${elsewhere ? 'inactive' : ''}`} ref={ref} role="status" data-panel-keep>
      <div className="focus-bar-main">
        <span className="cu-label focus-tag">{drawn ? 'Area' : 'Focus'}</span>
        <strong className={`focus-name ${drawn ? 'cd-coordinate' : ''}`}>{name}</strong>
        {elsewhere && (
          <span className="dim small">
            not drawn at the {DETAIL_LABEL[detail]} level
          </span>
        )}
        <div className="focus-bar-actions">
          {elsewhere ? (
            <button className="btn subtle" onClick={onShowDetail}>
              Show {DETAIL_LABEL[focus.detail]}
            </button>
          ) : (
            <button className="btn subtle" onClick={onRefit} title="Frame the focused area again">Refit</button>
          )}
          <button className="btn subtle" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
            Change focus
          </button>
          <button className="btn subtle" onClick={onClear}>Clear focus</button>
        </div>
      </div>
      {changing && (
        <div className="focus-change">
          <RegionPicker
            regions={regions}
            autoFocus
            onPick={(r) => { onFocus(r); setChanging(false); }}
          />
          <button className={`btn ${drawing ? 'active' : ''}`} onClick={() => { setChanging(false); onDraw(); }}>
            {drawing ? 'Drawing…' : 'Draw an area instead'}
          </button>
        </div>
      )}
    </div>
  );
}

/** The same three actions inside Explore, where a focus is first set. */
export function FocusSection({ regions, focus, focused, detail, onFocus, onClearFocus, onRefit, onDraw, drawing }) {
  const [changing, setChanging] = useState(false);
  const drawn = isBoxFocus(focus);

  const drawButton = (
    <button className={`btn ${drawing ? 'active' : ''}`} onClick={() => { setChanging(false); onDraw(); }}
      title="Drag a rectangle on the 2D map; the area applies to the globe too">
      {drawing ? 'Drag on the map…' : 'Draw an area'}
    </button>
  );

  if (drawn) {
    return (
      <div className="panel-section">
        <h3>Area of focus</h3>
        <div className="focus-current">
          <strong>Drawn area</strong>
          <span className="dim small cd-coordinate">{focus.name}</span>
        </div>
        <div className="inline-actions">
          <button className="btn subtle" onClick={onRefit}>Refit view</button>
          {drawButton}
          <button className="btn subtle" onClick={() => { setChanging(false); onClearFocus(); }}>Clear focus</button>
        </div>
        <div className="inline-actions">
          <button className="btn subtle" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>Focus a region instead</button>
        </div>
        {changing && <RegionPicker regions={regions} autoFocus onPick={(r) => { onFocus(r); setChanging(false); }} />}
      </div>
    );
  }
  // Kept but not drawable: the chip over the map says the same thing, and the
  // two must never disagree about whether a focus exists.
  if (focus && !focused) {
    return (
      <div className="panel-section">
        <h3>Area of focus</h3>
        <div className="focus-current">
          <strong>{focus.name || focus.key}</strong>
          <span className="dim small">
            A {DETAIL_LABEL[focus.detail] || 'stored'} area, so it is not drawn at the {DETAIL_LABEL[detail]} level.
          </span>
        </div>
        <div className="inline-actions">
          <button className="btn subtle" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>Change focus</button>
          <button className="btn subtle" onClick={() => { setChanging(false); onClearFocus(); }}>Clear focus</button>
        </div>
        {changing && <RegionPicker regions={regions} autoFocus onPick={(r) => { onFocus(r); setChanging(false); }} />}
      </div>
    );
  }
  return (
    <div className="panel-section">
      <h3>Area of focus</h3>
      {focused ? <>
        <div className="focus-current">
          <strong>{focused.name}</strong>
          <span className="dim small">{regionCodes(focused).join(' · ')}</span>
        </div>
        <div className="inline-actions">
          <button className="btn subtle" onClick={onRefit}>Refit view</button>
          <button className="btn subtle" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>Change focus</button>
          {drawButton}
          <button className="btn subtle" onClick={() => { setChanging(false); onClearFocus(); }}>Clear focus</button>
        </div>
        {changing && <RegionPicker regions={regions} autoFocus onPick={(r) => { onFocus(r); setChanging(false); }} />}
      </> : <>
        <RegionPicker regions={regions} onPick={onFocus} />
        <div className="inline-actions">{drawButton}</div>
        <div className="dim small">
          Highlights one area and dims the geography around it, in both views. Colors, choropleths
          and the timeline are untouched. A drawn area is a longitude/latitude rectangle, so it
          means the same thing on the globe as on the map.
        </div>
      </>}
    </div>
  );
}

// --- explore panel ---------------------------------------------------------------

export function ExplorePanel({ projections, webglOk, regions = [], focus, focused, onFocus, onClearFocus, onRefit, onDraw, drawing }) {
  const { view, projection, detail, layers, rotationsPerMinute } = useStore((s) => s);
  return (
    <>
      <div className="panel-section">
        <h3>View</h3>
        <div className="btn-group wide">
          <button className={`btn ${view === 'globe' ? 'active' : ''}`} disabled={!webglOk}
            onClick={() => set({ view: 'globe' })}>3D globe</button>
          <button className={`btn ${view === 'map' ? 'active' : ''}`}
            onClick={() => set({ view: 'map' })}>2D map</button>
        </div>
        {view === 'map' && (
          <label className="control-label">Projection
            <select value={projection} onChange={(e) => set({ projection: e.target.value })}>
              {Object.entries(projections).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
        )}
        {view === 'globe' && (
          <div className="rotate-controls">
            {/* A rate, not a switch: "off" is simply zero, so one control says
                both whether the globe turns and how fast. */}
            <label className="control-label">Rotations per minute
              <input
                type="number" min={0} max={60} step={0.1}
                value={rotationsPerMinute}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  set({ rotationsPerMinute: Number.isFinite(n) ? Math.max(0, Math.min(60, n)) : 0 });
                }}
              />
            </label>
            <div className="dim small" aria-live="polite">
              {rotationsPerMinute > 0
                ? `One turn every ${(60 / rotationsPerMinute).toFixed(0)} seconds.`
                : 'Still. Set a rate above zero to turn the globe.'}
            </div>
            {rotationsPerMinute === 0 && (
              <button className="btn subtle" onClick={() => set({ rotationsPerMinute: DEFAULT_RPM })}>
                Start turning
              </button>
            )}
          </div>
        )}
      </div>

      <div className="panel-section">
        <h3>Detail</h3>
        <div className="btn-group wide">
          <button className={`btn ${detail === 'countries' ? 'active' : ''}`}
            onClick={() => set({ detail: 'countries', selection: null })}>National</button>
          <button className={`btn ${detail === 'provinces' ? 'active' : ''}`}
            onClick={() => set({ detail: 'provinces', selection: null })}>Subnational</button>
        </div>
        <div className="dim small">
          {detail === 'countries' ? '251 countries.' : '4,596 states, provinces, and other first-level subdivisions.'}
        </div>
      </div>

      <FocusSection
        regions={regions}
        focus={focus}
        focused={focused}
        detail={detail}
        onFocus={onFocus}
        onClearFocus={onClearFocus}
        onRefit={onRefit}
        onDraw={onDraw}
        drawing={drawing}
      />

      <div className="panel-section">
        <h3>Layers</h3>
        {/* One set of layers for both views. The globe has drawn a graticule
            since it had one to draw (see `GlobeView`'s graticule effect); the
            switch was simply never offered there, so the setting could only be
            reached by going to the 2D map and back. It persists with the rest
            of `layers`. */}
        {['rivers', 'lakes', 'graticule'].map((l) => (
          <label className="check" key={l}>
            <input type="checkbox" checked={!!layers[l]}
              onChange={(e) => set({ layers: { ...getState().layers, [l]: e.target.checked } })} />
            {l[0].toUpperCase() + l.slice(1)}
          </label>
        ))}
      </div>
    </>
  );
}

// --- field switch ---------------------------------------------------------------

/**
 * Which column of a multi-column dataset is on the map.
 *
 * Deliberately narrow. It appears only when there is a real choice to make —
 * two or more fields in ordinary imported data — and never while a timeline is
 * loaded, because a timeline's measure is chosen in the timeline dock, beside
 * the controls that play it. Offering both here produced a switch that listed a
 * timeline's placeholder name next to a real column and looked like a bug,
 * because it was one.
 */
export function FieldSwitch({ fields }) {
  const { timeline, choropleth } = useStore((s) => s);
  const options = useMemo(() => switchableFields(fields, timeline), [fields, timeline]);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(ref, () => setOpen(false), { enabled: open, level: DISMISS_LEVEL.popover });

  if (!options.length) return null;

  const choose = (field) => {
    const st = getState();
    commit({
      choropleth: {
        ...st.choropleth,
        field: field.field,
        kind: field.kind,
        ramp: field.kind === 'categorical' ? 'categories' : (st.choropleth.ramp || 'blues'),
        // Clamps and category colours belong to the measure they were set on.
        min: null, max: null, midpoint: null, categoryColors: {}
      }
    });
  };

  return (
    // `data-panel-keep` marks this as chrome rather than "outside": opening it
    // must not dismiss whatever panel the user already had open, which is the
    // whole point of a control that floats over the map.
    <div className={`field-switch ${open ? 'open' : ''}`} ref={ref} data-panel-keep>
      <button
        className="btn field-switch-toggle"
        aria-expanded={open}
        aria-controls="field-switch-list"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="cu-label dim">Showing</span>
        <span className="field-switch-current">{choropleth.field || 'Nothing'}</span>
        <span className="field-switch-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div id="field-switch-list" className="field-switch-list" role="group" aria-label="Field shown on the map">
          {options.map((field) => (
            <button
              key={field.field}
              className={`btn ${choropleth.field === field.field ? 'active' : ''}`}
              aria-pressed={choropleth.field === field.field}
              onClick={() => { choose(field); setOpen(false); }}
            >
              {field.field}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- workspace panel host -------------------------------------------------------

/**
 * One contextual panel at a time. Dismissal is `useDismiss`, the same rules
 * every other panel in the workspace follows; the only thing special here is
 * that unloaded text in the import box asks before it is thrown away.
 */
export function WorkPanel({ title, subtitle, onClose, children, className = '', hasDraft = false, footer }) {
  const ref = useRef(null);
  const opener = useRef(null);

  useEffect(() => {
    opener.current = document.activeElement;
    return () => {
      const node = opener.current;
      // Only pull focus back if the opener is still on the page and the user
      // has not already moved on to something else deliberately.
      if (node && node.isConnected && document.activeElement === document.body) node.focus?.();
    };
  }, []);

  const guard = useCallback(
    () => !hasDraft || window.confirm('Discard the text you have not loaded yet?'),
    [hasDraft]
  );
  useDismiss(ref, onClose, { level: DISMISS_LEVEL.panel, guard });

  return (
    <aside className={`work-panel ${className}`} ref={ref} role="dialog" aria-label={title}>
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <div className="dim small">{subtitle}</div>}
        </div>
        <button className="icon-btn" onClick={onClose} title="Close" aria-label={`Close ${title}`}>✕</button>
      </div>
      <div className="panel-body">{children}</div>
      {footer}
    </aside>
  );
}

/** The five workspace sections, as a toolbar row or a mobile bottom bar. */
export function WorkNav({ items, active, onPick, className = '' }) {
  return (
    <nav className={`work-nav ${className}`} data-panel-nav aria-label="Workspace sections">
      {items.map((item) => (
        <button
          key={item.id}
          className={`work-nav-btn ${active === item.id ? 'active' : ''}`}
          aria-pressed={active === item.id}
          onClick={() => onPick(active === item.id ? null : item.id)}
          title={item.hint}
        >
          <span className="work-nav-icon" aria-hidden="true">{item.icon}</span>
          <span className="work-nav-label">{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

/**
 * First-visit choice. An empty styling panel on a map with no data in it tells
 * a new user nothing, so the workspace opens with three concrete next steps
 * instead.
 */
export function Onboarding({ onExplore, onImport, onExample }) {
  const ref = useRef(null);
  useDismiss(ref, onExplore, { level: DISMISS_LEVEL.onboarding });
  return (
    <div className="onboarding" ref={ref} role="region" aria-label="Getting started">
      <div className="onboarding-head">
        <strong>Welcome to Carta Datum</strong>
        <button className="icon-btn" onClick={onExplore} title="Dismiss" aria-label="Dismiss">✕</button>
      </div>
      <p className="dim small">Start anywhere — nothing you do here leaves your browser.</p>
      <div className="onboarding-actions">
        <button className="btn" onClick={onExplore}>Just explore the map</button>
        <button className="btn" onClick={onImport}>Import my data</button>
        <button className="btn primary" onClick={onExample}>Try an example dataset</button>
      </div>
    </div>
  );
}

// --- value labels over the map ------------------------------------------------

/**
 * The current frame's numbers, drawn over whichever view is showing. Both views
 * expose the same `project` / `onViewChange` pair, so one overlay follows a 3D
 * camera and a 2D pan/zoom alike. Positions are written straight to the DOM
 * rather than through state: a globe drag fires on every frame, and 250 React
 * re-renders per drag is not a thing worth doing.
 */
export function ValueLabels({ apiRef, labels, active, placementRef, onHover }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!active || !labels.length) return;
    const host = ref.current;
    if (!apiRef.current?.onViewChange || !host) return;
    const nodes = [...host.children];

    // Measured once: the text never changes for a given frame, and reading
    // offsetWidth inside the per-frame loop would force a layout per label.
    const boxes = nodes.map((node) => ({ w: node.offsetWidth + 6, h: node.offsetHeight + 2 }));

    const place = () => {
      // Read through the ref every time rather than capturing the API object.
      // Both views rebuild it whenever the viewport or the projection changes,
      // and a captured one goes on projecting through the projection that was
      // fitted to the *previous* size — which put every number a long way from
      // its country after any resize, and kept it there.
      const api = apiRef.current;
      if (!api) return;
      const { width, height } = api.size();
      // The same de-cluttering pass the exporter runs, so a frame drawn from
      // cached geometry cannot disagree with the screen about which numbers
      // survive; see `src/labels.js`.
      const placed = placeLabels(labels, {
        project: (lng, lat) => api.project(lng, lat),
        width,
        height,
        measure: (_label, i) => boxes[i]
      });
      const shown = new Map(placed.map((p) => [p.index, p]));
      nodes.forEach((node, i) => {
        const at = shown.get(i);
        if (at) node.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
        node.style.visibility = at ? 'visible' : 'hidden';
      });
      // A still export draws exactly what survived here, so the image and the
      // screen can never disagree about which numbers are shown.
      if (placementRef) placementRef.current = placed;
    };
    // Placed synchronously, from inside the view-change callback.
    //
    // Deferring to `requestAnimationFrame` looked like the careful thing to do,
    // and it was wrong: d3-zoom writes the map's `<g>` transform during the
    // pointer event, so that transform paints at the end of the current frame
    // while an rAF callback does not run until the start of the next one. The
    // numbers therefore trailed the geography by exactly one frame and visibly
    // slid off their countries for as long as the drag lasted, snapping back on
    // release. The globe had the same lag against its own camera.
    //
    // The work is a projection and a grid lookup per label against a capped 400
    // of them, which is well inside a frame's budget; see `LABEL_LIMIT`.
    const off = apiRef.current.onViewChange(place);
    place();
    return () => {
      off();
      if (placementRef) placementRef.current = [];
    };
  }, [apiRef, labels, active, placementRef]);

  if (!active || !labels.length) return null;
  return (
    // The numbers are their own hit targets. Without that they were holes in
    // the map: a label sits at its region's visual centre, which for a coastal
    // or crescent-shaped country can fall over a neighbour or open water, so
    // pointing at a country's own number showed somebody else's data or none.
    // Each one reports the region it belongs to, whatever it happens to cover.
    <div className="value-labels" ref={ref}>
      {labels.map((l) => (
        <span
          key={l.key}
          style={{ visibility: 'hidden' }}
          onMouseEnter={() => onHover?.(l.key)}
          onMouseLeave={() => onHover?.(null)}
        >{l.text}</span>
      ))}
    </div>
  );
}

// --- share & export ----------------------------------------------------------

const META_FIELDS = [
  ['title', 'Title', 'Global GDP, 1975–2024'],
  ['description', 'Description', 'What a reader should know before looking.'],
  ['source', 'Source', 'World Bank, WDI'],
  ['date', 'Date', '2026-08-30'],
  ['author', 'Author', 'Your name']
];

export function SharePanel({
  onCopyLink, onExport, onCancelExport, onOpenData, exporting, progress, options, setOptions,
  timeline, view, readOnly, shareOptions, setShareOptions, meta, setMeta
}) {
  const timed = hasTimeline(timeline);
  const update = (patch) => setOptions({ ...options, ...patch });
  const format = EXPORT_FORMATS.find((f) => f.id === options.format) || EXPORT_FORMATS[0];
  const gif = options.format === 'gif';
  return (
    <>
      <div className="panel-section">
        <h3>Link</h3>
        <button className="btn primary wide" onClick={onCopyLink}>
          {shareOptions?.viewOnly ? '🔗 Copy view-only link' : '🔗 Copy shareable link'}
        </button>
        <div className="dim small">The data, colors, and view travel inside the URL. Open it anywhere to restore this map.</div>
        {!readOnly && (
          <label className="check">
            <input type="checkbox" checked={!!shareOptions?.viewOnly}
              onChange={(e) => setShareOptions({ ...shareOptions, viewOnly: e.target.checked })} />
            View only — the recipient can explore but not edit
          </label>
        )}
        {!readOnly && !timed && (
          <div className="dim small">The area of focus and the current view travel with the link.</div>
        )}
        {!readOnly && timed && (
          <>
            <label className="check" title="Give the recipient the playback controls, not just the year you are on">
              <input type="checkbox" checked={shareOptions?.interactiveTimeline !== false}
                onChange={(e) => setShareOptions({ ...shareOptions, interactiveTimeline: e.target.checked })} />
              Interactive timeline
            </label>
            <div className="dim small">
              {shareOptions?.interactiveTimeline !== false
                ? 'The dock opens on arrival and the recipient can play, scrub, set the speed, and turn the numbers on. The link opens on the year you are looking at now.'
                : 'The link opens on the year you are looking at now and stays there. The data still travels with it; only the controls are withheld.'}
            </div>
          </>
        )}
        {!readOnly && shareOptions?.viewOnly && (
          <div className="share-meta">
            <div className="dim small">
              Optional. Shown in the banner at the top of the shared view.
            </div>
            {META_FIELDS.map(([key, label, placeholder]) => (
              <label className="control-label" key={key}>{label}
                <input
                  value={meta?.[key] || ''}
                  placeholder={placeholder}
                  onChange={(e) => setMeta({ ...(meta || {}), [key]: e.target.value })}
                />
              </label>
            ))}
            <p className="callout small">
              View-only is a restriction in this interface, not encryption. The data still
              travels inside the link, so anyone determined to read it can. Do not use it for
              anything confidential.
            </p>
          </div>
        )}
      </div>

      <div className="panel-section export-subsection">
        <h3>Export</h3>
        <div className="dim small">
          An image of the view as it is framed right now, or the dataset itself as a file.
        </div>

        <h4>Image</h4>
        <div className="btn-group wide">
          {EXPORT_FORMATS.map((f) => (
            <button key={f.id} className={`btn ${options.format === f.id ? 'active' : ''}`}
              onClick={() => update({ format: f.id })} title={f.hint}>{f.label}</button>
          ))}
        </div>
        <div className="dim small">{format.hint}</div>

        <label className="check">
          <input type="checkbox" checked={options.legend}
            onChange={(e) => update({ legend: e.target.checked })} />
          Include the color scale and legend
        </label>
        <label className="check">
          <input type="checkbox" checked={options.caption} disabled={!timed}
            onChange={(e) => update({ caption: e.target.checked })} />
          Stamp the year {timed ? '' : '(needs a timeline)'}
        </label>

        {!gif && (
          <label className="control-label">Resolution
            <select value={options.scale} onChange={(e) => update({ scale: +e.target.value })}>
              <option value={1}>Screen</option>
              <option value={2}>2× — print</option>
              <option value={3}>3× — poster</option>
            </select>
          </label>
        )}
        {gif && (timed ? <div className="gif-options">
          <div className="dim small">
            {timeline.years.length} frames, {timeline.years[0]}–{timeline.years[timeline.years.length - 1]}. Width is capped for file size.
          </div>
          <label className="control-label">
            Seconds per frame
            <input
              type="number" min={0.05} max={60} step={0.05}
              value={options.gifSeconds ?? timeline.secondsPerFrame}
              onChange={(e) => {
                const n = Number(e.target.value);
                update({ gifSeconds: Number.isFinite(n) && n > 0 ? Math.min(60, n) : null });
              }}
            />
          </label>
          {options.gifSeconds != null && options.gifSeconds !== timeline.secondsPerFrame && (
            <button className="link-btn" onClick={() => update({ gifSeconds: null })}>
              Use the timeline&rsquo;s {timeline.secondsPerFrame}s
            </button>
          )}
          {view === 'globe' ? (
            <>
              <label className="control-label">
                Globe rotation
                <input
                  type="range" min={0} max={12} step={0.5}
                  value={options.gifSpin || 0}
                  aria-valuetext={`${options.gifSpin || 0} degrees per frame`}
                  onChange={(e) => update({ gifSpin: Number(e.target.value) })}
                />
              </label>
              <div className="dim small">
                {options.gifSpin
                  ? `${options.gifSpin}° of longitude per frame — ${Math.round(360 / options.gifSpin)} frames for a full turn.`
                  : 'Still camera. Turn this up to spin the globe as the years advance.'}
              </div>
            </>
          ) : (
            <div className="dim small">Rotation is a 3D setting; switch to the globe to spin the export.</div>
          )}
        </div> : (
          <div className="dim small">Import a timeline CSV first — a GIF animates one frame per year.</div>
        ))}

        <label className="check" title="Leave the focused area's outline and dimming out of the image">
          <input type="checkbox" checked={options.highlight !== false}
            onChange={(e) => update({ highlight: e.target.checked })} />
          Highlight the area of focus
        </label>

        {exporting ? (
          <div className="export-progress">
            <div className="dim small" aria-live="polite">
              {exporting}
              {progress ? ` ${progress.done} of ${progress.total} frames` : ''}
            </div>
            {progress && (
              <progress value={progress.done} max={progress.total}>
                {Math.round((progress.done / progress.total) * 100)}%
              </progress>
            )}
            <button className="btn wide" onClick={onCancelExport}>Cancel export</button>
          </div>
        ) : (
          <button className="btn primary wide" disabled={gif && !timed} onClick={onExport}>
            Export {format.label}
          </button>
        )}
        <div className="dim small">Every export carries the Curious Utilities mark in the top-right corner.</div>

        <h4>Data files</h4>
        <button className="btn wide" onClick={onOpenData}>Open import &amp; export…</button>
        <div className="dim small">
          JSON and CSV downloads of the dataset itself stay beside the importer, so a file you
          export is a file you can load straight back in.
        </div>

        <div className="dim small">Exporting the {view === 'globe' ? '3D globe' : '2D map'} exactly as it is framed right now.</div>
      </div>
    </>
  );
}

// --- data import ---------------------------------------------------------------

/**
 * What is currently loaded, and how to unload it.
 *
 * Rows are derived from the data that actually exists rather than from a list
 * of past imports, so a share link or a restored project lists what it carries
 * even though nothing recorded where it came from. `sources` only supplies the
 * label. Deleting goes through the same state the importers write to, so the
 * map, the legend and the switcher all follow.
 */
export function LoadedData({ onDelete }) {
  const { data, timeline, sources } = useStore((s) => s);
  const rows = [];
  const regionCount = Object.keys(data || {}).length;
  if (regionCount) {
    const from = sources?.data;
    rows.push({
      id: 'data',
      label: from?.name ? `${from.name} loaded` : 'Data Loaded',
      detail: `${regionCount} ${regionCount === 1 ? 'region' : 'regions'}`
    });
  }
  for (const name of Object.keys(timeline.series || {})) {
    const from = sources?.series?.[name];
    rows.push({
      id: `series:${name}`,
      label: from?.name ? `${from.name} loaded` : 'Data Loaded',
      detail: `${name} · ${timeline.series[name].years.length} years`
    });
  }
  if (!rows.length) return null;

  return (
    <div className="panel-section">
      <h3>Loaded data</h3>
      <ul className="loaded-list">
        {rows.map((row) => (
          <li key={row.id} className="loaded-row">
            <span className="loaded-label">
              {row.label}
              <span className="dim small">{row.detail}</span>
            </span>
            <button
              className="icon-btn loaded-delete"
              onClick={() => onDelete(row.id)}
              title={`Remove ${row.label}`}
              aria-label={`Remove ${row.label}`}
            >✕</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DataPanel({
  draft, setDraft, onLoadJSON, onPickCSV, onPickJSON, onExportJSON, onExportCSV,
  onExample, exampleBusy, onDeleteLoaded, jsonError
}) {
  // 'paste' opens the textarea; 'upload' hands straight to the file picker and
  // closes again, because there is nothing further to show once the dialog is
  // up.
  const [mode, setMode] = useState(null);

  const chooseMode = (next) => {
    if (next === 'upload') { setMode(null); onPickJSON(); return; }
    setMode(next === mode ? null : next);
  };

  return (
    <>
      <div className="panel-actions">
        <div className="json-menu">
          <button className="btn primary" aria-expanded={mode === 'paste'}
            onClick={() => setMode(mode ? null : 'menu')}>
            Load JSON <span aria-hidden="true">▾</span>
          </button>
          {mode === 'menu' && (
            <div className="json-menu-list" role="group" aria-label="Load JSON">
              <button className="btn" onClick={() => chooseMode('paste')}>Paste JSON</button>
              <button className="btn" onClick={() => chooseMode('upload')}>Upload</button>
            </div>
          )}
        </div>
        <button className="btn" onClick={onPickCSV}>Upload CSV</button>
        <button className="btn" onClick={onExportJSON}>Download JSON</button>
        <button className="btn" onClick={onExportCSV}>Download CSV</button>
      </div>

      {mode === 'paste' && (
        <div className="json-paste">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)}
            aria-label="JSON to load"
            aria-invalid={!!jsonError}
            placeholder={'{\n  "USA": { "fields": [{ "k": "GDP", "v": "$27.4T" }] }\n}'} />
          {/* Kept on screen when it fails: the point of pasting is to correct
              it, and clearing the box would throw away the thing being fixed. */}
          {jsonError && <div className="warning small" role="alert">{jsonError}</div>}
          <div className="panel-actions">
            <button className="btn primary" disabled={!draft.trim()}
              onClick={() => { if (onLoadJSON(draft)) setMode(null); }}>Load</button>
            <button className="btn subtle" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </div>
      )}

      <LoadedData onDelete={onDeleteLoaded} />

      <div className="panel-section">
        <h3>Example CSVs</h3>
        <div className="dim small">
          Every code the importer accepts, one row per region, with an empty column to fill in.
          Codes are ISO 3166-1 alpha-3 for countries and ISO 3166-2 for subdivisions.
        </div>
        <div className="example-grid">
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('countries', 'codes')}>National codes</button>
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('provinces', 'codes')}>Subnational codes</button>
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('countries', 'timeline')}>National · by year</button>
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('provinces', 'timeline')}>Subnational · by year</button>
        </div>
        {exampleBusy && <div className="dim small">Building the file…</div>}
      </div>
    </>
  );
}

// --- map appearance ------------------------------------------------------------

/**
 * Numbers drawn over the map.
 *
 * Lives beside the colouring controls because that is what it labels: the
 * values shown are the coloured field's own. The flags are stored on
 * `timeline` for the same reason they always were — saved projects have them
 * there, and moving them would silently lose the setting on every existing one.
 */
export function NumbersPanel({ hasField }) {
  const timeline = useStore((s) => s.timeline);
  const update = (patch) => commit({ timeline: { ...getState().timeline, ...patch } });
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={!!timeline.showValues} disabled={!hasField}
          onChange={(e) => update({ showValues: e.target.checked })} />
        Show numbers on the map
      </label>
      <label className="check">
        <input type="checkbox" checked={timeline.compactValues !== false}
          disabled={!hasField || !timeline.showValues}
          onChange={(e) => update({ compactValues: e.target.checked })} />
        Shorten them — 18.3T instead of 18,295,019,000,000
      </label>
      <div className="dim small">
        {hasField
          ? 'The most significant values are drawn first; the rest are dropped where they would overlap.'
          : 'Colour the map by a field first — the numbers shown are that field’s.'}
      </div>
    </>
  );
}

export function AppearancePanel() {
  const { theme, mapColors } = useStore((s) => s);
  const resolved = getMapPalette(theme, mapColors);
  const update = (key, value) => set({ mapColors: { ...getState().mapColors, [key]: value } });
  const rows = [
    ['water', 'Water', 'Ocean, rivers, and lakes use one uniform color.'],
    ['land', 'Default land', 'Used wherever data or a manual override does not set a fill.'],
    ['border', 'Borders', 'Country and province outlines.']
  ];
  return (
    <div className="appearance-block">
      <div className="appearance-list">
        {rows.map(([key, label, help]) => (
          <div className="appearance-row" key={key}>
            <label>
              <input type="color" value={resolved[key]}
                onInput={(e) => update(key, e.currentTarget.value)}
                onChange={(e) => update(key, e.currentTarget.value)} />
              <span><strong>{label}</strong><small>{help}</small></span>
            </label>
            <button className="btn subtle" disabled={!mapColors[key]} onClick={() => update(key, null)}>Theme default</button>
          </div>
        ))}
      </div>
      <button className="btn" onClick={() => set({ mapColors: { water: null, land: null, border: null } })}>Reset all colors</button>
    </div>
  );
}

// --- choropleth controls + legend ---------------------------------------------

export function ChoroplethPanel({ fields }) {
  const choropleth = useStore((s) => s.choropleth);
  const meta = fields.find((f) => f.field === choropleth.field);
  const update = (patch) => commit({ choropleth: { ...getState().choropleth, ...patch } });
  const custom = { ...DEFAULT_CUSTOM_COLORS, ...(choropleth.customColors || {}) };
  const updateCustom = (patch) => update({ customColors: { ...custom, ...patch } });
  const isCustom = !!RAMPS[choropleth.ramp]?.custom;
  const chooseField = (field) => {
    const f = fields.find((x) => x.field === field);
    update({
      field, kind: f?.kind || null,
      ramp: f?.kind === 'categorical' ? 'categories' : 'blues',
      min: null, max: null, midpoint: null, categoryColors: {}
    });
  };
  return (
    <>
      {!fields.length ? (
        <div className="empty-state">Add fields to regions or import a CSV. Numeric and repeated categorical fields appear here automatically.</div>
      ) : <>
        <label className="control-label">Field
          <select value={choropleth.field} onChange={(e) => chooseField(e.target.value)}>
            {fields.map((f) => (
              <option key={f.field} value={f.field}>
                {f.kind === 'numeric'
                  ? `${f.field} · ${formatNumber(f.min)} – ${formatNumber(f.max)}`
                  : `${f.field} · ${f.categories.length} categories`}
              </option>
            ))}
          </select>
        </label>
        {meta?.kind === 'numeric' && <>
          <div className="extremes" aria-label={`${meta.field} extremes across the imported data`}>
            <div><span className="dim">Lowest{meta.allYears ? ' · all years' : ''}</span><strong title={formatFull(meta.min)}>{withPrefix(formatNumber(meta.min), prefixFor(choropleth, meta.field))}</strong></div>
            <div><span className="dim">Highest{meta.allYears ? ' · all years' : ''}</span><strong title={formatFull(meta.max)}>{withPrefix(formatNumber(meta.max), prefixFor(choropleth, meta.field))}</strong></div>
            <div><span className="dim">Regions{meta.allYears ? ' · this year' : ''}</span><strong>{meta.coverage}</strong></div>
          </div>
          {/* Display only. The stored value keeps parsing, sorting and colouring
              as the plain number it is. */}
          <label className="control-label prefix-field">Unit shown before {meta.field}
            <input
              value={prefixFor(choropleth, meta.field)}
              placeholder="$, €, £…"
              maxLength={8}
              onChange={(e) => update({ prefixes: { ...(choropleth.prefixes || {}), [meta.field]: e.target.value } })}
            />
          </label>
          <label className="control-label">Ramp
            <select value={choropleth.ramp} onChange={(e) => update({ ramp: e.target.value })}>
              {Object.entries(RAMPS).map(([key, r]) => <option key={key} value={key}>{r.label}</option>)}
            </select>
          </label>
          {isCustom && (
            <div className="custom-ramp">
              <div className="dim small">Colors are stretched across the field&rsquo;s own extremes.</div>
              <div className="custom-ramp-stops">
                <label><span className="dim" title={formatFull(meta.min)}>Low · {formatNumber(meta.min)}</span>
                  <input type="color" value={custom.low}
                    onInput={(e) => updateCustom({ low: e.currentTarget.value })}
                    onChange={(e) => updateCustom({ low: e.currentTarget.value })} /></label>
                {custom.mid && (
                  <label><span className="dim">Middle</span>
                    <input type="color" value={custom.mid}
                      onInput={(e) => updateCustom({ mid: e.currentTarget.value })}
                      onChange={(e) => updateCustom({ mid: e.currentTarget.value })} /></label>
                )}
                <label><span className="dim" title={formatFull(meta.max)}>High · {formatNumber(meta.max)}</span>
                  <input type="color" value={custom.high}
                    onInput={(e) => updateCustom({ high: e.currentTarget.value })}
                    onChange={(e) => updateCustom({ high: e.currentTarget.value })} /></label>
              </div>
              <label className="check">
                <input type="checkbox" checked={!!custom.mid}
                  onChange={(e) => updateCustom({ mid: e.target.checked ? '#f2f2f2' : '' })} />
                Add a middle color
              </label>
              <RampPreview choropleth={{ ...choropleth, customColors: custom }} />
            </div>
          )}
          <label className="control-label">Scale
            <select value={choropleth.scale} onChange={(e) => update({ scale: e.target.value })}>
              <option value="linear">Linear</option><option value="quantile">Quantile</option><option value="log">Log</option>
            </select>
          </label>
          <div className="control-grid">
            <label className="control-label">Min clamp<input type="number" placeholder={formatFull(meta.min)} value={choropleth.min ?? ''} onChange={(e) => update({ min: e.target.value === '' ? null : +e.target.value })} /></label>
            <label className="control-label">Max clamp<input type="number" placeholder={formatFull(meta.max)} value={choropleth.max ?? ''} onChange={(e) => update({ max: e.target.value === '' ? null : +e.target.value })} /></label>
          </div>
          {(choropleth.min != null || choropleth.max != null) && (
            <button className="btn subtle" onClick={() => update({ min: null, max: null })}>Use the data extremes</button>
          )}
          {resolveRamp(choropleth).kind === 'diverging' && (
            <label className="control-label">Midpoint<input type="number" placeholder="Auto" value={choropleth.midpoint ?? ''} onChange={(e) => update({ midpoint: e.target.value === '' ? null : +e.target.value })} /></label>
          )}
          <label className="check"><input type="checkbox" checked={!!choropleth.reverse} onChange={(e) => update({ reverse: e.target.checked })} />Reverse ramp</label>
          {choropleth.scale === 'log' && meta.min <= 0 && <div className="warning">Log scale treats zero and negative values as no data.</div>}
        </>}
        {meta?.kind === 'categorical' && (
          <div className="category-list">
            {meta.categories.map((category, index) => (
              <label key={category}><span title={category}>{category}</span><input type="color"
                value={choropleth.categoryColors?.[category] || schemeTableau10[index % schemeTableau10.length]}
                onChange={(e) => update({ categoryColors: { ...(choropleth.categoryColors || {}), [category]: e.target.value } })} /></label>
            ))}
          </div>
        )}
      </>}
    </>
  );
}

function RampPreview({ choropleth }) {
  const { fn } = resolveRamp(choropleth);
  const stops = Array.from({ length: 9 }, (_, i) => fn(choropleth.reverse ? 1 - i / 8 : i / 8));
  return <div className="legend-gradient" style={{ background: `linear-gradient(90deg, ${stops.join(',')})` }} />;
}

export function Legend({ legend }) {
  if (!legend) return null;
  if (legend.kind === 'categorical') return (
    <div className="legend" aria-label={`${legend.title} legend`}>
      <strong>{legend.title}</strong>
      <div className="legend-categories">{legend.items.slice(0, 12).map((item) => (
        <div key={item.label}><i style={{ background: item.color }} /> <span>{item.label}</span></div>
      ))}</div>
      {legend.items.length > 12 && <div className="dim small">+{legend.items.length - 12} more</div>}
      <div className="legend-no-data"><i style={{ background: legend.noData }} /> No data</div>
    </div>
  );
  const stops = Array.from({ length: 9 }, (_, i) => legend.ramp(i / 8));
  return (
    <div className="legend" aria-label={`${legend.title} legend`}>
      <strong>{legend.title}</strong>
      <div className="legend-gradient" style={{ background: `linear-gradient(90deg, ${stops.join(',')})` }} />
      <div className="legend-labels"><span>{legend.labels[0]}</span><span>{legend.labels[1]}</span><span>{legend.labels[2]}</span></div>
      <div className="legend-no-data"><i style={{ background: legend.noData }} /> No data</div>
    </div>
  );
}

// --- history buttons -----------------------------------------------------------

export function HistoryButtons() {
  useStore((s) => s); // re-render on any change so disabled states update
  return (
    <div className="btn-group">
      <button className="btn" onClick={undo} disabled={!canUndo()} title="Undo (⌘Z)">↩</button>
      <button className="btn" onClick={redo} disabled={!canRedo()} title="Redo (⇧⌘Z)">↪</button>
    </div>
  );
}
