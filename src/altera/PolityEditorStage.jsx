import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyPolity, mergePolities } from './polityExtract.js';
import { assignProvinces, buildProvinceIndex, createPolityFromProvinces, loadProvinces } from './provinces.js';
import { buildProvinceLines } from './editorGeometry.js';
import { EditorIcon } from './EditorIcons.jsx';
import { PolityCanvas } from './PolityCanvas.jsx';
import { PolityPanel } from './PolityPanel.jsx';
import { SearchableSelect } from '../ui/common/SearchableSelect.jsx';

// ---------------------------------------------------------------------------
// Step 3: fix what detection got wrong and redraw borders.
//
// This component owns the editing state (tool, selection, undo). The map and
// its gestures live in PolityCanvas, the inspector and settings in PolityPanel.
// ---------------------------------------------------------------------------

const TOOLS = [
  { id: 'select', key: 'V', label: 'Select' },
  { id: 'provinces', key: 'P', label: 'Provinces' },
  { id: 'brush', key: 'B', label: 'Brush' },
  { id: 'box', key: 'R', label: 'Box' },
  { id: 'lasso', key: 'L', label: 'Lasso' },
  { id: 'fill', key: 'G', label: 'Fill' },
  { id: 'eyedropper', key: 'I', label: 'Pick' }
];
const HINTS = {
  select: 'Click to select, Ctrl-click to multi-select, or Shift/Ctrl-drag a box for same-color polities.',
  provinces: 'Click a province, or drag across several. Shift-click collects them first.',
  brush: 'Paint land. Zoom in to work cell by cell.',
  box: 'Drag a rectangle over the land to assign.',
  lasso: 'Trace around the land to assign.',
  fill: 'Click a connected area to assign all of it.',
  eyedropper: 'Click a polity on the map to assign land to it.'
};
const NEW_COLORS = ['#2a9d8f', '#e76f51', '#457b9d', '#e9c46a', '#9b5de5', '#f77f00', '#06d6a0', '#ef476f', '#8d6e63', '#5c6bc0'];
const UNDO_LIMIT = 25;
const NO_PICKS = new Set();

const freshColor = (doc) => {
  const used = new Set(doc.polities.map((p) => p.color.toLowerCase()));
  return NEW_COLORS.find((c) => !used.has(c)) || NEW_COLORS[doc.nextId % NEW_COLORS.length];
};

