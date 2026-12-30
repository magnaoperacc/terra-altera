import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canReadClipboard, mapImageFromPaste, readMapImageFromClipboard } from './clipboard.js';
import { buildEarthLandMask, extractCoastlineSegments } from './landMask.js';
import { detectMapProjection } from './detectProjection.js';
import { extractPolitiesFromMap } from './polityExtract.js';
import { DEFAULT_ALIGNMENT } from './projections.js';
import { loadProvinces } from './provinces.js';
import { EXAMPLE_MAPS, loadImageFromFile, loadImageFromUrl } from './storage.js';
import { vectorizePolityDocument } from './vectorize.js';
import { packDraft, unpackDraft } from './draft.js';
import { consumeRouteParam, getRouteSearch } from '../router.js';
import { AlignmentStage } from './AlignmentStage.jsx';
import { PolityEditorStage } from './PolityEditorStage.jsx';
import './altera.css';

// ---------------------------------------------------------------------------
// Terra Altera 3-Step Import & Edit Workflow:
//   1. Upload a global alternate-history map (or try a CC0/PD example map)
//   2. Auto-detect its projection & meridian, then fine-tune or rubber-sheet
//      distort under any projection or 3D globe preview
//   3. Auto-detect polities, inspect & fix any mistakes, and import directly
//      into Terra Altera's full 2D/3D studio!
// ---------------------------------------------------------------------------

export const DEFAULT_EXTRACT_OPTIONS = {
  colorTolerance: 18,
  hueToleranceDeg: 21,
  darkBorderLum: 62,
  borderMaxWidth: 3,
  borderBarrierRatio: 0.45,
  minAreaPct: 0.02,
  maxPolities: 240,
  cleanTextAndBorders: true,
  excludeOceanColor: true,
  keepWhiteSeparate: true,
  separateBorderedPolities: true,
  fillCutoffPoles: true,
  snapNaturalBorders: true,
  borderSmoothing: 'gentle',
  splitDisconnected: false
};

