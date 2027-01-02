import { PixelMapPanel } from './ui/panels/PixelMapPanel.jsx';
import { exportPixelPNG } from './pixelPng.js';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapView, { PROJECTIONS } from './MapView.jsx';
import { useStore, set, undo, redo, getState, commit, normalizeTimeline, setFocus, clearFocus, clearSelection, putSeries } from './store.js';
import { loadRegions, loadRaw, labelPoint, regionCentroid } from './geo.js';
import { clampIndex, hasTimeline, timelineExtent, timelineFrame, yearAt } from './timeline.js';
import { codesTemplateCSV, csvToData, csvToTimeline, dataToCSV, isTimelineCSV, timelineTemplateCSV, mergeDataPatch, parseCSV } from './parsers.js';
import { sanitizePayload } from './share.js';
import { createShareLink } from './savedMap.js';
import { getMapPalette } from './palette.js';
import { dimOutsideFocus, focusFor, focusForBox, focusMembership, isBoxFocus, normalizeFocus, resolveFocus } from './focus.js';
import { analyzeFields, analyzeFrameFields, buildColorModel, defaultChoropleth } from './choropleth.js';
import {
  SearchBox, RegionPanel, Tooltip, TimelinePanel, ThemeSwitch, SharePanel, HistoryButtons, Toast,
  download, downloadBlob, DataPanel, ChoroplethPanel, Legend, AppearancePanel, ValueLabels,
  WorkPanel, WorkNav, ExplorePanel, FocusBar, FieldSwitch, NumbersPanel
} from './ui.jsx';
import { CSVPreview } from './ui/overlays/CSVPreview.jsx';
import { ResponsiveBrand } from './site/Brand.jsx';
import { consumeExample, exampleDataset, EXAMPLE_CHOROPLETH } from './example.js';
import { GIF_MAX_WIDTH, composeFrame, createGIFWriter, createWebMWriter, webmSupported, canvasToDataURL, labelFont, loadImage, readChrome, EXPORT_FORMATS } from './exporter.js';
import { frameLabels, placeLabels } from './labels.js';
import logoMarkLight from './assets/logo-mark-light.svg';
import logoMarkDark from './assets/logo-mark-dark.svg';

import { CountryExplorer, ExplorerCountryDetail } from './ui/panels/CountryExplorer.jsx';
import { sourceCredits, observationCSV } from './worldBank.js';
import { useFeatureFlags, refreshFeatureFlags } from './features.js';
import { AlteraWorkflow } from './altera/AlteraWorkflow.jsx';
import { mapImageFromPaste } from './altera/clipboard.js';
import { loadProvinces } from './altera/provinces.js';
import { decodeAlteraWorldDoc, deserializeAlteraWorld, serializeAlteraWorld } from './altera/storage.js';
import { editedWorld, replacedWorld } from './altera/worldPatch.js';
import { exportInteractiveHtmlArtifact } from './altera/htmlArtifact.js';
import { regionsToGeoJSON } from './altera/vectorize.js';
import { isOffline } from './router.js';
import { APP } from './worlds/app.js';
import { fileSlug, isWholeProject } from './worlds/files.js';
import { readDraft, removeDraft, writeDraft } from './worlds/library.js';
import { downloadOpenWorld, SaveNotice, WorldBar } from './worlds/WorldBar.jsx';
import { copyText } from './copyText.js';
import { CopyableBlock } from './ui/common/CopyButton.jsx';

const AdminPortal = lazy(() => import('./ui/panels/AdminPortal.jsx'));
const GlobeView = lazy(() => import('./GlobeView.jsx'));

// Sheets that open over the right of the stage, on either destination.
const UTILITY_PANELS = ['view', 'export'];

/**
 * The map screen, for whatever is open in the store: a world, present-day Earth,
 * or someone else's view-only map. `Workspace` mounts a new one for each.
 */