const isTyping = (el) => !!el && (/^(TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable
  || (el.tagName === 'INPUT' && !/^(checkbox|range|button)$/.test(el.type)));

export function PolityEditorStage({
  image,
  alignment,
  earthMask,
  doc,
  onChangeDoc,
  extractOptions,
  onChangeExtractOptions,
  onReExtract,
  worldName,
  onChangeWorldName,
  onReplace,
  onBack,
  onImportWorld
}) {
  const mapRef = useRef(null);
  const [tool, setTool] = useState('select');
  const lastAssignTool = useRef('brush');
  const [brushPx, setBrushPx] = useState(2); // radius in cells; 0 = a single cell
  const [sourceOpacity, setSourceOpacity] = useState(0);
  const [pickedId, setSelectedId] = useState(() => doc.polities[0]?.id ?? null);
  const [mergeChecks, setMergeChecks] = useState(() => new Set());
  const [boxSelectMode, setBoxSelectMode] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [spaceDown, setSpaceDown] = useState(false);
  const [history, setHistory] = useState({ past: [], future: [] });

  const [showProvinces, setShowProvinces] = useState(false);
  const [provinces, setProvinces] = useState(null); // { index, lines }
  const [provinceError, setProvinceError] = useState(false);
  const [picks, setPicks] = useState(NO_PICKS);
  const [collecting, setCollecting] = useState(false);

  // A merge or undo can remove the selected polity; fall back to the largest.
  const selected = doc.polities.find((p) => p.id === pickedId) || doc.polities[0] || null;
  const selectedId = selected?.id ?? null;

  // Keep multi-selection pruned to live polities and drive map outlines from it.
  const activeMulti = useMemo(() => {
    const valid = new Set(doc.polities.map((p) => p.id));
    const out = new Set();
    for (const id of mergeChecks) if (valid.has(id)) out.add(id);
    return out;
  }, [doc.polities, mergeChecks]);

  const highlightedIds = useMemo(() => {
    if (activeMulti.size > 0) return activeMulti;
    return selectedId ? new Set([selectedId]) : new Set();
  }, [activeMulti, selectedId]);

  // --- provinces -----------------------------------------------------------
  const wantsProvinces = tool === 'provinces' || showProvinces;
  const { width, height } = doc;
  useEffect(() => {
    if (!wantsProvinces || provinceError || (provinces && provinces.width === width)) return undefined;
    let live = true;
    loadProvinces().then(({ regions, topology }) => {
      if (live) setProvinces({ width, index: buildProvinceIndex(regions, width, height), lines: buildProvinceLines(topology) });
    }).catch(() => { if (live) setProvinceError(true); });
    return () => { live = false; };
  }, [wantsProvinces, provinceError, provinces, width, height]);

  // --- history -------------------------------------------------------------
  // Documents are never mutated once committed, so history can hold them as is.
  const commit = useCallback((next) => {
    setHistory(({ past }) => ({ past: [...past.slice(1 - UNDO_LIMIT), doc], future: [] }));
    onChangeDoc(next);
  }, [doc, onChangeDoc]);
  const undo = useCallback(() => {
    if (!history.past.length) return;
    setHistory({ past: history.past.slice(0, -1), future: [doc, ...history.future] });
    onChangeDoc(history.past.at(-1));
  }, [history, doc, onChangeDoc]);
  const redo = useCallback(() => {
    if (!history.future.length) return;
    setHistory({ past: [...history.past, doc], future: history.future.slice(1) });
    onChangeDoc(history.future[0]);
  }, [history, doc, onChangeDoc]);

  // --- tools ---------------------------------------------------------------
  const chooseTool = useCallback((id) => {
    mapRef.current?.cancel();
    if (id !== 'select' && id !== 'eyedropper') lastAssignTool.current = id;
    if (id !== 'provinces') { setPicks(NO_PICKS); setCollecting(false); }
    setTool(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (isTyping(document.activeElement)) document.activeElement.blur();
        else if (mapRef.current?.cancel()) { /* gesture abandoned */ }
        else if (picks.size) setPicks(NO_PICKS);
        else if (tool !== 'select') chooseTool('select');
        else if (mergeChecks.size) setMergeChecks(new Set());
        else return;
        e.preventDefault();
        return;
      }
      if (isTyping(document.activeElement)) return;
      const key = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (key === 'z') (e.shiftKey ? redo : undo)();
        else if (key === 'y') redo();
        else return;
        e.preventDefault();
        return;
      }
      if (e.altKey) return;
      if (e.code === 'Space') {
        // Space still presses a control reached by keyboard; otherwise hold it to pan.
        if (document.activeElement?.matches('button:focus-visible, summary:focus-visible, input:focus-visible')) return;
        setSpaceDown(true);
      } else if (key === '+' || key === '=') mapRef.current?.zoom(1.5);
      else if (key === '-' || key === '_') mapRef.current?.zoom(1 / 1.5);
      else if (key === '0') mapRef.current?.reset();
      else if (key === '[') setBrushPx((b) => Math.max(0, b - 1));
      else if (key === ']') setBrushPx((b) => Math.min(24, b + 1));
      else {
        const match = TOOLS.find((t) => t.key.toLowerCase() === key);
        if (!match) return;
        chooseTool(match.id);
      }
      e.preventDefault();
    };
    const onKeyUp = (e) => { if (e.code === 'Space') setSpaceDown(false); };
    const onBlur = () => setSpaceDown(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [tool, picks, mergeChecks, undo, redo, chooseTool]);

  // --- edits ---------------------------------------------------------------
  const assignTo = (ids) => {
    const next = assignProvinces(doc, earthMask, provinces.index, ids, selectedId);
    if (next !== doc) commit(next);
  };
  const togglePicks = (ids) => setPicks((prev) => {
    const next = new Set(prev);
    // One click toggles; a drag only ever adds.
    if (ids.length === 1 && next.has(ids[0])) next.delete(ids[0]);
    else ids.forEach((id) => next.add(id));
    return next;
  });
  const foundPolity = () => {
    const { doc: next, polity } = createPolityFromProvinces(doc, earthMask, provinces.index, [...picks], { color: freshColor(doc) });
    if (!polity) return;
    commit(next);
    setSelectedId(polity.id);
    setPicks(NO_PICKS);
  };
  const addPolity = () => {
    const { doc: next, polity } = createEmptyPolity(doc, { name: `New Polity ${doc.nextId}`, color: freshColor(doc) });
    commit(next);
    setSelectedId(polity.id);
    if (tool === 'select' || tool === 'eyedropper') chooseTool(lastAssignTool.current);
  };
  const selectPolity = useCallback((id) => {
    setSelectedId(id);
    setMergeChecks(new Set());
  }, []);

  const toggleSelectPolity = useCallback((id) => {
    setMergeChecks((prev) => {
      const next = new Set(prev);
      if (next.size === 0 && selectedId && selectedId !== id) next.add(selectedId);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSelectedId(id);
  }, [selectedId]);

  const boxSelectPolities = useCallback((ids, { additive = false } = {}) => {
    if (!ids.length) return;
    setMergeChecks((prev) => {
      const next = additive ? new Set(prev) : new Set();
      if (additive && prev.size === 0 && selectedId) next.add(selectedId);
      for (const id of ids) next.add(id);
      return next;
    });
    setSelectedId(ids[0]);
  }, [selectedId]);

  const mergeSelectedPolities = useCallback(() => {
    const ids = [...activeMulti];
    if (ids.length < 2) return;
    const target = selectedId && activeMulti.has(selectedId) ? selectedId : ids[0];
    const next = mergePolities(doc, earthMask, ids, target);
    commit(next);
    setSelectedId(target);
    setMergeChecks(new Set());
  }, [activeMulti, selectedId, doc, earthMask, commit]);

  const updateSelected = (patch) => {
    if (!selected) return;
    onChangeDoc({
      ...doc,
      polities: doc.polities.map((p) => (
        p.id === selected.id ? { ...p, ...patch, autoNamed: patch.name !== undefined ? false : p.autoNamed } : p
      ))
    });
  };

  const provincesBusy = wantsProvinces && !provinces && !provinceError;

  return (
    <div className="altera-stage-layout altera-edit-layout">
      <div className="altera-canvas-col">
        <div className="altera-toolbar">
          <div className="altera-tools" role="toolbar" aria-label="Editing tools">
            {TOOLS.map((t) => (
              <button key={t.id} type="button" className={`altera-tool ${tool === t.id ? 'active' : ''}`}
                aria-pressed={tool === t.id} aria-label={t.label} title={`${t.label} (${t.key})`} onClick={() => chooseTool(t.id)}>
                <EditorIcon name={t.id} /><span>{t.label}</span>
              </button>
            ))}
          </div>
          <div className="altera-tools" role="group" aria-label="History">
            <button type="button" className="altera-tool" disabled={!history.past.length} onClick={undo} aria-label="Undo" title="Undo (Ctrl+Z)"><EditorIcon name="undo" /></button>
            <button type="button" className="altera-tool" disabled={!history.future.length} onClick={redo} aria-label="Redo" title="Redo (Ctrl+Y)"><EditorIcon name="redo" /></button>
          </div>
          <div className="altera-layers">
            <label className="check">
              <input type="checkbox" checked={wantsProvinces} disabled={tool === 'provinces'}
                onChange={(e) => setShowProvinces(e.target.checked)} />
              Province borders
            </label>
            {image && (
              <label className="altera-inline-slider">
                <span>Original map</span>
                <input type="range" min={0} max={1} step={0.05} value={sourceOpacity}
                  aria-valuetext={`${Math.round(sourceOpacity * 100)}%`}
                  onChange={(e) => setSourceOpacity(Number(e.target.value))} />
              </label>
            )}
          </div>
        </div>

        <div className="altera-options">
          {tool === 'select' && (
            <label className="check">
              <input type="checkbox" checked={boxSelectMode} onChange={(e) => setBoxSelectMode(e.target.checked)} />
              Box select (same color)
            </label>
          )}
          {tool === 'select' && activeMulti.size >= 2 && (
            <div className="altera-btn-row">
              <button className="btn primary" onClick={mergeSelectedPolities}>
                Merge {activeMulti.size} polities
              </button>
              <button className="btn" onClick={() => setMergeChecks(new Set())}>Clear</button>
            </div>
          )}
          {tool !== 'select' && tool !== 'eyedropper' && selected && (
            <div className="altera-target">
              <span>Assign to</span>
              <span className="altera-swatch" style={{ background: selected.color }} />
              <SearchableSelect
                aria-label="Polity receiving land"
                value={String(selected.id)}
                onChange={(e) => setSelectedId(Number(e.target.value))}
                searchPlaceholder="Search polities…"
                options={doc.polities.map((p) => ({ value: String(p.id), label: p.name, keywords: `${p.code} ${(p.territories || []).join(' ')}` }))}
              />
            </div>
          )}
          {tool === 'brush' && (
            <label className="altera-inline-slider">
              <span>{brushPx === 0 ? 'Single cell' : `${brushPx * 2 + 1} cells wide`}</span>
              <input type="range" aria-label="Brush size" min={0} max={24} value={brushPx} onChange={(e) => setBrushPx(Number(e.target.value))} />
            </label>
          )}
          {tool === 'provinces' && provinces && (picks.size ? (
            <div className="altera-btn-row">
              <button className="btn primary" onClick={() => { assignTo([...picks]); setPicks(NO_PICKS); }}>
                Assign {picks.size} {picks.size === 1 ? 'province' : 'provinces'}
              </button>
              <button className="btn" onClick={foundPolity}>Make new polity</button>
              <button className="btn" onClick={() => setPicks(NO_PICKS)}>Clear</button>
            </div>
          ) : (
            <label className="check">
              <input type="checkbox" checked={collecting} onChange={(e) => setCollecting(e.target.checked)} />
              Collect first
            </label>
          ))}
          {provinceError && wantsProvinces ? (
            <span className="altera-hint" role="alert">
              Province borders could not be loaded.{' '}
              <button className="btn" onClick={() => setProvinceError(false)}>Try again</button>
            </span>
          ) : picks.size === 0 && !(tool === 'select' && activeMulti.size >= 2) && (
            <span className="altera-hint" role="status">{provincesBusy ? 'Loading province borders…' : HINTS[tool]}</span>
          )}
        </div>

        <div className="altera-canvas-frame altera-edit-frame">
          <PolityCanvas
            controlRef={mapRef}
            doc={doc}
            earthMask={earthMask}
            image={image}
            alignment={alignment}
            sourceOpacity={sourceOpacity}
            tool={tool}
            brushPx={brushPx}
            selectedId={selectedId}
            selectedIds={highlightedIds}
            boxSelectMode={boxSelectMode}
            spaceDown={spaceDown}
            provinces={provinces?.width === width ? provinces : null}
            showProvinces={wantsProvinces}
            collecting={collecting}
            picks={picks}
            onSelect={selectPolity}
            onToggleSelect={toggleSelectPolity}
            onBoxSelect={boxSelectPolities}
            onSample={(id) => { setSelectedId(id); chooseTool(lastAssignTool.current); }}
            onCommit={commit}
            onAssignProvinces={assignTo}
            onTogglePicks={togglePicks}
            onZoomChange={setZoom}
          />
          <div className="altera-zoom" role="group" aria-label="Zoom">
            <button type="button" className="altera-tool" onClick={() => mapRef.current?.zoom(1.5)} aria-label="Zoom in" title="Zoom in (+)"><EditorIcon name="plus" /></button>
            <button type="button" className="altera-tool altera-zoom-level" onClick={() => mapRef.current?.reset()} title="Reset view (0)">{zoom < 9.95 ? zoom.toFixed(1) : Math.round(zoom)}×</button>
            <button type="button" className="altera-tool" onClick={() => mapRef.current?.zoom(1 / 1.5)} aria-label="Zoom out" title="Zoom out (−)"><EditorIcon name="minus" /></button>
          </div>
        </div>
      </div>

      <PolityPanel
        doc={doc}
        earthMask={earthMask}
        alignment={alignment}
        selected={selected}
        onSelect={selectPolity}
        onToggleSelect={toggleSelectPolity}
        onCommit={commit}
        onUpdateSelected={updateSelected}
        onAddPolity={addPolity}
        mergeChecks={activeMulti}
        setMergeChecks={setMergeChecks}
        extractOptions={extractOptions}
        onChangeExtractOptions={onChangeExtractOptions}
        onReExtract={onReExtract}
        worldName={worldName}
        onChangeWorldName={onChangeWorldName}
        onReplace={onReplace}
        onBack={onBack}
        onImportWorld={onImportWorld}
      />
    </div>
  );
}