export function AlteraWorkflow({
  baseCountries,
  initialStep = 'upload',
  existingWorld = null,
  // Work left unfinished earlier, from `packDraft`; `onDraft(draft, name)` receives it as it grows.
  initialDraft = null,
  onDraft = null,
  // Other ways to begin, shown on the first step.
  starts = null,
  initialFile = null,
  onConsumeInitialFile = null,
  onOtherFile = null,
  onReplace = null,
  // An existing world keeps the name in the bar above; only an import is named here.
  named = true,
  onComplete,
  onCancel
}) {
  const isEditingExisting = initialStep === 'edit' && !!existingWorld?.doc;
  const [step, setStep] = useState(() => (isEditingExisting ? 'edit' : 'upload'));
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [image, setImage] = useState(null);
  const [detection, setDetection] = useState(null);
  const [alignment, setAlignment] = useState(() => (isEditingExisting ? (existingWorld.alignment || DEFAULT_ALIGNMENT) : DEFAULT_ALIGNMENT));
  const [extractOptions, setExtractOptions] = useState(() => (isEditingExisting ? (existingWorld.extractionOptions || DEFAULT_EXTRACT_OPTIONS) : DEFAULT_EXTRACT_OPTIONS));
  const [doc, setDoc] = useState(() => (isEditingExisting ? existingWorld.doc : null));
  const [worldName, setWorldName] = useState(() => (isEditingExisting ? (existingWorld.name || 'Alternate Earth') : 'Alternate Earth'));
  const [dragActive, setDragActive] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const fileInputRef = useRef(null);
  const rootRef = useRef(null);
  const consumedExampleRef = useRef(false);
  const consumedFileRef = useRef(null);
  const [resuming, setResuming] = useState(!!initialDraft);

  // Build reference Earth land masks & coastline vectors lazily so Step 1 Upload
  // paints instantaneously (<20 ms) without rasterizing the 2880×1440 grid up front!
  const detectMask = useMemo(
    () => (baseCountries?.length ? buildEarthLandMask(baseCountries, 360, 180) : null),
    [baseCountries]
  );
  const needsHiResMask = step !== 'upload';
  const extractMask = useMemo(
    () => (needsHiResMask && baseCountries?.length ? buildEarthLandMask(baseCountries, 2880, 1440) : null),
    [needsHiResMask, baseCountries]
  );
  // Match editor mask to doc dimensions so legacy saved worlds (e.g. 1440×720) remain editable.
  const editorMask = useMemo(() => {
    if (!needsHiResMask || !baseCountries?.length) return null;
    if (!doc || (extractMask && doc.width === extractMask.width && doc.height === extractMask.height)) {
      return extractMask;
    }
    return buildEarthLandMask(baseCountries, doc.width, doc.height);
  }, [needsHiResMask, baseCountries, doc, extractMask]);
  const coastlines = useMemo(
    () => (step === 'align' && baseCountries?.length ? extractCoastlineSegments(baseCountries, 0.35) : []),
    [step, baseCountries]
  );

  // Sync if user opens Edit directly on an existing imported world.
  useEffect(() => {
    if (!initialDraft && initialStep === 'edit' && existingWorld?.doc && !doc) {
      setDoc(existingWorld.doc);
      setWorldName(existingWorld.name || 'Alternate Earth');
      if (existingWorld.alignment) setAlignment(existingWorld.alignment);
      if (existingWorld.extractionOptions) setExtractOptions(existingWorld.extractionOptions);
      setStep('edit');
    }
  }, [initialDraft, initialStep, existingWorld, doc]);

  const processLoadedImage = useCallback((loaded) => {
    if (!detectMask) {
      setBusy('');
      setError('Earth reference geography is still loading — try again in a second.');
      return;
    }
    // Always wipe any previous map's extracted polities & detection before analyzing a new map!
    setError('');
    setDoc(null);
    setDetection(null);
    setAlignment(DEFAULT_ALIGNMENT);
    setImage(loaded);
    setWorldName(loaded.name || 'Alternate Earth');
    setBusy('Detecting map projection, central meridian, and framing…');

    // Yield one frame so the status banner paints before the synchronous search runs.
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          const det = detectMapProjection(loaded, detectMask);
          setDetection(det);
          const best = det.best;
          setAlignment({
            projection: best.projection,
            centralMeridian: best.centralMeridian,
            minLat: best.minLat,
            maxLat: best.maxLat,
            crop: { ...best.crop },
            rotationDeg: 0,
            pins: [],
            regionWarps: [],
            warpStiffness: 0.0005
          });
          setStep('align');
        } catch (err) {
          setError(`Could not analyze map: ${err.message}`);
        } finally {
          setBusy('');
        }
      }, 20);
    });
  }, [detectMask]);

  // --- the draft ---------------------------------------------------------------
  // Kept from the moment the picture loads, or from the first change to an
  // existing world, until it is used. Leaving at any point loses nothing.
  useEffect(() => {
    if (!initialDraft) return undefined;
    let live = true;
    unpackDraft(initialDraft).then((kept) => {
      if (!live) return;
      setImage(kept.image); setDetection(kept.detection); setAlignment(kept.alignment || DEFAULT_ALIGNMENT);
      setExtractOptions(kept.extractOptions || DEFAULT_EXTRACT_OPTIONS); setDoc(kept.doc);
      setWorldName(kept.worldName || 'Alternate Earth'); setStep(kept.step);
    }).catch((err) => { if (live) setError(`Could not reopen this draft: ${err.message}`); })
      .finally(() => { if (live) setResuming(false); });
    return () => { live = false; };
  }, [initialDraft]);
  // Closed before the projection had been detected: pick up from the picture.
  const redetected = useRef(false);
  useEffect(() => {
    if (resuming || redetected.current || !initialDraft || !image || detection || doc || !detectMask) return;
    redetected.current = true;
    processLoadedImage(image);
  }, [resuming, initialDraft, image, detection, doc, detectMask, processLoadedImage]);

  const work = useRef(null);
  const finished = useRef(false);
  const pending = useRef(0);
  const reportDraft = useRef(null);
  reportDraft.current = () => {
    clearTimeout(pending.current); pending.current = 0;
    if (finished.current || !work.current) return;
    onDraft?.(packDraft(work.current), work.current.worldName.trim());
  };
  const untouched = isEditingExisting && doc === existingWorld?.doc && alignment === (existingWorld?.alignment || DEFAULT_ALIGNMENT);
  const firstWork = useRef(true);
  useEffect(() => {
    if (resuming || (!image && !isEditingExisting && !doc) || (untouched && !initialDraft)) { work.current = null; return; }
    work.current = { mode: initialStep, step, image, detection, alignment, extractOptions, doc, worldName };
    // Reopening a draft is not a change to it.
    if (firstWork.current && initialDraft) { firstWork.current = false; return; }
    clearTimeout(pending.current);
    pending.current = setTimeout(() => reportDraft.current(), 700);
  }, [resuming, untouched, isEditingExisting, initialDraft, initialStep, step, image, detection, alignment, extractOptions, doc, worldName]);
  useEffect(() => {
    const now = () => { if (pending.current) reportDraft.current(); };
    const hidden = () => { if (document.visibilityState === 'hidden') now(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', now);
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', now); now(); };
  }, []);

  const handleFile = useCallback(async (file) => {
    if (!file) return;
    if (onOtherFile && /\.(json|csv)$/i.test(file.name)) { onOtherFile(file); return; }
    if (!/^image\//i.test(file.type) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
      setError('Please upload an image file (PNG, JPEG, WebP, or GIF).');
      return;
    }
    setError('');
    setBusy(`Reading ${file.name}…`);
    try {
      const loaded = await loadImageFromFile(file);
      processLoadedImage(loaded);
    } catch (err) {
      setBusy('');
      setError(err.message);
    }
  }, [processLoadedImage, onOtherFile]);

  // Process a map image dropped directly onto the Studio stage once Earth mask is ready.
  useEffect(() => {
    if (!initialFile || !detectMask || consumedFileRef.current === initialFile) return;
    consumedFileRef.current = initialFile;
    onConsumeInitialFile?.();
    handleFile(initialFile);
  }, [initialFile, detectMask, handleFile, onConsumeInitialFile]);

  // Ctrl/Cmd+V anywhere on the upload step. Later steps hold unsaved work, so a
  // paste there points back to step 1 rather than replacing the map.
  useEffect(() => {
    const onPaste = (event) => {
      // The importer stays mounted, but hidden, behind the admin panel.
      if (event.defaultPrevented || rootRef.current?.closest('[hidden]')) return;
      const file = mapImageFromPaste(event);
      if (!file) return;
      event.preventDefault();
      if (busy) return;
      if (step === 'upload') handleFile(file);
      else setError('To replace this map, go back to step 1 (Upload map) and paste again.');
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [step, busy, handleFile]);

  const handlePasteButton = async () => {
    setError('');
    try {
      await handleFile(await readMapImageFromClipboard());
    } catch (err) {
      setError(err.message);
    }
  };

  const handleExample = useCallback(async (ex) => {
    setError('');
    setBusy(`Loading example: ${ex.title}…`);
    try {
      const loaded = await loadImageFromUrl(ex.url, ex.title);
      processLoadedImage(loaded);
    } catch (err) {
      setBusy('');
      setError(err.message);
    }
  }, [processLoadedImage]);

  // Auto-launch an example map when arriving from the landing page via /app?example=<id>.
  useEffect(() => {
    if (consumedExampleRef.current || !detectMask) return;
    const params = new URLSearchParams(getRouteSearch());
    const exId = params.get('example');
    if (!exId) return;
    const found = EXAMPLE_MAPS.find((m) => m.id === exId);
    consumedExampleRef.current = true;
    consumeRouteParam('example');
    if (found) handleExample(found);
  }, [detectMask, handleExample]);

  const runPolityDetection = useCallback((opts = extractOptions) => {
    if (!image || !extractMask) return;
    setBusy('Extracting polities and cleaning borders & labels…');
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          const extracted = extractPolitiesFromMap(image, alignment, extractMask, {
            ...opts,
            oceanColor: detection?.best?.oceanColor || null
          });
          setDoc(extracted);
          setStep('edit');
        } catch (err) {
          setError(`Polity detection failed: ${err.message}`);
        } finally {
          setBusy('');
        }
      }, 20);
    });
  }, [image, alignment, extractMask, extractOptions, detection]);

  const handleImportIntoStudio = () => {
    if (!doc || finished.current) return;
    setBusy('Anchoring coastlines to Natural Earth 10m and building 2D & 3D geometry…');
    requestAnimationFrame(() => {
      setTimeout(async () => {
        try {
          // Without the outlines, moved provinces fall back to grid borders.
          const provinceRegions = doc.exactProvinces?.length
            ? await loadProvinces().then((p) => p.regions, () => null)
            : null;
          const regions = vectorizePolityDocument(doc, {
            baseCountries,
            provinceRegions,
            earthMask: editorMask,
            borderSmoothing: extractOptions.borderSmoothing ?? 'gentle'
          });
          reportDraft.current(); // Kept in case finishing fails.
          finished.current = true;
          await onComplete({
            name: worldName.trim() || 'Alternate Earth',
            alignment,
            extractionOptions: extractOptions,
            doc,
            regions
          });
        } catch (err) {
          finished.current = false;
          setError(`Could not build world geometry: ${err.message}`);
        } finally {
          setBusy('');
        }
      }, 20);
    });
  };

  return (
    <section ref={rootRef} className="altera-workflow" aria-label="Terra Altera Map Importer">
      <div className="altera-workflow-header">
        {/* Changing borders is one screen. Another picture is asked for by name, with a warning. */}
        {isEditingExisting ? <strong className="altera-editing">Edit borders</strong> : <div className="altera-stepper" role="navigation" aria-label="Import steps">
          <button
            className={`altera-step ${step === 'upload' ? 'active' : image ? 'done' : ''}`}
            onClick={() => setStep('upload')}
          >
            <span className="altera-step-num">1</span>
            <span>Upload map</span>
          </button>
          <span className="altera-step-sep" aria-hidden="true">→</span>
          <button
            className={`altera-step ${step === 'align' ? 'active' : doc ? 'done' : ''}`}
            disabled={!image}
            onClick={() => image && setStep('align')}
          >
            <span className="altera-step-num">2</span>
            <span>Projection &amp; distort</span>
          </button>
          <span className="altera-step-sep" aria-hidden="true">→</span>
          <button
            className={`altera-step ${step === 'edit' ? 'active' : ''}`}
            disabled={!doc}
            onClick={() => doc && setStep('edit')}
          >
            <span className="altera-step-num">3</span>
            <span>Detect &amp; edit polities</span>
          </button>
        </div>}

        <div className="altera-header-actions">
          <button
            className={`btn ${showShortcuts ? 'active' : ''}`}
            onClick={() => setShowShortcuts((v) => !v)}
            aria-expanded={showShortcuts}
            title="View keyboard shortcuts"
          >
            Shortcuts ?
          </button>
          {onCancel && (
            <button className="btn" onClick={onCancel}>
              Close
            </button>
          )}
        </div>
      </div>

      {showShortcuts && (
        <div className="altera-shortcuts-bar" role="region" aria-label="Keyboard shortcuts">
          <span><kbd>Ctrl+V</kbd> Paste map (step 1)</span>
          <span><kbd>Ctrl+Z</kbd> Undo</span>
          <span><kbd>Ctrl+Y</kbd> / <kbd>Ctrl+Shift+Z</kbd> Redo</span>
          <span><kbd>+</kbd> / <kbd>−</kbd> / <kbd>0</kbd> Zoom &amp; reset</span>
          <span><kbd>Space</kbd>+drag Pan</span>
          <span><kbd>Esc</kbd> Exit box / Cancel / Select</span>
          <span><kbd>1</kbd>–<kbd>4</kbd> Align modes</span>
          <span><kbd>V</kbd> <kbd>P</kbd> <kbd>B</kbd> <kbd>R</kbd> <kbd>L</kbd> <kbd>G</kbd> <kbd>I</kbd> Edit tools</span>
          <span><kbd>[</kbd> / <kbd>]</kbd> Brush size</span>
        </div>
      )}

      {busy && (
        <div className="altera-busy-bar" role="status" aria-live="polite">
          <span className="altera-spinner" aria-hidden="true" />
          <span>{busy}</span>
        </div>
      )}

      {error && (
        <div className="altera-error-bar" role="alert">
          <span>{error}</span>
          <button className="icon-btn" onClick={() => setError('')} aria-label="Dismiss error">✕</button>
        </div>
      )}

      <div className="altera-workflow-body">
        {resuming && <div className="altera-busy-bar" role="status"><span className="altera-spinner" aria-hidden="true" /><span>Reopening your draft…</span></div>}
        {!resuming && step === 'upload' && (
          <div className="altera-upload-view">
            <div className="altera-upload-hero">
              <span className="cu-label">{initialStep === 'replace' ? 'Replace map picture' : 'New world'}</span>
              <h1>{initialStep === 'replace' ? 'Choose the new picture' : 'Start from a picture of a map'}</h1>
              <p className="dim">
                Upload any <strong>global map using our existing Earth&apos;s geography</strong>. Terra Altera automatically
                detects its projection, central meridian, and framing — lets you distort borders to fit Earth — and
                extracts editable polities onto both a 3D globe and 2D projections.
              </p>
            </div>

            <div
              className={`altera-dropzone ${dragActive ? 'dragging' : ''}`}
              onDragEnter={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click(); } }}
            >
              <div className="altera-dropzone-icon" aria-hidden="true">🗺</div>
              <strong>Drop or paste your world map image here, or click to browse</strong>
              <span className="dim small">
                Supports PNG, JPEG, WebP, GIF · Rectangular, Robinson-style ovals, re-centred meridians, and infographic insets
              </span>
              <span className="altera-rule-pill">
                Requirement: Global map with our existing Earth&apos;s coastlines
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                  e.target.value = '';
                }}
              />
            </div>

            {starts}

            {canReadClipboard() && (
              <button className="btn altera-paste-btn" disabled={!!busy || !detectMask} onClick={handlePasteButton}>
                Paste map from clipboard
              </button>
            )}

            <div className="altera-examples-block">
              <div className="altera-examples-head">
                <h2>Or try an example alternate history map</h2>
                <span className="dim small">CC0 &amp; Public Domain maps from Wikimedia Commons</span>
              </div>
              <div className="altera-example-grid">
                {EXAMPLE_MAPS.map((ex) => (
                  <button
                    key={ex.id}
                    className="altera-example-card"
                    disabled={!!busy || !detectMask}
                    onClick={() => handleExample(ex)}
                  >
                    <img src={ex.url} alt={ex.title} loading="lazy" />
                    <div className="altera-example-meta">
                      <strong>{ex.title}</strong>
                      <span className="dim small">{ex.subtitle}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {step === 'align' && image && (
          <AlignmentStage
            image={image}
            alignment={alignment}
            onChangeAlignment={setAlignment}
            detection={detection}
            coastlines={coastlines}
            earthMask={extractMask || detectMask}
            onBack={() => setStep('upload')}
            onProceed={() => runPolityDetection(extractOptions)}
          />
        )}

        {step === 'edit' && doc && editorMask && (
          <PolityEditorStage
            image={image}
            alignment={alignment}
            earthMask={editorMask}
            doc={doc}
            onChangeDoc={setDoc}
            extractOptions={extractOptions}
            onChangeExtractOptions={setExtractOptions}
            onReExtract={image ? () => runPolityDetection(extractOptions) : null}
            worldName={worldName}
            onChangeWorldName={named ? setWorldName : null}
            onReplace={onReplace}
            onBack={image ? () => setStep('align') : null}
            onImportWorld={handleImportIntoStudio}
          />
        )}
      </div>
    </section>
  );
}