export default function App({ file = null, message = '', onProject, onStartCSV, onPicture, onKeepCopy, onLoadNewer } = {}) {
  const featureFlags = useFeatureFlags();
  const s = useStore((x) => x);
  const [globeMounted, setGlobeMounted] = useState(false);
  useEffect(() => {
    if (s.webglOk && s.view === 'globe') setGlobeMounted(true);
  }, [s.webglOk, s.view]);
  const isLockedArtifact = typeof window !== 'undefined' && !!window.__ALTERA_ARTIFACT_LOCKED__;
  const [artifactWorld, setArtifactWorld] = useState(null);
  const [geoRegions, setGeoRegions] = useState([]);
  const [baseCountries, setBaseCountries] = useState([]);
  // The polity editor, over the map: null, 'edit', or 'replace' (another picture).
  const [alteraMode, setAlteraMode] = useState(null);
  const [borderDraft, setBorderDraft] = useState(null);
  const [draftChoice, setDraftChoice] = useState(null);
  const [replacing, setReplacing] = useState(false);
  const onEarth = s.destination === 'explore';
  const defaultPanel = onEarth ? 'explore' : 'data';
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [rivers, setRivers] = useState(null);
  const [lakes, setLakes] = useState(null);
  const [hover, setHover] = useState(null);
  const [toast, setToast] = useState('');
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState(() => {
    if (isLockedArtifact) return null;
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('admin') === '1') return 'admin';
    if (getState().viewOnly || getState().alteraWorld) return null;
    return defaultPanel;
  });
  useEffect(() => {
    if ((!featureFlags.timeline && panel === 'timeline') || (s.viewOnly && panel === 'admin')) setPanel(null);
    if (!featureFlags.timeline) set({ playing: false });
    if (!featureFlags.export_to_url) setPendingShare(null);
  }, [panel, s.viewOnly, featureFlags]);
  const [jsonDraft, setJsonDraft] = useState('');
  const [pendingPanel, setPendingPanel] = useState(undefined);
  const showPanel = (next) => {
    if (getState().viewOnly && ['data', 'style', 'timeline'].includes(next)) next = 'export';
    if (!featureFlags.timeline && next === 'timeline') next = 'data';
    setPanel(next);
  };
  const pickPanel = (next) => {
    if (panel === 'data' && jsonDraft.trim() && next !== 'data') setPendingPanel(next);
    else showPanel(next);
  };
  const [jsonError, setJsonError] = useState('');
  const [exporting, setExporting] = useState('');
  const [exportingPixels, setExportingPixels] = useState(false);
  const [exportProgress, setExportProgress] = useState(null);
  const [exportOptions, setExportOptions] = useState({
    format: 'png', legend: true, caption: true, scale: 2,
    // GIF-only. `seconds` is null until the user overrides it, so the export
    // follows whatever the timeline is set to play at unless they say otherwise.
    gifSeconds: null, gifSpin: 0, highlight: true
  });
  const [exampleBusy, setExampleBusy] = useState(false);
  const [shareOptions, setShareOptions] = useState({ viewOnly: false, interactiveTimeline: true });
  const [csvPreview, setCSVPreview] = useState(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const dragDepth = useRef(0);
  const [pendingShare, setPendingShare] = useState(null);
  const [sharing, setSharing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const globeApi = useRef(null);
  const mapApi = useRef(null);
  const comparisonApi = useRef(null);
  const comparisonLabels = useRef([]);
  const importRef = useRef(null);
  const labelPlacement = useRef([]);
  const importMode = useRef('auto');

  const pickFile = (mode) => {
    importMode.current = mode;
    importRef.current?.click();
  };

  // The timer is held in a ref and cleared on unmount. It used to be stashed on
  // the callback itself, which meant the last one always outlived the component
  // and fired setState into nothing.
  const toastTimer = useRef(0);
  const say = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3500);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  useEffect(() => { if (message) say(message); }, [message, say]);

  // Theme and favicon are applied for every route by `useThemeSync` in Root.

  // --- dataset loading (or offline standalone HTML artifact hydration) --------
  useEffect(() => {
    if (!isLockedArtifact) return undefined;
    let dead = false;
    setLoading(true);
    setLoadError('');
    Promise.resolve(window.__ALTERA_ARTIFACT__)
      .then((art) => {
        if (dead || !art) return;
        const regionsList = art.world?.regions || [];
        const hydratedWorld = {
          name: art.world?.name || art.title || 'Terra Altera Map',
          alignment: art.world?.alignment || null,
          regions: regionsList
        };
        setArtifactWorld(hydratedWorld);
        setGeoRegions(regionsList);
        const st = art.state || {};
        set({
          destination: 'create',
          viewOnly: true,
          onboarded: true,
          showAlteraWorld: true,
          view: st.view === 'globe' && !getState().webglOk ? 'map' : (st.view || 'map'),
          projection: st.projection || 'robinson',
          themePreference: st.theme || 'system',
          mapColors: st.mapColors && Object.keys(st.mapColors).length ? st.mapColors : getState().mapColors,
          layers: { ...getState().layers, ...(st.layers || {}) },
          data: st.data || {},
          derived: Array.isArray(st.derived) ? st.derived : [],
          choropleth: { ...getState().choropleth, ...(st.choropleth || {}) },
          timeline: normalizeTimeline(st.timeline || getState().timeline),
          frameIndex: Number(st.frameIndex) || 0,
          points: Array.isArray(st.points) ? st.points : [],
          focus: normalizeFocus(st.focus),
          shareMeta: st.shareMeta || { title: hydratedWorld.name }
        });
        setLoading(false);
      })
      .catch((e) => {
        if (!dead) {
          setLoading(false);
          setLoadError(`Failed to open interactive map artifact: ${e.message}`);
        }
      });
    return () => { dead = true; };
  }, [isLockedArtifact]);

  useEffect(() => {
    if (isLockedArtifact) return undefined;
    let dead = false;
    setLoading(true);
    setLoadError('');
    setGeoRegions([]);
    loadRegions(s.detail)
      .then((r) => {
        if (!dead) {
          setGeoRegions(r);
          if (s.detail === 'countries') setBaseCountries(r);
          setLoading(false);
        }
      })
      .catch((e) => { if (!dead) { setLoading(false); setLoadError(`Failed to load map data: ${e.message}`); say(`Failed to load map data: ${e.message}`); } });
    return () => { dead = true; };
  }, [isLockedArtifact, s.detail, say, loadAttempt]);

  useEffect(() => {
    if (isLockedArtifact || baseCountries.length) return undefined;
    let dead = false;
    loadRegions('countries').then((r) => { if (!dead) setBaseCountries(r); }).catch(() => {});
    return () => { dead = true; };
  }, [isLockedArtifact, baseCountries.length]);

  const alteraWorldCacheRef = useRef(new WeakMap());

  // Fast ~3ms RLE-only decode when editing polities (zero vectorization overhead!).
  const editableAlteraWorld = useMemo(() => {
    if (isLockedArtifact || alteraMode !== 'edit' || !s.alteraWorld) return null;
    const cached = alteraWorldCacheRef.current.get(s.alteraWorld);
    if (cached) return cached;
    return decodeAlteraWorldDoc(s.alteraWorld);
  }, [isLockedArtifact, alteraMode, s.alteraWorld]);

  // A world with provinces moved whole needs their outlines before it can be
  // rebuilt. If they cannot load, null-safe [] falls back to grid borders.
  const needsProvinceOutlines = !!s.alteraWorld?.exactProvinces?.length;
  const [provinceOutlines, setProvinceOutlines] = useState(null);
  useEffect(() => {
    if (!needsProvinceOutlines || provinceOutlines) return undefined;
    let live = true;
    loadProvinces()
      .then(({ regions: loaded }) => { if (live) setProvinceOutlines(loaded); })
      .catch(() => { if (live) setProvinceOutlines([]); });
    return () => { live = false; };
  }, [needsProvinceOutlines, provinceOutlines]);

  // Only vectorize saved worlds when actually entering the Studio (never while on Upload/Edit!).
  const activeAlteraWorld = useMemo(() => {
    if (artifactWorld) return artifactWorld;
    if (!s.alteraWorld || alteraMode || s.destination === 'explore') return null;
    const cached = alteraWorldCacheRef.current.get(s.alteraWorld);
    if (cached) return cached;
    if (!baseCountries.length || (needsProvinceOutlines && !provinceOutlines)) return null;
    const restored = deserializeAlteraWorld(s.alteraWorld, baseCountries, provinceOutlines);
    if (restored) alteraWorldCacheRef.current.set(s.alteraWorld, restored);
    return restored;
  }, [artifactWorld, s.alteraWorld, alteraMode, s.destination, baseCountries, needsProvinceOutlines, provinceOutlines]);
  const usingAlteraWorld = !!(activeAlteraWorld && s.showAlteraWorld !== false && s.destination !== 'explore');
  const regions = usingAlteraWorld ? activeAlteraWorld.regions : geoRegions;

  // --- the polity editor ---------------------------------------------------------
  const worldId = s.world?.id;
  const draftQueue = useRef(Promise.resolve());
  const keepDraft = useCallback((draft) => {
    draftQueue.current = draftQueue.current.then(() => writeDraft(worldId, draft)).catch(() => say('Could not keep these border edits as a draft. Apply them before you leave.'));
  }, [worldId, say]);
  const dropDraft = useCallback(() => {
    draftQueue.current = draftQueue.current.then(() => removeDraft(worldId)).catch(() => {});
    return draftQueue.current;
  }, [worldId]);
  const openBorders = async () => {
    await draftQueue.current;
    const draft = worldId ? await readDraft(worldId).catch(() => null) : null;
    if (draft) { setDraftChoice(draft); return; }
    setBorderDraft(null); setAlteraMode('edit');
  };
  const applyBorders = useCallback(async (world) => {
    // The world has one name, whatever the picture was called.
    const named = { ...world, name: getState().world?.name || world.name };
    const serialized = serializeAlteraWorld(named);
    if (serialized && world.regions?.length) alteraWorldCacheRef.current.set(serialized, named);
    const replace = alteraMode === 'replace';
    commit((replace ? replacedWorld : editedWorld)(getState(), named, serialized));
    set({
      selection: null, playing: false,
      ...(replace ? { frameIndex: 0, ...(PROJECTIONS[world.alignment?.projection] ? { projection: world.alignment.projection } : {}) } : {})
    });
    setAlteraMode(null); setBorderDraft(null); setPanel(null);
    say(replace ? `Replaced the map — ${world.regions.length} polities. Undo brings the old one back.` : `Borders updated — ${world.regions.length} polities.`);
    await dropDraft();
  }, [alteraMode, say, dropDraft]);

  const worldName = () => getState().world?.name || getState().shareMeta?.title || (getState().destination === 'explore' ? 'Present-day Earth' : `Untitled ${APP.noun}`);
  /** The one name also titles links and pictures. */
  const shownMeta = () => (getState().world ? { ...getState().shareMeta, title: getState().world.name } : getState().shareMeta);

  const exportAlteraGeoJSON = useCallback(() => {
    if (!activeAlteraWorld) return;
    const fc = regionsToGeoJSON(activeAlteraWorld.regions, {
      title: worldName(),
      alignment: activeAlteraWorld.alignment
    });
    download(`${fileSlug(worldName())}.geojson`, JSON.stringify(fc, null, 2), 'application/geo+json');
    say(`Exported ${activeAlteraWorld.regions.length} polities to GeoJSON.`);
  }, [activeAlteraWorld, say]);

  const exportInteractiveHTML = useCallback(async () => {
    if (exportRun.current || isLockedArtifact) return;
    setExporting('Packaging standalone interactive HTML…');
    try {
      const st = getState();
      const [riverTopo, lakeTopo] = await Promise.all([
        loadRaw('rivers').catch(() => null),
        loadRaw('lakes').catch(() => null)
      ]);
      const title = worldName();
      const blob = await exportInteractiveHtmlArtifact({
        title,
        world: usingAlteraWorld ? activeAlteraWorld : null,
        regions,
        state: {
          view: st.view,
          projection: st.projection,
          theme: st.themePreference,
          mapColors: st.mapColors,
          layers: st.layers,
          data: st.data,
          derived: st.derived,
          choropleth: st.choropleth,
          timeline: st.timeline,
          frameIndex: st.frameIndex,
          points: st.points,
          focus: st.focus,
          shareMeta: shownMeta()
        },
        hydro: { rivers: riverTopo, lakes: lakeTopo }
      });
      downloadBlob(`${fileSlug(title)}-interactive.html`, blob);
      say(`Exported read-only interactive HTML (${(blob.size / 1048576).toFixed(2)} MB).`);
    } catch (error) {
      say(`HTML export failed: ${error.message}`);
    } finally {
      setExporting('');
    }
  }, [isLockedArtifact, usingAlteraWorld, activeAlteraWorld, regions, say]);

  useEffect(() => {
    if (s.layers.rivers && !rivers) loadRaw('rivers').then(setRivers).catch(() => say('Failed to load rivers layer.'));
  }, [s.layers.rivers, rivers, say]);
  useEffect(() => {
    if (s.layers.lakes && !lakes) loadRaw('lakes').then(setLakes).catch(() => say('Failed to load lakes layer.'));
  }, [s.layers.lakes, lakes, say]);

  // --- keyboard shortcuts (undo/redo, zoom, escape) ----------------------------
  useEffect(() => {
    if (alteraMode) return undefined;
    const onKey = (e) => {
      const el = document.activeElement;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

      if (e.key === 'Escape') {
        if (typing) { el.blur(); return; }
        if (drawing) { setDrawing(false); e.preventDefault(); return; }
        if (getState().selection) { set({ selection: null }); e.preventDefault(); return; }
        return;
      }
      if (typing) return;

      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (!mod && !e.altKey) {
        const api = getState().view === 'globe' ? globeApi.current : mapApi.current;
        if (e.key === '+' || e.key === '=') { e.preventDefault(); api?.zoomBy?.(1.5); }
        else if (e.key === '-' || e.key === '_') { e.preventDefault(); api?.zoomBy?.(1 / 1.5); }
        else if (e.key === '0') { e.preventDefault(); api?.resetView?.(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [alteraMode, drawing]);

  // Pasting a map image into the studio opens it in the importer, as dropping one
  // does. While the importer is open it handles its own pastes.
  useEffect(() => {
    if (alteraMode || s.viewOnly || panel === 'admin') return undefined;
    const onPaste = (event) => {
      const file = mapImageFromPaste(event);
      if (!file) return;
      event.preventDefault();
      onPicture(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [alteraMode, s.viewOnly, panel, onPicture]);

  const regionsByKey = useMemo(() => new Map(regions.map((r) => [r.key, r])), [regions]);
  const selected = s.selection ? regionsByKey.get(s.selection) : null;

  const pal = useMemo(() => getMapPalette(s.theme, s.mapColors), [s.theme, s.mapColors]);

  // A focus set at the other detail level is kept but cannot be drawn: its key
  // comes from a different Natural Earth file. Switching back restores it.
  const focused = useMemo(
    () => resolveFocus(s.focus, regionsByKey, s.detail),
    [s.focus, regionsByKey, s.detail]
  );
  const focusKey = focused ? focused.key : null;
  const focusBox = isBoxFocus(s.focus) ? s.focus : null;

  // Which regions the focus covers. One key for a region focus; for a drawn
  // area, every region whose label point falls inside it — computed once per
  // box rather than per repaint.
  const isFocused = useMemo(
    () => focusMembership(focusBox || focused, regions, (r) => labelPoint(r.feature)),
    [focusBox, focused, regions]
  );

  // The timeline is not a second colouring path: the active year is folded into
  // the ordinary region data and everything downstream is unchanged.
  const frameData = useMemo(
    () => timelineFrame(s.data, s.timeline, s.frameIndex, s.derived),
    [s.data, s.timeline, s.frameIndex, s.derived]
  );
  // Locking the scale keeps the ramp fitted to every year at once, so a frame
  // change shows the data moving rather than the legend rescaling under it.
  const frameChoropleth = useMemo(() => {
    if (!hasTimeline(s.timeline) || s.timeline.lockScale === false) return s.choropleth;
    if (s.choropleth.field !== (s.timeline.label || 'Value')) return s.choropleth;
    const extent = timelineExtent(s.timeline);
    if (!extent) return s.choropleth;
    return {
      ...s.choropleth,
      min: s.choropleth.min ?? extent.min,
      max: s.choropleth.max ?? extent.max
    };
  }, [s.choropleth, s.timeline]);

  const baseFields = useMemo(() => analyzeFields(s.data), [s.data]);
  const colorModel = useMemo(
    () => buildColorModel(frameData, frameChoropleth, getMapPalette(s.theme, s.mapColors),
      s.derived.length ? analyzeFields(frameData) : hasTimeline(s.timeline) ? analyzeFrameFields(frameData, s.timeline.label || 'Value', baseFields) : baseFields),
    [frameData, frameChoropleth, s.theme, s.mapColors, s.timeline, s.derived, baseFields]
  );
  const comparing = s.destination === 'explore' && s.atlas?.mode === 'maps' && s.view === 'map';
  const comparisonField = Object.entries(s.sources.series || {}).find(([, source]) => source?.code === s.atlas?.b)?.[0];
  const comparisonTimeline = useMemo(() => ({ ...s.timeline, ...(s.timeline.series?.[comparisonField] || {}), label: comparisonField, years: s.timeline.years }), [s.timeline, comparisonField]);
  const comparisonData = useMemo(() => comparing ? timelineFrame({}, comparisonTimeline, s.frameIndex) : {}, [comparing, comparisonTimeline, s.frameIndex]);
  const comparisonModel = useMemo(() => {
    const extent = s.timeline.lockScale !== false ? timelineExtent(comparisonTimeline) : null;
    return buildColorModel(comparisonData, { ...s.choropleth, field: comparisonField, min: extent?.min ?? null, max: extent?.max ?? null }, pal);
  }, [comparisonData, comparisonTimeline, comparisonField, s.choropleth, s.timeline.lockScale, pal]);
  const tooltipData = useMemo(() => {
    if (!comparing) return frameData;
    return Object.fromEntries([...new Set([...Object.keys(frameData), ...Object.keys(comparisonData)])].map(key => [key, { fields: [...(frameData[key]?.fields || []), ...(comparisonData[key]?.fields || [])] }]));
  }, [comparing, frameData, comparisonData]);
  const comparisonModelRef = useRef(comparisonModel);
  comparisonModelRef.current = comparisonModel;
  const comparisonValueLabels = useMemo(() => comparing && s.timeline.showValues ? frameLabels(comparisonData, { ...s.choropleth, field: comparisonField }, regions, { compact: s.timeline.compactValues !== false, pointFor: region => labelPoint(region.feature) }) : [], [comparing, comparisonData, comparisonField, s.choropleth, s.timeline.showValues, s.timeline.compactValues, regions]);
  useEffect(() => {
    if (!comparing || !mapApi.current || !comparisonApi.current) return;
    let syncing = false;
    const sync = (from, to) => {
      if (syncing || !from.current || !to.current) return;
      syncing = true; to.current.setCamera(from.current.getCamera()); syncing = false;
    };
    sync(mapApi, comparisonApi);
    const left = mapApi.current.onViewChange(() => sync(mapApi, comparisonApi));
    const right = comparisonApi.current.onViewChange(() => sync(comparisonApi, mapApi));
    return () => { left(); right(); };
  }, [comparing]);
  // The export loop advances the frame and reads the model back on the next
  // commit; a value captured in the loop's own closure would be the first
  // year's colours for every frame.
  const colorModelRef = useRef(colorModel);
  colorModelRef.current = colorModel;

  /**
   * The focus treatment is a wrapper around the one colour function, never a
   * second colouring path: the choropleth model, manual overrides and the
   * timeline all still decide what a region *is*, and this only decides how far
   * back the ones outside the focus sit. Both views and the GIF renderer take
   * the wrapped function, so they cannot disagree.
   */
  const focusColor = useMemo(
    () => dimOutsideFocus(colorModel.color, isFocused, pal),
    [colorModel.color, isFocused, pal]
  );
  const focusRef = useRef(isFocused);
  focusRef.current = isFocused;

  /**
   * The colour model for one frame, computed directly rather than read back
   * from the render. The export loop used to advance `frameIndex` and then wait
   * two animation frames for React to commit before it could capture; that is
   * 33 ms of pure waiting per year at 60 Hz, and unbounded when the tab is
   * throttled. Colouring is a pure function of (data, choropleth, palette), so
   * the loop can just ask for it.
   */
  const modelForFrame = (index, baseFields) => {
    const st = getState();
    let choro = st.choropleth;
    if (hasTimeline(st.timeline) && st.timeline.lockScale !== false
      && st.choropleth.field === (st.timeline.label || 'Value')) {
      const extent = timelineExtent(st.timeline);
      if (extent) choro = { ...choro, min: choro.min ?? extent.min, max: choro.max ?? extent.max };
    }
    const data = timelineFrame(st.data, st.timeline, index, st.derived);
    return buildColorModel(data, choro, getMapPalette(st.theme, st.mapColors),
      st.derived.length ? analyzeFields(data) : analyzeFrameFields(data, st.timeline.label || 'Value', baseFields));
  };

  // Field metadata is derived from the current frame, so with a locked scale the
  // panel would report this year's extremes while the legend showed every
  // year's. Show the range that is actually colouring the map.
  const panelFields = useMemo(() => {
    if (frameChoropleth === s.choropleth) return colorModel.fields;
    const label = s.timeline.label || 'Value';
    return colorModel.fields.map((f) => (f.field === label && f.kind === 'numeric'
      ? { ...f, min: frameChoropleth.min, max: frameChoropleth.max, allYears: true }
      : f));
  }, [colorModel.fields, frameChoropleth, s.choropleth, s.timeline.label]);

  useEffect(() => {
    if (!colorModel.fields.length) return;
    if (!colorModel.fields.some((f) => f.field === s.choropleth.field)) {
      set({ choropleth: defaultChoropleth(frameData, s.choropleth) });
    }
  }, [frameData, colorModel.fields, s.choropleth]);

  // Keep the scrubber inside the loaded range when a new CSV shortens it.
  useEffect(() => {
    const i = clampIndex(s.timeline, s.frameIndex);
    if (i !== s.frameIndex) set({ frameIndex: i });
  }, [s.timeline, s.frameIndex]);

  // Every region with a value for this year, as a positioned label. The rows
  // themselves are built in `labels.js`, so the overlay and an exported
  // animation frame ask the same function for the same year's numbers.
  const valueLabels = useMemo(() => {
    if (!s.timeline.showValues) return [];
    return frameLabels(frameData, s.choropleth, regions, {
      compact: s.timeline.compactValues !== false,
      pointFor: (region) => labelPoint(region.feature)
    });
  }, [s.timeline.showValues, s.timeline.compactValues, frameData, regions, s.choropleth]);

  // "Try an example dataset" from the landing page, and the same action from
  // the first-visit card.
  const applyExample = useCallback(() => {
    const rows = regions;
    if (!rows.length) { say('Map data is still loading — try again in a moment.'); return; }
    commit({ data: exampleDataset(rows), choropleth: { ...getState().choropleth, ...EXAMPLE_CHOROPLETH } });
    say(`Example dataset loaded — land area for ${rows.length} regions.`);
  }, [regions, say]);

  useEffect(() => {
    if (!regions.length) return;
    if (consumeExample()) applyExample();
  }, [regions, applyExample]);

  /**
   * View-only is only a lock on this session's controls. A copy drops it and is
   * an ordinary world from then on.
   */
  const makeEditableCopy = () => onKeepCopy(getState().shareMeta?.title || getState().alteraWorld?.name || 'Shared map');

  // Country selection in Explore is also a temporary camera focus. Keep the
  // previous framing until the selection is dismissed, including switches
  // directly from one country to another.
  const selectionCameras = useRef(null);
  const closeSelection = useCallback(() => {
    const current = getState();
    const cameras = selectionCameras.current;
    selectionCameras.current = null;
    setHover(null);
    clearSelection();
    if (current.destination !== 'explore' || !cameras) return;
    if (cameras.map || current.view === 'map') {
      if (cameras.map) mapApi.current?.setCamera(cameras.map);
      else mapApi.current?.resetView();
    }
    if (cameras.globe || current.view === 'globe') {
      const camera = cameras.globe || { ...globeApi.current?.pointOfView(), altitude: 2.2 };
      globeApi.current?.flyTo(camera, 0);
    }
  }, []);
  const onSelect = useCallback((key) => {
    if (!key) { closeSelection(); return; }
    const current = getState();
    const region = regionsByKey.get(key);
    setHover(null);
    // View and Export share the right edge with the region panel, so choosing a
    // region takes their place rather than stacking on top of them.
    setPanel((open) => (UTILITY_PANELS.includes(open) ? null : open));
    if (current.destination === 'explore' && region) {
      if (!selectionCameras.current) selectionCameras.current = {
        map: mapApi.current?.getCamera(), globe: globeApi.current?.pointOfView()
      };
      set({ selection: key, playing: false, focus: focusFor(region, current.detail), rotationsPerMinute: 0 });
    } else set({ selection: key, playing: false });
  }, [regionsByKey, closeSelection]);
  useEffect(() => { selectionCameras.current = null; }, [s.destination]);
  const onHover = useCallback((h) => setHover(h), []);

  // Stable props keep the memoized views out of every hover-driven re-render;
  // with the province dataset that is the difference between a repaint of
  // 4,599 paths per mouse move and none at all.
  const viewProps = useMemo(
    () => ({ regions, rivers, lakes, onSelect, onHover, colorForRegion: focusColor, focusKey, focusBox }),
    [regions, rivers, lakes, onSelect, onHover, focusColor, focusKey, focusBox]
  );

  const onSearchPick = (r) => {
    onSelect(r.key);
    if (getState().destination !== 'explore' && getState().view === 'globe') {
      const [lng, lat] = regionCentroid(r);
      window.dispatchEvent(new CustomEvent('idg-fly', { detail: { lat, lng } }));
    }
  };

  // --- area of focus ---------------------------------------------------------
  // Both views expose the same `fitFeature`, so framing the focus is one call
  // against whichever one is showing rather than two code paths.
  const activeApi = () => (s.view === 'globe' ? globeApi.current : mapApi.current);

  const fitFocus = useCallback((target, animate = true) => {
    const api = s.view === 'globe' ? globeApi.current : mapApi.current;
    if (!target) return false;
    // A region frames its geometry; a drawn area frames itself.
    return !!api?.fitFeature?.(target.kind === 'box' ? target : target.feature, { animate });
  }, [s.view]);

  const applyFocus = (region) => {
    if (!region) return;
    setFocus(region, getState().detail);
    // A globe that keeps spinning drags the area straight back out of frame —
    // and OrbitControls' auto-rotation overrides the flight while it runs — so
    // focusing stops it. The checkbox reflects the change; clearing the focus
    // does not switch it back on behind the user's back.
    if (getState().rotationsPerMinute > 0) set({ rotationsPerMinute: 0 });
    say(`Focused on ${region.name}. The rest of the map is dimmed behind it.`);
  };

  const dropFocus = () => {
    if (getState().destination === 'explore' && selectionCameras.current) { closeSelection(); return; }
    if (!getState().focus) return;
    clearFocus();
    setDrawing(false);
    say('Focus cleared.');
  };

  /** Drawn in whichever view is showing; the resulting box applies to both. */
  const startDrawing = () => {
    say(`Drag a rectangle on the ${getState().view === 'globe' ? 'globe' : 'map'} to set the area.`);
    setDrawing(true);
  };

  // Switching views puts the tool down rather than leaving it armed somewhere
  // it was not picked up.
  useEffect(() => () => setDrawing(false), [s.view]);

  const finishDrawing = useCallback((box) => {
    setDrawing(false);
    if (!box) return;
    const focus = focusForBox(box);
    if (!focus) { say('That area was too small to use.'); return; }
    // It replaces a selected region's focus, and with it the camera to go back to.
    selectionCameras.current = null;
    set({ focus, ...(getState().destination === 'explore' ? { selection: null } : {}) });
    if (getState().rotationsPerMinute > 0) set({ rotationsPerMinute: 0 });
    say(`Focused on the drawn area — ${focus.name}.`);
  }, [say]);

  /**
   * Frame the focused area when it is set, when a project or link restores one,
   * and when the view switches — the other view has never been pointed at it.
   * The token stops a re-render from re-flying a view that is already there.
   */
  const fitToken = useRef('');
  useEffect(() => {
    const target = focusBox || focused;
    if (!target) { fitToken.current = ''; return; }
    const token = `${focusBox ? `box:${focusBox.west},${focusBox.south},${focusBox.east},${focusBox.north}` : focused.key}|${s.view}`;
    if (fitToken.current === token) return;
    fitToken.current = token;
    // A beat of slack: a view that has just been switched to, or has just
    // received a new dataset, has not measured itself yet. Scheduled on both a
    // frame and a timer because a share link opened in a background tab gets no
    // frames at all, and would otherwise never be framed on its own focus.
    let done = false;
    const run = () => { if (done) return; done = true; fitFocus(target); };
    const frame = requestAnimationFrame(run);
    const timer = setTimeout(run, 60);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [focused, focusBox, s.view, fitFocus]);

  // --- share links -----------------------------------------------------------------
  const copyShareLink = async () => {
    let url;
    setSharing(true);
    try {
      if (!(await refreshFeatureFlags()).export_to_url) { say('Share links are disabled.'); return; }
      url = await createShareLink(getState(), {
        viewOnly: shareOptions.viewOnly,
        meta: shareOptions.viewOnly ? shownMeta() : { title: worldName() },
        interactiveTimeline: shareOptions.interactiveTimeline !== false
      });
      if (await copyText(url)) say(`${shareOptions.viewOnly ? 'View-only link' : 'Share link'} copied.`);
      else setPendingShare(url);
    } catch (e) {
      // Saving can outlast the moment in which a browser allows copying.
      if (url) setPendingShare(url);
      else say(`Share failed: ${e.message}.`);
    } finally { setSharing(false); }
  };

  // --- import / export ----------------------------------------------------------------
  const missedNote = (missed) =>
    missed.length ? `, ${missed.length} not found (${missed.slice(0, 3).join(', ')}…)` : '';

  /**
   * `mode` decides what a second CSV means, because both readings are right in
   * different moments and guessing produced the worst of both: re-importing a
   * corrected file whose header cell happened to be blank left the original
   * behind under its old name, and the switcher then offered two measures for
   * one dataset.
   *
   * So the buttons say which they are. "Replace" drops the series on screen
   * first; "Add" keeps everything. A file whose name matches an existing series
   * overwrites that one either way, since they are the same measure.
   */
  const importTimelineCSV = (text, mode = 'add', source = { kind: 'paste', name: '' }, importRegions = regions) => {
    const { label, years, values, matched, missed } = csvToTimeline(text, importRegions);
    if (!matched) throw new Error('No region in the first column matched a code or name.');
    const current = getState().timeline;
    const base = mode === 'replace' && current.series?.[current.label] && current.label !== label
      ? { ...current, series: Object.fromEntries(Object.entries(current.series).filter(([k]) => k !== current.label)) }
      : current;
    commit({
      timeline: putSeries(base, label, years, values),
      // Point the colouring at the imported series so a fresh import is visible
      // immediately, exactly as a plain CSV import would be.
      choropleth: { ...getState().choropleth, field: label, kind: 'numeric', min: null, max: null }
    });
    set({
      playing: false,
      frameIndex: 0,
      sources: { ...getState().sources, series: { ...getState().sources.series, [label]: { ...source, matching: { matched, missed, years: years.length } } } }
    });
    setPanel('data');
    say(`Timeline imported: ${matched} regions across ${years.length} years (${years[0]}–${years[years.length - 1]})${missedNote(missed)}.`);
  };

  const onImportFile = async (file, mode = 'auto', confirmed = false) => {
    try {
      const importRegions = getState().detail === s.detail ? regions : await loadRegions(getState().detail);
      // Read once into a local, and never keep the File itself: holding the
      // handle keeps the whole picked file alive, and the <input> is reset
      // below so the browser can release it as soon as this returns.
      const text = await file.text();
      const source = { kind: 'file', name: file.name };
      const isJSON = !file.name.toLowerCase().endsWith('.csv') && text.trimStart().startsWith('{');
      if (isJSON) { await loadJSONString(text, source); return; }
      // Values belong to a world. Earth is only for looking around, so they start one.
      if (getState().destination === 'explore') { onStartCSV(file); return; }
      if (!confirmed) {
        const rows = parseCSV(text);
        if (rows.length < 2) throw new Error('CSV needs a header row plus at least one data row.');
        setCSVPreview({ rows, name: file.name, mode, regions: importRegions });
        return;
      }
      if (mode === 'timeline' || mode === 'timeline-replace' || (mode === 'auto' && isTimelineCSV(text))) {
        importTimelineCSV(text, mode === 'timeline-replace' ? 'replace' : 'add', source, importRegions);
        return;
      }
      const { patch, points, matched, missed } = csvToData(text, importRegions);
      if (points) {
        if (!matched) throw new Error('No valid latitude/longitude rows.');
        commit({ points: [...getState().points, ...points.map((point, index) => ({ ...point, id: `point-${getState().points.length + index}` }))] });
        say(`${matched} points imported${missedNote(missed)}.`); return;
      }
      if (!matched) throw new Error('No region matched a code or name.');
      const { data, newFields } = mergeDataPatch(getState().data, patch);
      commit({ data, sources: { ...getState().sources, data: { ...source, matching: { matched, missed } } }, choropleth: defaultChoropleth(data, getState().choropleth) });
      say(`${Object.keys(patch).length} regions updated, ${newFields} new fields${missedNote(missed)}.`);
    } catch (e) { say(`Import failed: ${e.message}`); }
  };

  /**
   * Unload one of the rows the data panel lists.
   *
   * Everything goes through the state the importers write to, so removing a row
   * removes the data itself — the map recolours, the legend drops, and the
   * switcher stops offering it — rather than hiding a label over data that is
   * still there.
   */
  const deleteLoaded = (id) => {
    const st = getState();
    if (id === 'derived') { commit({ derived: [] }); say('Calculated data removed.'); return; }
    if (id === 'points') { commit({ points: [] }); say('Point data removed.'); return; }
    if (id === 'data') {
      commit({ data: {} });
      set({ sources: { ...st.sources, data: null } });
      say('Region data removed.');
      return;
    }
    const name = id.startsWith('series:') ? id.slice(7) : null;
    if (!name || !st.timeline.series?.[name]) return;
    const series = { ...st.timeline.series };
    delete series[name];
    const next = Object.keys(series)[0];
    const sources = { ...st.sources, series: { ...st.sources.series } };
    delete sources.series[name];
    commit({
      timeline: next
        ? { ...st.timeline, series, label: next, years: series[next].years, values: series[next].values }
        : { ...st.timeline, series, years: [], values: {} }
    });
    set({ sources, frameIndex: 0, playing: false });
    say(`Removed ${name}.`);
  };

  /**
   * Returns true when the text actually loaded, so the panel knows whether to
   * put its editor away or leave the text there to be corrected. A whole map
   * opens as a world of its own; bare region values are added to this one.
   */
  const loadJSONString = async (text, source = { kind: 'paste', name: '' }) => {
    if (!text.trimStart().startsWith('{') && text.includes(',') && text.includes('\n')) {
      onImportFile({ name: 'pasted.csv', text: async () => text }, 'auto'); setJsonDraft(''); return true;
    }
    let j;
    try { j = JSON.parse(text); } catch (e) { setJsonError(`That is not valid JSON — ${e.message}`); if (source.kind === 'file') say('Could not open that file: it is damaged, or is not a project file.'); return false; }
    if (isWholeProject(j)) return onProject(text, source.name);
    try {
      if (getState().destination === 'explore') throw new Error(`open a ${APP.noun} first`);
      const { data } = sanitizePayload({ data: j });
      if (!Object.keys(data).length) throw new Error('it holds no region values');
      commit({ data, sources: { ...getState().sources, data: source } });
      setJsonError('');
      setJsonDraft('');
      say('Region values added.');
      return true;
    } catch (e) { setJsonError(`That JSON could not be loaded — ${e.message}`); say(`Could not load that file: ${e.message}.`); return false; }
  };
  // A CSV that was dropped where no world was open starts this one.
  const startFile = useRef(file);
  useEffect(() => {
    if (!startFile.current || !regions.length) return;
    const waiting = startFile.current;
    startFile.current = null;
    onImportFile(waiting, 'auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regions]);

  const exportCSV = () => { const st = getState(); download(`${fileSlug(worldName())}.csv`, hasTimeline(st.timeline) ? observationCSV(st) : dataToCSV(st.data, regions), 'text/csv'); };

  // Templates list every code the importer accepts for a dataset, so a user can
  // fill one in without guessing at spellings. The dataset is fetched on demand
  // and cached by geo.js, so asking for subnational codes while viewing
  // countries does not disturb the current view.
  const downloadExample = async (detail, shape) => {
    setExampleBusy(true);
    try {
      const rows = detail === s.detail ? regions : await loadRegions(detail);
      const scope = detail === 'provinces' ? 'subnational' : 'national';
      if (shape === 'timeline') {
        const thisYear = new Date().getFullYear();
        const years = Array.from({ length: 11 }, (_, i) => String(thisYear - 10 + i));
        download(`example-${scope}-by-year.csv`, timelineTemplateCSV(rows, detail, years), 'text/csv');
      } else {
        download(`example-${scope}-codes.csv`, codesTemplateCSV(rows, detail), 'text/csv');
      }
      say(`Example CSV downloaded — ${rows.length} ${scope} codes.`);
    } catch (e) {
      say(`Could not build the example CSV: ${e.message}`);
    } finally { setExampleBusy(false); }
  };

  // --- image export -------------------------------------------------------------------
  // Both views hand back a plain canvas; everything drawn on top of it lives in
  // exporter.js so a PNG and one frame of a GIF are composed by the same code.
  const captureView = (pixelRatio) => activeApi().captureCanvas(pixelRatio);

  /**
   * Where this frame's numbers go, laid out against the live view.
   *
   * Not read back off the on-screen overlay: a frame of an animation is a year
   * the view is not showing — the 2D fast path deliberately never advances it —
   * so the overlay's numbers belonged to whatever year the user had scrubbed
   * to, and stayed there for the whole GIF while the colours moved underneath.
   * Text is measured against a canvas in the same face the export draws in,
   * since there is no DOM node to measure for a year that is not on screen.
   */
  const labelMeasure = useRef(null);
  const labelsForFrame = (index) => {
    const st = getState();
    if (!st.timeline.showValues) return [];
    const api = activeApi();
    if (!api?.project) return [];
    if (!labelMeasure.current) {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = labelFont();
      labelMeasure.current = ctx;
    }
    const ctx = labelMeasure.current;
    const rows = frameLabels(timelineFrame(st.data, st.timeline, index, st.derived), st.choropleth, regions, {
      compact: st.timeline.compactValues !== false,
      pointFor: (region) => labelPoint(region.feature)
    });
    const { width, height } = api.size();
    return placeLabels(rows, {
      project: (lng, lat) => api.project(lng, lat),
      width,
      height,
      // The same padding `ValueLabels` adds around a measured DOM box.
      measure: (label) => ({ w: ctx.measureText(label.text).width + 6, h: 17 })
    });
  };

  const composeCurrentFrame = async ({ pixelRatio = 1, maxWidth, frameIndex, renderer, model: given, highlight = true, labels } = {}) => {
    const st = getState();
    const model = given || colorModelRef.current;
    // The replay renderer is handed the wrapped colour function, not the raw
    // model, so an exported frame dims exactly what the screen dims — unless
    // the export was asked to leave the highlight out, in which case it gets
    // the plain model and every region keeps its own colour.
    const source = renderer
      ? renderer.draw(highlight
        ? dimOutsideFocus(model.color, focusRef.current, getMapPalette(st.theme, st.mapColors))
        : model.color)
      : await captureView(pixelRatio);
    const composed = composeFrame({
      source,
      background: getMapPalette(st.theme, st.mapColors).spaceBg,
      chrome: readChrome(),
      legend: exportOptions.legend ? model.legend : null,
      meta: exportOptions.includeMeta ? shownMeta() : null,
      credits: sourceCredits(st.sources, yearAt(st.timeline, frameIndex ?? st.frameIndex)),
      creditReserve: sourceCredits(st.sources, yearAt(st.timeline, frameIndex ?? st.frameIndex)),
      caption: exportOptions.caption && hasTimeline(st.timeline)
        ? yearAt(st.timeline, frameIndex ?? st.frameIndex)
        : null,
      logo: await loadImage(st.theme === 'dark' ? logoMarkDark : logoMarkLight),
      labels: labels || labelPlacement.current,
      viewWidth: activeApi()?.size().width,
      maxWidth: comparing && maxWidth ? Math.floor(maxWidth / 2) : maxWidth
    });
    if (!comparing || !comparisonApi.current) return composed;
    const second = composeFrame({
      source: await comparisonApi.current.captureCanvas(pixelRatio),
      background: getMapPalette(st.theme, st.mapColors).spaceBg, chrome: readChrome(),
      legend: exportOptions.legend ? comparisonModelRef.current.legend : null,
      credits: sourceCredits(st.sources, yearAt(st.timeline, frameIndex ?? st.frameIndex)),
      caption: exportOptions.caption ? yearAt(st.timeline, frameIndex ?? st.frameIndex) : null,
      logo: await loadImage(st.theme === 'dark' ? logoMarkDark : logoMarkLight),
      labels: comparisonLabels.current, viewWidth: comparisonApi.current.size().width,
      maxWidth: maxWidth ? Math.floor(maxWidth / 2) : undefined
    });
    const joined = document.createElement('canvas');
    joined.width = composed.width + second.width; joined.height = Math.max(composed.height, second.height);
    const context = joined.getContext('2d'); context.fillStyle = getMapPalette(st.theme, st.mapColors).spaceBg;
    context.fillRect(0, 0, joined.width, joined.height); context.drawImage(composed, 0, 0); context.drawImage(second, composed.width, 0);
    return joined;
  };

  // Let React commit the new frame and both renderers repaint before reading
  // the canvas back; one frame is not always enough for the WebGL layer.
  const settle = () => new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(finish, 0)));
    // A hidden or backgrounded tab may not paint for seconds at a time. Without
    // a ceiling the export loop parks inside this promise, which also means it
    // never reaches its own cancellation check — pressing Cancel did nothing.
    setTimeout(finish, 250);
  });

  // One export at a time: two concurrent runs would both drive frameIndex and
  // interleave their frames into each other's encoders.
  const exportRun = useRef(null);

  const cancelExport = () => {
    if (exportRun.current) exportRun.current.cancelled = true;
  };

  const exportPixelMap = async (options) => {
    if (exportRun.current || s.view !== 'map') return;
    const run = { cancelled: false };
    exportRun.current = run;
    setExportingPixels(true);
    setExporting('Rendering pixel map…');
    try {
      // Keep the projection and geography associated with this export.
      const api = mapApi.current;
      const [riverData, lakeData] = await Promise.all([
        options.rivers ? loadRaw('rivers') : null,
        options.lakes ? loadRaw('lakes') : null
      ]);
      if (run.cancelled) return;
      const scene = api.pixelMapScene(options, { rivers: riverData, lakes: lakeData });
      const blob = await exportPixelPNG(scene, options, { cancelled: () => run.cancelled,
        onProgress: ({done,total}) => setExporting(`Rendering pixel map… ${Math.round(done/total*100)}%`) });
      if (run.cancelled) return;
      downloadBlob(`${fileSlug(worldName())}-pixel-${options.output}.png`, blob);
      say(`Pixel map exported at ${scene.size.w}×${scene.size.h}.`);
    } catch (error) { say(`Pixel export failed: ${error.message}`); }
    finally { exportRun.current = null; setExporting(''); setExportingPixels(false); }
  };

  const exportImage = async () => {
    if (exportRun.current) return;
    const spec = EXPORT_FORMATS.find((f) => f.id === exportOptions.format) || EXPORT_FORMATS[0];
    const stamp = hasTimeline(s.timeline) ? yearAt(s.timeline, s.frameIndex) : new Date().toISOString().slice(0, 10);
    const run = { cancelled: false };
    exportRun.current = run;
    // The globe and the SVG rasterizer both capture whatever is on screen, so
    // the only way to leave the highlight out of those is to take it off the
    // screen for the duration and put it back afterwards.
    const suppressed = exportOptions.highlight === false ? getState().focus : null;
    if (suppressed) set({ focus: null });
    try {
      if (['gif', 'webm'].includes(exportOptions.format)) {
        const video = exportOptions.format === 'webm' && webmSupported();
        if (exportOptions.format === 'webm' && !video) say('WebM is unavailable in this browser — exporting GIF instead.');
        const animationFormat = video ? 'WebM' : 'GIF';
        const { timeline } = getState();
        if (!hasTimeline(timeline)) throw new Error('Import a timeline CSV first.');
        const restore = getState().frameIndex;
        const wasPlaying = getState().playing;
        set({ playing: false });
        const seconds = exportOptions.gifSeconds ?? timeline.secondsPerFrame;
        const highlight = exportOptions.highlight !== false;
        // Degrees of longitude the globe turns between frames. The 2D map has no
        // camera to turn, and the replay renderer draws from cached geometry, so
        // spin only applies to a globe export — and asking for it means giving
        // up the fast path, because each frame is now a different view.
        const spin = s.view === 'globe' ? Number(exportOptions.gifSpin) || 0 : 0;
        const writer = (video ? createWebMWriter : createGIFWriter)({ delayMs: Math.round(seconds * 1000) });
        // The 2D map can replay a timeline from cached geometry instead of
        // re-rasterizing the whole SVG once per year; see MapView.frameRenderer.
        const fast = s.view === 'map' && !comparing
          ? mapApi.current.frameRenderer?.({ maxWidth: GIF_MAX_WIDTH, focus: highlight })
          : null;
        const startView = spin ? globeApi.current?.pointOfView?.() : null;
        const started = performance.now();
        const exportFields = analyzeFields(getState().data);
        try {
          for (let i = 0; i < timeline.years.length; i++) {
            if (run.cancelled) break;
            setExportProgress({ done: i, total: timeline.years.length, year: timeline.years[i] });
            setExporting(`Rendering ${timeline.years[i]}…`);
            if (fast) {
              // The on-screen map is deliberately not advanced here. Nothing in
              // this path reads it — the frame is rendered from cached geometry
              // and a directly computed colour model — and re-rendering the live
              // view once per year was, after the capture itself, the largest
              // remaining cost. Progress is reported instead.
              //
              // Yield as a microtask most frames and give the event loop a real
              // turn only every few, so progress still paints and Cancel still
              // responds. A setTimeout per frame is clamped to a second or more
              // in a backgrounded tab, which made a fast export look slow purely
              // because the user had switched away from it.
              if (i % 5 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
              else await Promise.resolve();
              await writer.add(await composeCurrentFrame({
                maxWidth: GIF_MAX_WIDTH, frameIndex: i, renderer: fast, model: modelForFrame(i, exportFields), highlight,
                labels: labelsForFrame(i)
              }));
            } else {
              set({ frameIndex: i });
              if (spin && startView) {
                // Turned instantly, not tweened: the frame is captured straight
                // after, and a tween would still be part-way there.
                globeApi.current.flyTo({ ...startView, lng: startView.lng + spin * i }, 0);
              }
              await settle();
              // Laid out after the camera has moved, so a spinning export puts
              // each number where its region actually is in that frame.
              await writer.add(await composeCurrentFrame({
                maxWidth: GIF_MAX_WIDTH, frameIndex: i, highlight, labels: labelsForFrame(i)
              }));
            }
          }
          if (run.cancelled) { say('Export cancelled.'); return; }
          setExporting(`Encoding ${animationFormat}…`);
          setExportProgress({ done: timeline.years.length, total: timeline.years.length });
          const blob = await writer.finish();
          const seconds = (performance.now() - started) / 1000;
          downloadBlob(`${fileSlug(worldName())}-${stamp}.${video ? 'webm' : 'gif'}`, blob);
          say(`${animationFormat} exported — ${writer.frames} frames, ${(blob.size / 1048576).toFixed(1)} MB, ${seconds.toFixed(1)}s.`);
        } finally {
          writer.dispose?.();
          fast?.dispose();
          if (startView) globeApi.current?.flyTo?.(startView, 0);
          set({ frameIndex: restore, playing: wasPlaying });
        }
        return;
      }
      setExporting('Rendering…');
      await settle();
      const canvas = await composeCurrentFrame({ pixelRatio: exportOptions.scale, highlight: exportOptions.highlight !== false });
      if (run.cancelled) { say('Export cancelled.'); return; }
      download(`${fileSlug(worldName())}-${s.view}-${stamp}.${spec.extension}`, canvasToDataURL(canvas, spec.id));
      say(`${spec.label} exported at ${canvas.width}×${canvas.height}.`);
    } catch (e) {
      say(`Export failed: ${e.message}`);
    } finally {
      if (suppressed) set({ focus: suppressed });
      exportRun.current = null;
      setExporting('');
      setExportProgress(null);
    }
  };

  const navItems = onEarth ? [
    { id: 'explore', label: 'Countries', icon: '◎', hint: 'Country guides and World Bank maps' },
    { id: 'export', label: 'Export', icon: '↗', hint: 'Share or download this map' }
  ] : [
    ...(s.alteraWorld && !s.viewOnly ? [{ id: 'borders', label: 'Borders', icon: '✎', hint: 'Brush, fill, rename, merge or split polities' }] : []),
    ...(s.viewOnly ? [] : [
      { id: 'data', label: 'Data', icon: '▤', hint: 'Add values from a file or by hand' },
      { id: 'style', label: 'Style', icon: '◐', hint: 'Colors, scale and calculations' }
    ]),
    { id: 'export', label: 'Export', icon: '↗', hint: 'Share or download this map' }
  ];
  const activeNav = alteraMode ? 'borders' : panel;
  const pickNav = (next) => {
    if (next === 'borders') { if (!alteraMode) openBorders(); return; }
    const open = !alteraMode && panel === next;
    setAlteraMode(null);
    pickPanel(open ? null : next);
  };
  const panelTitles = {
    explore: ['Explore present-day Earth'],
    view: ['View settings'],
    data: ['Data & attributes'],
    style: ['Style & calculate'],
    export: ['Export this map']
  };
  const showTimeline = featureFlags.timeline && (panel === 'timeline' || (hasTimeline(s.timeline) && !s.staticTimeline));
  const utilityOpen = UTILITY_PANELS.includes(panel);

  return (
    <div className={`app ${s.viewOnly ? 'view-only' : ''}`}>
      <header className="topbar" data-panel-nav>
        {s.viewOnly ? <span className="brand-block"><ResponsiveBrand /></span> : <WorldBar />}

        {!isLockedArtifact && <WorkNav items={navItems} active={activeNav} onPick={pickNav} className="work-nav-top" />}

        <div className="topbar-tail">
          {!s.viewOnly && !alteraMode && <HistoryButtons />}
          <button className="btn" onClick={() => { setAlteraMode(null); pickPanel(!alteraMode && panel === 'view' ? null : 'view'); }} aria-expanded={!alteraMode && panel === 'view'}>View</button>
          {isLockedArtifact && <button className="btn primary" onClick={() => pickPanel(panel === 'export' ? null : 'export')} aria-expanded={panel === 'export'}>Export ↗</button>}
          {onEarth && !s.viewOnly && <button className="btn primary" onClick={() => onKeepCopy(s.choropleth.field || `Untitled ${APP.noun}`)}>Save as a {APP.noun}</button>}
          <ThemeSwitch />
        </div>
      </header>

      {s.viewOnly && (
        <div className="view-only-bar" role="status">
          <span className="cu-label">{isLockedArtifact ? 'Interactive map · Read only' : 'View only'}</span>
          <span className="dim small">
            {s.shareMeta?.title ? <strong>{s.shareMeta.title}</strong> : 'Shared visualization'}
            {s.shareMeta?.author ? ` · ${s.shareMeta.author}` : ''}
            {s.shareMeta?.date ? ` · ${s.shareMeta.date}` : ''}
          </span>
          {s.shareMeta?.description && <span className="dim small">{s.shareMeta.description}</span>}
          {s.shareMeta?.source && <span className="dim small">Source: {s.shareMeta.source}</span>}
          {!isLockedArtifact && <button className="btn primary" onClick={makeEditableCopy}>Make an editable copy</button>}
        </div>
      )}

      {!alteraMode && (
        <div className="stage-toolbar" data-panel-keep>
          <div className="scene-heading">
            <strong>{s.choropleth.field || (onEarth ? 'Present-day Earth' : usingAlteraWorld ? `${activeAlteraWorld.regions.length} polities` : 'Today’s borders')}</strong>
            <span className="dim small">
              {usingAlteraWorld
                ? (s.choropleth.field ? `${activeAlteraWorld.regions.length} polities` : 'Imported from a picture')
                : s.destination === 'explore' && s.atlas
                  ? `World Bank WDI · retrieved ${Object.values(s.sources.series).find(source => source?.kind === 'world-bank')?.retrievedAt?.slice(0, 10) || '—'}`
                  : s.destination === 'explore' ? 'Country guides and World Bank maps' : 'Your data'}
            </span>
          </div>
          <SearchBox regions={regions} onPick={onSearchPick} />
          <div className="btn-group" aria-label="Map view">
            <button className={`btn ${s.view === 'map' ? 'active' : ''}`} aria-pressed={s.view === 'map'} onClick={() => set({ view: 'map' })}>2D map</button>
            <button className={`btn ${s.view === 'globe' ? 'active' : ''}`} aria-pressed={s.view === 'globe'} disabled={!s.webglOk} onClick={() => set({ view: 'globe' })}>3D globe</button>
          </div>
        </div>
      )}

      <main className={`stage ${comparing ? 'map-comparison' : ''}`} hidden={panel === 'admin'}
        onDragEnter={(event) => { if (s.viewOnly || !event.dataTransfer.types.includes('Files')) return; event.preventDefault(); dragDepth.current++; setDraggingFile(true); }}
        onDragOver={(event) => { if (!s.viewOnly && event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
        onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDraggingFile(false); }}
        onDrop={(event) => {
          event.preventDefault(); dragDepth.current = 0; setDraggingFile(false);
          if (s.viewOnly) return;
          const imgFile = [...event.dataTransfer.files].find((entry) => /\.(png|jpe?g|webp|gif)$/i.test(entry.name));
          if (imgFile) { onPicture(imgFile); return; }
          const file = [...event.dataTransfer.files].find((entry) => /\.(csv|json)$/i.test(entry.name));
          if (file) onImportFile(file, 'auto'); else say('Drop a map image (PNG/JPG/WebP) or a CSV/JSON file.');
        }}>
        {alteraMode && !s.viewOnly && (
          <AlteraWorkflow
            key={alteraMode}
            baseCountries={baseCountries}
            initialStep={alteraMode}
            existingWorld={alteraMode === 'edit' ? editableAlteraWorld : null}
            initialDraft={borderDraft}
            onDraft={keepDraft}
            named={false}
            onReplace={() => setReplacing(true)}
            onComplete={applyBorders}
            onCancel={() => { setAlteraMode(null); setBorderDraft(null); }}
          />
        )}
        {draggingFile && !alteraMode && <div className="drop-target">Drop a map image (PNG/JPG/WebP) to import, or a CSV/JSON file</div>}
        {!alteraMode && s.webglOk && globeMounted && (
          <div aria-hidden={s.view !== 'globe'} className={`view-layer ${s.view === 'globe' ? 'shown' : 'hidden'}`}>
            <Suspense fallback={<div role="status">Loading globe…</div>}>
              <GlobeView {...viewProps} apiRef={globeApi} drawing={drawing && s.view === 'globe'} onDrawn={finishDrawing} />
            </Suspense>
            <ValueLabels apiRef={globeApi} labels={valueLabels} active={s.view === 'globe'} placementRef={labelPlacement} onHover={onHover} />
          </div>
        )}
        {!alteraMode && (
          <div aria-hidden={s.view !== 'map'} className={`view-layer ${s.view === 'map' ? 'shown' : 'hidden'} ${comparing ? 'comparison-a' : ''}`}>
            <MapView {...viewProps} active={s.view === 'map'} apiRef={mapApi} drawing={drawing && s.view === 'map'} onDrawn={finishDrawing} />
            <ValueLabels apiRef={mapApi} labels={valueLabels} active={s.view === 'map'} placementRef={labelPlacement} onHover={onHover} />
          </div>
        )}
        {!alteraMode && (
          <div className="zoom-controls" aria-label="Zoom controls">
            <button className="btn" onClick={() => activeApi()?.zoomBy?.(1.5)} title="Zoom in (+)" aria-label="Zoom in">＋</button>
            <button className="btn" onClick={() => activeApi()?.zoomBy?.(1 / 1.5)} title="Zoom out (−)" aria-label="Zoom out">−</button>
            <button className="btn" onClick={() => activeApi()?.resetView?.()} title="Reset view (0)" aria-label="Reset view">⟲</button>
          </div>
        )}

        {comparing && <div className="view-layer shown comparison-b">
          <MapView {...viewProps} colorForRegion={dimOutsideFocus(comparisonModel.color, isFocused, pal)} apiRef={comparisonApi} />
          <ValueLabels apiRef={comparisonApi} labels={comparisonValueLabels} active placementRef={comparisonLabels} onHover={onHover} />
          <div className="comparison-caption">B · {comparisonField}</div>
          {comparisonModel.active && <Legend legend={comparisonModel.legend} />}
        </div>}
        {comparing && <div className="comparison-caption comparison-caption-a">A · {s.timeline.label}</div>}

        {loadError && <div className="load-error" role="status">{loadError}<button onClick={() => setLoadAttempt(value => value + 1)}>Retry map data</button><button onClick={() => setLoadError('')}>Dismiss</button></div>}
        {loading && <div className="loading" role="status">Loading map data…</div>}

        {/* The top of the stage is the one edge nothing else claims: the legend
            owns the bottom-right, the zoom stack the bottom-left, and the
            timeline dock the full width beneath them. */}
        {!alteraMode && (
          <div className="stage-chips">
            {s.focus && <FocusBar
              focus={s.focus}
              region={focused}
              regions={regions}
              detail={s.detail}
              onFocus={applyFocus}
              onClear={dropFocus}
              onDraw={startDrawing}
              drawing={drawing}
              onRefit={() => fitFocus(focusBox || focused)}
              onShowDetail={() => set({ detail: s.focus.detail, selection: null })}
            />}
            <FieldSwitch fields={panelFields} />
          </div>
        )}

        {!alteraMode && panel && panel !== 'timeline' && panel !== 'admin' && (
          <WorkPanel
            key={panel}
            className={utilityOpen ? 'utility-sheet' : 'destination-panel'}
            title={panelTitles[panel][0]}
            subtitle={panelTitles[panel][1]}
            onClose={() => { setJsonDraft(''); showPanel(pendingPanel === undefined ? null : pendingPanel); setPendingPanel(undefined); }}
            discardRequested={pendingPanel !== undefined}
            onKeepEditing={() => setPendingPanel(undefined)}
            hasDraft={panel === 'data' && !!jsonDraft.trim()}
          >
            {panel === 'explore' && <CountryExplorer readOnly={s.viewOnly} onNotice={say} />}
            {panel === 'view' && <ExplorePanel
              projections={PROJECTIONS}
              hasFocus={!!s.focus}
              onDraw={startDrawing}
              drawing={drawing}
            >
              <AppearancePanel />
            </ExplorePanel>}
            {panel === 'data' && <DataPanel
              draft={jsonDraft}
              setDraft={(text) => { setJsonDraft(text); if (jsonError) setJsonError(''); }}
              jsonError={jsonError}
              onLoadJSON={loadJSONString}
              onDeleteLoaded={deleteLoaded}
              onPickFile={() => pickFile('auto')}
              onExample={downloadExample}
              exampleBusy={exampleBusy}
            />}
            {panel === 'style' && <>
              <ChoroplethPanel fields={panelFields} />
              {/* With a timeline on screen its dock carries these two switches. */}
              {!showTimeline && <div className="panel-section">
                <h3>Numbers</h3>
                <NumbersPanel hasField={!!colorModel.active} />
              </div>}
            </>}
            {panel === 'export' && <SharePanel
              credits={sourceCredits(s.sources, yearAt(s.timeline, s.frameIndex))}
              urlExportEnabled={featureFlags.export_to_url && !isOffline}
              onCopyLink={copyShareLink}
              sharing={sharing}
              onExport={exportImage}
              onCancelExport={cancelExport}
              onExportHTML={exportInteractiveHTML}
              onExportJSON={downloadOpenWorld}
              onExportCSV={exportCSV}
              onExportGeoJSON={activeAlteraWorld ? exportAlteraGeoJSON : null}
              exporting={exporting}
              progress={exportProgress}
              options={exportOptions}
              setOptions={setExportOptions}
              timeline={s.timeline}
              view={s.view}
              readOnly={s.viewOnly}
              artifactLocked={isLockedArtifact}
              shareOptions={shareOptions}
              setShareOptions={setShareOptions}
              meta={s.shareMeta}
              named={!!s.world}
              setMeta={(meta) => set({ shareMeta: meta })}
              hasFocus={!!s.focus}
              pixelExport={exportingPixels}
            >
              {s.view === 'map' && <PixelMapPanel busy={!!exporting} progress={exportingPixels ? exporting : ''}
                onExport={exportPixelMap} onCancelExport={cancelExport} />}
            </SharePanel>}
          </WorkPanel>
        )}

        {!alteraMode && !utilityOpen && (selected && s.destination === 'explore' ? <ExplorerCountryDetail region={selected} onClose={closeSelection} onFocus={() => applyFocus(selected)} isFocus={focusKey === selected.key} /> : selected && <RegionPanel
          region={selected}
          onClose={() => set({ selection: null })}
          readOnly={s.viewOnly}
          isFocus={focusKey === selected.key}
          onFocus={() => applyFocus(selected)}
        />)}
        {!alteraMode && showTimeline && <div className="timeline-dock"><TimelinePanel
          onPickCSV={() => pickFile('timeline-replace')}
          onAddCSV={() => pickFile('timeline')}
          onDownloadTemplate={() => downloadExample(s.detail, 'timeline')}
          onClose={hasTimeline(s.timeline) ? undefined : () => setPanel(null)}
          readOnly={s.viewOnly}
          curated={s.destination === 'explore'}
        /></div>}
        {!alteraMode && colorModel.active && <Legend legend={colorModel.legend} />}
      </main>

      {panel === 'admin' && !s.viewOnly && <Suspense fallback={<div role="status">Loading Admin…</div>}><AdminPortal /></Suspense>}
      {!isLockedArtifact && <WorkNav items={navItems} active={activeNav} onPick={pickNav} className="work-nav-bottom" />}

      <div className="sr-only" role="status" aria-live="polite">{typeof hover === 'string' ? regionsByKey.get(hover)?.name : ''}</div>
      <Tooltip hover={hover} regionsByKey={regionsByKey} data={tooltipData} />
      <Toast msg={toast} />
      <SaveNotice onLoadNewer={onLoadNewer} onKeepCopy={() => onKeepCopy()} />
      {draftChoice && <WorkPanel title="You have unfinished border edits" onClose={() => setDraftChoice(null)} className="share-warning">
        <p>{draftChoice.mode === 'replace' ? 'You started replacing this map’s picture.' : 'You changed borders and left before applying them.'} Continue where you stopped, or discard that work and open the borders as they are now.</p>
        <div className="inline-actions">
          <button className="btn primary" onClick={() => { setBorderDraft(draftChoice); setAlteraMode(draftChoice.mode === 'replace' ? 'replace' : 'edit'); setDraftChoice(null); }}>Continue</button>
          <button className="btn" onClick={async () => { setDraftChoice(null); await dropDraft(); setBorderDraft(null); setAlteraMode('edit'); }}>Discard</button>
        </div>
      </WorkPanel>}
      {replacing && <WorkPanel title="Replace the map picture?" onClose={() => setReplacing(false)} className="share-warning">
        <p>The new picture’s polities take the place of these. This {APP.noun}’s region values, timeline and styling belong to the old polities and will be removed. Points placed by latitude and longitude stay.</p>
        <div className="inline-actions">
          <button className="btn primary" onClick={() => { setReplacing(false); onPicture(null); }}>Import as a new {APP.noun}</button>
          <button className="btn" onClick={async () => { setReplacing(false); await dropDraft(); setBorderDraft(null); setAlteraMode('replace'); }}>Replace this one</button>
          <button className="btn" onClick={() => setReplacing(false)}>Cancel</button>
        </div>
      </WorkPanel>}
      {csvPreview && <CSVPreview rows={csvPreview.rows} regions={csvPreview.regions || regions} onClose={() => setCSVPreview(null)} onConfirm={(text) => {
        const { name, mode } = csvPreview;
        setCSVPreview(null);
        onImportFile({ name, text: async () => text }, mode, true);
      }} />}
      {featureFlags.export_to_url && pendingShare && <WorkPanel title="Your share link is ready" onClose={() => setPendingShare(null)} className="share-warning">
        <CopyableBlock text={pendingShare} className="copyable-share-link">
          <label className="control-label">Share link<input readOnly value={pendingShare} onFocus={event => event.target.select()} /></label>
        </CopyableBlock>
        <button className="btn primary" onClick={async () => {
          if (await copyText(pendingShare)) { setPendingShare(null); say('Share link copied.'); }
          else say('Could not copy automatically. Select the link and copy it.');
        }}>Copy link</button>
      </WorkPanel>}

      <input ref={importRef} type="file" accept=".json,.csv" hidden
        onChange={(e) => { if (e.target.files[0]) onImportFile(e.target.files[0], importMode.current); e.target.value = ''; }} />
    </div>
  );
}
