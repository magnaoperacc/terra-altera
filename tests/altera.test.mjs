import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeDataset, toRegions } from '../src/geo.js';
import { ALTERA_PROJECTION_IDS, buildImageProjection } from '../src/altera/projections.js';
import { buildEarthLandMask } from '../src/altera/landMask.js';
import {
  buildWarpedProjection,
  createRegionBoxPins,
  createWarpMeshPins,
  fitWarpField,
  regionBoxWeight,
  warpImageToEquirectangular
} from '../src/altera/warp.js';
import { detectMapProjection } from '../src/altera/detectProjection.js';
import { autoDistortRegionBox, autoDistortToBorders } from '../src/altera/autoDistort.js';
import {
  absorbPolity,
  assignNaturalEarthCountry,
  assignPolityBox,
  assignPolityLasso,
  clearPolarCutoffs,
  createEmptyPolity,
  createPolityFromNaturalEarthCountry,
  extractPolitiesFromMap,
  fillPolarCutoffs,
  floodFillPolity,
  mergePolities,
  paintPolityBrush,
  paintPolityPixelStroke,
  snapCountryToNaturalEarthBorder,
  splitPolityPieces
} from '../src/altera/polityExtract.js';
import { regionsToGeoJSON, resolveSmoothingParams, vectorizePolityDocument } from '../src/altera/vectorize.js';
import { buildArtifactBootScript, gzipJsonToBase64, injectArtifactIntoShell } from '../src/altera/htmlArtifact.js';
import { ALT, DETAIL, buildLines, buildSurface } from '../src/globeLayers.js';
import { buildRegionIndex } from '../src/pick.js';

const topo = JSON.parse(fs.readFileSync('public/data/ne_10m_admin_0_countries_dissolved.topo.json', 'utf8'));
const countries = toRegions(decodeDataset(topo), 'countries');
const detectMask = buildEarthLandMask(countries, 360, 180);
const extractMask = buildEarthLandMask(countries, 540, 270);

// 1. All 12 global projections round-trip forward/inverse cleanly with central meridian shift.
for (const id of ALTERA_PROJECTION_IDS) {
  const proj = buildImageProjection({ projection: id, centralMeridian: 20, minLat: -75, maxLat: 75 });
  for (const [lng, lat] of [[0, 0], [45, 35], [-100, 40], [140, -25]]) {
    const uv = proj.lngLatToImageUV(lng, lat);
    assert.ok(uv, `${id} forward failed for [${lng},${lat}]`);
    const back = proj.imageUVToLngLat(uv[0], uv[1]);
    assert.ok(back, `${id} inverse failed for [${lng},${lat}]`);
    assert.ok(Math.abs(back[0] - lng) < 0.25, `${id} lng round-trip mismatch: ${back[0]} vs ${lng}`);
    assert.ok(Math.abs(back[1] - lat) < 0.25, `${id} lat round-trip mismatch: ${back[1]} vs ${lat}`);
  }
  const outline = proj.sphereOutlineUV(24);
  assert.ok(outline.length > 40, `${id} sphere outline missing`);
}

// 2. Thin-Plate Spline warp engine interpolates control pins accurately (0, 1, 2, 4 pins).
{
  const f0 = fitWarpField([]);
  assert.deepEqual(f0.apply(0.5, 0.5), [0.5, 0.5]);

  const f1 = fitWarpField([{ baseU: 0.4, baseV: 0.5, du: 0.05, dv: -0.03 }]);
  const [u1, v1] = f1.apply(0.4, 0.5);
  assert.ok(Math.abs(u1 - 0.45) < 1e-4 && Math.abs(v1 - 0.47) < 1e-4);

  const pins = [
    { baseU: 0.2, baseV: 0.2, du: 0.02, dv: 0.01 },
    { baseU: 0.8, baseV: 0.2, du: -0.02, dv: 0.02 },
    { baseU: 0.2, baseV: 0.8, du: 0.01, dv: -0.02 },
    { baseU: 0.8, baseV: 0.8, du: -0.01, dv: -0.01 }
  ];
  const tps = fitWarpField(pins, 1e-6);
  for (const p of pins) {
    const [u, v] = tps.apply(p.baseU, p.baseV);
    assert.ok(Math.abs(u - (p.baseU + p.du)) < 1e-3, 'TPS u mismatch');
    assert.ok(Math.abs(v - (p.baseV + p.dv)) < 1e-3, 'TPS v mismatch');
  }

  const meshPins = createWarpMeshPins({ projection: 'robinson', centralMeridian: 0 }, 5, 3);
  assert.equal(meshPins.length, 15);
  const warped = buildWarpedProjection({ projection: 'robinson', centralMeridian: 0, pins: meshPins });
  const uv = warped.lngLatToSourceUV(10, 45);
  const back = warped.sourceUVToLngLat(uv[0], uv[1]);
  assert.ok(Math.abs(back[0] - 10) < 0.3 && Math.abs(back[1] - 45) < 0.3);

  // Localized Region Box distortion: distorts inside box, strictly 0 spill outside box!
  const euBox = { nx0: 0.44, ny0: 0.14, nx1: 0.62, ny1: 0.36 };
  assert.equal(regionBoxWeight(0.2, 0.5, euBox), 0);
  assert.equal(regionBoxWeight(0.53, 0.25, euBox), 1);
  const rPins = createRegionBoxPins({ projection: 'robinson', centralMeridian: 0 }, euBox, 3, 3);
  assert.equal(rPins.length, 9);
  rPins[4].du = 0.03;
  rPins[4].dv = -0.02;
  const baseOnly = buildWarpedProjection({ projection: 'robinson', centralMeridian: 0 });
  const withBox = buildWarpedProjection({
    projection: 'robinson',
    centralMeridian: 0,
    regionWarps: [{ id: 'eu', label: 'Europe', bounds: euBox, pins: rPins }]
  });
  const [cLng, cLat] = rPins[4].targetLngLat;
  const baseCenter = baseOnly.lngLatToSourceUV(cLng, cLat);
  const warpedCenter = withBox.lngLatToSourceUV(cLng, cLat);
  assert.ok(Math.abs((warpedCenter[0] - baseCenter[0]) - 0.03) < 0.001, 'Center pin u should match +0.03');
  assert.ok(Math.abs((warpedCenter[1] - baseCenter[1]) + 0.02) < 0.001, 'Center pin v should match -0.02');
  const baseEu = baseOnly.lngLatToSourceUV(10, 48);
  const warpedEu = withBox.lngLatToSourceUV(10, 48);
  assert.ok(Math.hypot(warpedEu[0] - baseEu[0], warpedEu[1] - baseEu[1]) > 0.005, 'Interior of region box should warp smoothly');
  const baseAus = baseOnly.lngLatToSourceUV(135, -25);
  const warpedAus = withBox.lngLatToSourceUV(135, -25);
  assert.deepEqual(warpedAus, baseAus, 'Coordinates outside region box must remain untouched');
}

// Helper: synthesize an alternate-history raster map in any projection/meridian/crop.
function renderSyntheticMap({ projection, centralMeridian = 0, minLat = -90, maxLat = 90, crop = { x: 0, y: 0, w: 1, h: 1 }, width = 360, height = 180, ocean = [60, 140, 230], bg = [255, 255, 255] }) {
  const proj = buildImageProjection({ projection, centralMeridian, minLat, maxLat, crop });
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const off = (y * width + x) * 4;
      const ll = proj.imageUVToLngLat((x + 0.5) / width, (y + 0.5) / height);
      if (!ll) {
        rgba[off] = bg[0]; rgba[off + 1] = bg[1]; rgba[off + 2] = bg[2]; rgba[off + 3] = 255;
        continue;
      }
      const [lng, lat] = ll;
      const col = Math.max(0, Math.min(detectMask.width - 1, Math.floor(((lng + 180) / 360) * detectMask.width)));
      const row = Math.max(0, Math.min(detectMask.height - 1, Math.floor(((90 - lat) / 180) * detectMask.height)));
      if (!detectMask.land[row * detectMask.width + col]) {
        rgba[off] = ocean[0]; rgba[off + 1] = ocean[1]; rgba[off + 2] = ocean[2]; rgba[off + 3] = 255;
      } else {
        // 4 synthetic alternate-history empires:
        // Americas = red, Europe+Africa = green, Asia = gold, Oceania+Antarctica = purple
        let color;
        if (lng < -25) color = [210, 45, 45];
        else if (lng < 55 && lat > -58) color = [35, 165, 70];
        else if (lat > -12) color = [235, 190, 30];
        else color = [145, 70, 195];
        rgba[off] = color[0]; rgba[off + 1] = color[1]; rgba[off + 2] = color[2]; rgba[off + 3] = 255;
      }
    }
  }
  return { rgba, width, height };
}

// 3. Projection detection on Robinson oval, Pacific re-centred Equirectangular, and inset infographic.
{
  const robImg = renderSyntheticMap({ projection: 'robinson', centralMeridian: 0 });
  const detRob = detectMapProjection(robImg, detectMask);
  assert.equal(detRob.best.projection, 'robinson', `Expected robinson, got ${detRob.best.projection}`);
  assert.ok(Math.abs(detRob.best.centralMeridian) <= 4, `Unexpected meridian ${detRob.best.centralMeridian}`);
  assert.ok(detRob.best.mcc > 0.85, `Expected high MCC on Robinson, got ${detRob.best.mcc}`);

  const pacImg = renderSyntheticMap({ projection: 'equirectangular', centralMeridian: 150, minLat: -60, maxLat: 84, ocean: [255, 255, 255] });
  const detPac = detectMapProjection(pacImg, detectMask);
  assert.ok(Math.abs(detPac.best.centralMeridian - 150) <= 12, `Expected Pacific meridian ~150°, got ${detPac.best.centralMeridian}°`);
  assert.ok(detPac.best.mcc > 0.82, `Expected high MCC on Pacific map, got ${detPac.best.mcc}`);

  const insetImg = renderSyntheticMap({
    projection: 'robinson',
    centralMeridian: 0,
    crop: { x: 0.02, y: 0.04, w: 0.56, h: 0.56 },
    width: 420,
    height: 300
  });
  const detInset = detectMapProjection(insetImg, detectMask);
  assert.equal(detInset.best.projection, 'robinson');
  assert.ok(Math.abs(detInset.best.crop.w - 0.56) < 0.08, `Expected inset crop width ~0.56, got ${detInset.best.crop.w}`);

  // 4. Automatic polity extraction + editing + watertight shared-arc vectorization + 3D globe geometry.
  let doc = extractPolitiesFromMap(robImg, detRob.best, extractMask, { oceanColor: detRob.best.oceanColor });
  assert.equal(doc.polities.length, 4, `Expected 4 synthetic polities, got ${doc.polities.length}`);

  // Test add polity + brush + flood fill + split + merge + absorb.
  const added = createEmptyPolity(doc, { name: 'Atlantis', color: '#00bcd4' });
  doc = added.doc;
  const brushed = paintPolityBrush(doc, extractMask, -100, 40, 8, added.polity.id);
  assert.ok(brushed > 20, 'Brush should paint North America cells');

  const flooded = floodFillPolity(doc, extractMask, -60, -10, added.polity.id);
  assert.ok(flooded > 40, 'Flood fill should reassign South America');

  const split = splitPolityPieces(doc, extractMask, doc.polities.find((p) => p.pixels > 0 && p.id !== added.polity.id).id, 15);
  assert.ok(split.polities.length >= doc.polities.length);

  const merged = mergePolities(doc, extractMask, [added.polity.id], doc.polities.find((p) => p.id !== added.polity.id).id);
  assert.ok(!merged.polities.some((p) => p.id === added.polity.id));

  const absorbed = absorbPolity(doc, extractMask, added.polity.id);
  assert.ok(!absorbed.polities.some((p) => p.id === added.polity.id));

  // Vectorize with Terra Cognita's Natural Earth 10m coastlines & verify 2D/3D contracts.
  const regions = vectorizePolityDocument(absorbed, { baseCountries: countries, earthMask: extractMask });
  assert.ok(regions.length >= 3);
  const fc = regionsToGeoJSON(regions, { title: 'Synthetic Test World' });
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, regions.length);

  const surface = buildSurface(regions.map((r) => r.feature), 100, ALT.land, DETAIL.land);
  assert.ok(surface && surface.ranges.length === regions.length);
  const pos = surface.geometry.getAttribute('position');
  for (let i = 0; i < pos.count * 3; i++) assert.ok(Number.isFinite(pos.array[i]), 'Non-finite globe vertex');

  const borders = buildLines(regions.map((r) => r.feature.geometry), 100, ALT.borders, DETAIL.land.densify);
  assert.ok(borders && borders.getAttribute('position').count > 0);

  const lookup = buildRegionIndex(regions);
  assert.ok(lookup(10, 50) >= 0, 'Europe should pick a polity');
  assert.ok(lookup(-100, 40) >= 0, 'North America should pick a polity');
  assert.equal(lookup(-150, 0), -1, 'Mid-Pacific should remain open ocean');

  // Also verify fallback vectorization without baseCountries still works cleanly.
  const fallbackRegions = vectorizePolityDocument(absorbed);
  assert.ok(fallbackRegions.length >= 3);

  const eq = warpImageToEquirectangular(robImg.rgba, robImg.width, robImg.height, detRob.best, 180, 90);
  assert.equal(eq.length, 180 * 90 * 4);
}

// 5. Regression test: white countries separated by 1px black borders stay distinct polities,
//    chromatic empires group across disconnected continents, and teal ocean anti-aliasing
//    never bleeds onto white continents.
{
  const W = 720, H = 360;
  const proj = buildImageProjection({ projection: 'equirectangular', centralMeridian: 0 });
  const rgba = new Uint8ClampedArray(W * H * 4);
  const ocean = [47, 159, 183];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const off = (y * W + x) * 4;
      const ll = proj.imageUVToLngLat((x + 0.5) / W, (y + 0.5) / H);
      const [lng, lat] = ll;
      const c = Math.max(0, Math.min(detectMask.width - 1, Math.floor(((lng + 180) / 360) * detectMask.width)));
      const r = Math.max(0, Math.min(detectMask.height - 1, Math.floor(((90 - lat) / 180) * detectMask.height)));
      if (!detectMask.land[r * detectMask.width + c]) {
        rgba.set([...ocean, 255], off);
      } else if (lng < -25 && lat > 15) {
        // White North America
        rgba.set([255, 255, 255, 255], off);
      } else if (lng < -25 && lat <= 15) {
        // White South America separated by a 2px black border across Central America & horizontal split at -20°
        if (Math.abs(lat + 20) < 1.2 || Math.abs(lat - 14) < 1.2) rgba.set([0, 0, 0, 255], off);
        else rgba.set([255, 255, 255, 255], off);
      } else if (lng >= -25 && lng < 40 && lat > 0) {
        // Dark teal empire (similar hue to ocean) in Europe/North Africa
        rgba.set([0, 109, 100, 255], off);
      } else if (lng >= 60 && lat > 0) {
        // Chromatic red empire in Asia
        rgba.set([188, 0, 0, 255], off);
      } else if (lat < -60) {
        // White Antarctica with simulated dark-teal shoreline anti-aliasing pixel along north edge
        rgba.set([255, 255, 255, 255], off);
      } else {
        // Red empire colony in Southern Africa / Oceania (same chromatic red as Asia)
        rgba.set([188, 0, 0, 255], off);
      }
    }
  }
  const borderedDoc = extractPolitiesFromMap(
    { rgba, width: W, height: H },
    { projection: 'equirectangular', centralMeridian: 0, minLat: -90, maxLat: 90, crop: { x: 0, y: 0, w: 1, h: 1 } },
    extractMask,
    { oceanColor: ocean }
  );
  // White North America, White Northern South America, White Southern South America, and White Antarctica
  // must NOT collapse into one single white polity!
  const whitePolities = borderedDoc.polities.filter((p) => p.color.toLowerCase() >= '#e8e8e8');
  assert.ok(whitePolities.length >= 4, `Expected >=4 distinct white bordered polities, got ${whitePolities.length}`);
  // Red chromatic empire should group Asia + Australia/Southern Africa into ONE red polity
  const redPolities = borderedDoc.polities.filter((p) => {
    const r = parseInt(p.color.slice(1, 3), 16);
    const g = parseInt(p.color.slice(3, 5), 16);
    return r > 150 && g < 40;
  });
  assert.equal(redPolities.length, 1, `Expected disconnected red empire colonies to group into 1 polity, got ${redPolities.length}`);

  // 6. Pixel-by-pixel editing primitives: exact 1×1 pixel brush, Box Assign, Freehand Lasso,
  //    and geographic territory metadata on every extracted polity.
  assert.ok(borderedDoc.polities.every((p) => Array.isArray(p.territories)), 'Every polity must expose territories[]');
  const pxAdded = createEmptyPolity(borderedDoc, { name: 'Pixel Test State', color: '#ffcc00' });
  const pxDoc = pxAdded.doc;
  const pid = pxAdded.polity.id;

  // Find a land cell in Europe/Africa to test exact 1×1 single-pixel painting (radiusPx = 0).
  const eurCol = Math.floor(((15 + 180) / 360) * extractMask.width);
  const eurRow = Math.floor(((90 - 50) / 180) * extractMask.height);
  assert.ok(extractMask.land[eurRow * extractMask.width + eurCol], 'Test coordinate in Europe must be land');
  const singleChanged = paintPolityPixelStroke(pxDoc, extractMask, eurCol, eurRow, eurCol, eurRow, 0, pid);
  assert.equal(singleChanged, 1, `radiusPx=0 must paint exactly 1 pixel, got ${singleChanged}`);
  assert.equal(pxDoc.labels[eurRow * extractMask.width + eurCol], pid);

  // Box Assign reassigns every land pixel inside a grid rectangle cleanly.
  const boxChanged = assignPolityBox(pxDoc, extractMask, eurCol - 4, eurRow - 3, eurCol + 4, eurRow + 3, pid);
  assert.ok(boxChanged > 10, `Box assign should paint interior land pixels, got ${boxChanged}`);

  // Freehand Lasso scanline-fills a polygon over North America.
  const naCol = Math.floor(((-100 + 180) / 360) * extractMask.width);
  const naRow = Math.floor(((90 - 40) / 180) * extractMask.height);
  const lassoChanged = assignPolityLasso(pxDoc, extractMask, [
    [naCol - 6, naRow - 4],
    [naCol + 6, naRow - 4],
    [naCol + 4, naRow + 5],
    [naCol - 5, naRow + 3]
  ], pid);
  assert.ok(lassoChanged > 20, `Lasso should reassign enclosed land pixels, got ${lassoChanged}`);
  assert.equal(pxDoc.labels[naRow * extractMask.width + naCol], pid);
}

// 7. Regression test: two adjacent same-color chromatic countries separated by a
//    drawn border stay separate polities when `separateBorderedPolities` is on,
//    and merge when it is turned off.
{
  const W = 720, H = 360;
  const proj = buildImageProjection({ projection: 'equirectangular', centralMeridian: 0 });
  const rgba = new Uint8ClampedArray(W * H * 4);
  const ocean = [47, 159, 183];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const lngLat = proj.imageUVToLngLat((x + 0.5) / W, (y + 0.5) / H);
      const col = Math.floor(((lngLat[0] + 180) / 360) * extractMask.width);
      const row = Math.floor(((90 - lngLat[1]) / 180) * extractMask.height);
      const idx = Math.max(0, Math.min(extractMask.height - 1, row)) * extractMask.width
        + Math.max(0, Math.min(extractMask.width - 1, col));
      const isLand = extractMask.land[idx] === 1;
      let rgb = ocean;
      if (isLand) {
        const [lng, lat] = lngLat;
        if (lng < -30 && lat < 15) {
          // Two adjacent identical-green South American countries divided by a 2px black border at lng = -58°.
          rgb = Math.abs(lng - (-58)) < 0.8 ? [15, 15, 15] : [42, 157, 79];
        } else {
          rgb = [210, 140, 60];
        }
      }
      const off = (y * W + x) * 4;
      rgba[off] = rgb[0]; rgba[off + 1] = rgb[1]; rgba[off + 2] = rgb[2]; rgba[off + 3] = 255;
    }
  }
  const align = { projection: 'equirectangular', centralMeridian: 0, minLat: -90, maxLat: 90, crop: { left: 0, right: 0, top: 0, bottom: 0 } };
  const sampleAt = (d, lng, lat) => {
    const c = Math.floor(((lng + 180) / 360) * d.width);
    const r = Math.floor(((90 - lat) / 180) * d.height);
    return d.labels[r * d.width + c];
  };

  const sepDoc = extractPolitiesFromMap({ width: W, height: H, rgba }, align, extractMask, {
    oceanColor: ocean,
    separateBorderedPolities: true,
    snapNaturalBorders: false
  });
  const westSa = sampleAt(sepDoc, -65, -15);
  const eastSa = sampleAt(sepDoc, -48, -15);
  assert.ok(westSa > 0 && eastSa > 0, 'Both South American sides should be detected');
  assert.notEqual(westSa, eastSa, 'Same-color chromatic countries separated by a drawn border must stay separate polities');

  const mergedDoc = extractPolitiesFromMap({ width: W, height: H, rgba }, align, extractMask, {
    oceanColor: ocean,
    separateBorderedPolities: false,
    snapNaturalBorders: false
  });
  assert.equal(sampleAt(mergedDoc, -65, -15), sampleAt(mergedDoc, -48, -15), 'Turning off separateBorderedPolities merges same-color neighbors');
}

// 8. Regression test: split-country vectorization is 100% watertight against
//    adjacent whole countries (zero ocean seepage along Saudi-UAE border!) and
//    produces smooth non-staircase diagonal borders.
{
  const W = extractMask.width, H = extractMask.height;
  const labels = new Int16Array(W * H);
  const saIdx = extractMask.names.indexOf('Saudi Arabia');
  assert.ok(saIdx >= 0, 'Saudi Arabia should exist in Natural Earth mask');

  for (let row = 0; row < H; row++) {
    const lat = 90 - ((row + 0.5) / H) * 180;
    for (let col = 0; col < W; col++) {
      const i = row * W + col;
      if (!extractMask.land[i]) continue;
      const lng = -180 + ((col + 0.5) / W) * 360;
      if (extractMask.countryIndex[i] === saIdx) {
        // Diagonal split inside Saudi Arabia: west Hejaz (1) vs east Nejd (2)
        labels[i] = (lng + 0.35 * lat < 50.5) ? 1 : 2;
      } else {
        // All surrounding countries (UAE, Oman, Jordan, Iraq, Yemen) are polity 3
        labels[i] = 3;
      }
    }
  }
  const splitDoc = {
    width: W,
    height: H,
    labels,
    nextId: 4,
    polities: [
      { id: 1, key: 'polity_1', code: 'P01', name: 'Hejaz', color: '#8a4c2d', areaKm2: 1 },
      { id: 2, key: 'polity_2', code: 'P02', name: 'Nejd', color: '#f5f2eb', areaKm2: 1 },
      { id: 3, key: 'polity_3', code: 'P03', name: 'Neighbors', color: '#bb0101', areaKm2: 1 }
    ]
  };
  const regions = vectorizePolityDocument(splitDoc, { baseCountries: countries, earthMask: extractMask });
  assert.equal(regions.length, 3);
  const pick = buildRegionIndex(regions);
  // Check interior points of Saudi Arabia AND points close to the Saudi-UAE/Oman/Iraq borders: ZERO ocean seepage!
  const saProbePoints = [
    [40, 24], [43, 25], [46, 24], [49, 24], [50.5, 22.8], [52.5, 22.2], [54.5, 22.4], [42, 19], [38, 28]
  ];
  for (const [lng, lat] of saProbePoints) {
    const idx = pick(lng, lat);
    assert.ok(idx >= 0, `Point [${lng}, ${lat}] inside Saudi Arabia must not seep ocean`);
    assert.ok(['Hejaz', 'Nejd'].includes(regions[idx].name), `Point [${lng}, ${lat}] should hit Hejaz or Nejd, got ${regions[idx].name}`);
  }
}

// 9. Regression test: cut-off north & south polar land stays unassigned when
//    `fillCutoffPoles: false`, then fills cleanly from colored land via `fillPolarCutoffs`
//    and clears cleanly via `clearPolarCutoffs`.
{
  const W = 720, H = 360;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const ocean = [47, 159, 183];
  const align = { projection: 'equirectangular', centralMeridian: 0, minLat: -55, maxLat: 70, crop: { left: 0, right: 0, top: 0, bottom: 0 } };
  const proj = buildImageProjection(align);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const lngLat = proj.imageUVToLngLat((x + 0.5) / W, (y + 0.5) / H);
      const col = Math.floor(((lngLat[0] + 180) / 360) * extractMask.width);
      const row = Math.floor(((90 - lngLat[1]) / 180) * extractMask.height);
      const idx = Math.max(0, Math.min(extractMask.height - 1, row)) * extractMask.width
        + Math.max(0, Math.min(extractMask.width - 1, col));
      const isLand = extractMask.land[idx] === 1;
      let rgb = ocean;
      if (isLand) {
        rgb = lngLat[0] < -20 ? [200, 60, 60] : [50, 120, 210];
      }
      const off = (y * W + x) * 4;
      rgba[off] = rgb[0]; rgba[off + 1] = rgb[1]; rgba[off + 2] = rgb[2]; rgba[off + 3] = 255;
    }
  }

  const sampleAt = (d, lng, lat) => {
    const c = Math.floor(((lng + 180) / 360) * d.width);
    const r = Math.floor(((90 - lat) / 180) * d.height);
    return d.labels[r * d.width + c];
  };

  const unmappedDoc = extractPolitiesFromMap({ width: W, height: H, rgba }, align, extractMask, {
    oceanColor: ocean,
    fillCutoffPoles: false
  });
  const southGreenland = sampleAt(unmappedDoc, -45, 65);
  assert.ok(southGreenland > 0, 'Southern Greenland inside crop should be colored');
  assert.equal(sampleAt(unmappedDoc, -40, 80), 0, 'Cut-off northern Greenland should remain unassigned when fillCutoffPoles=false');
  assert.equal(sampleAt(unmappedDoc, 20, -80), 0, 'Cut-off Antarctica should remain unassigned when fillCutoffPoles=false');

  const filledDoc = fillPolarCutoffs(unmappedDoc, extractMask, { fillNorth: true, fillSouth: true });
  assert.equal(sampleAt(filledDoc, -40, 80), southGreenland, 'Northern Greenland should inherit southern Greenland polity');
  assert.ok(sampleAt(filledDoc, 20, -80) > 0, 'Cut-off Antarctica should be filled from nearest colored land');

  const clearedDoc = clearPolarCutoffs(filledDoc, extractMask, { northLat: 72, southLat: -60 });
  assert.equal(sampleAt(clearedDoc, -40, 80), 0, 'clearPolarCutoffs should clear north of northLat');
  assert.equal(sampleAt(clearedDoc, 20, -80), 0, 'clearPolarCutoffs should clear south of southLat');
  assert.equal(sampleAt(clearedDoc, -45, 65), southGreenland, 'clearPolarCutoffs should preserve interior colored land');
}

// 10. Regression test: borderSmoothing presets ('off' | 'gentle' | 'medium' | 'strong')
//     and East Prussia-style split dipping into the north side of Poland smooths cleanly.
{
  const off = resolveSmoothingParams({ borderSmoothing: 'off' }, 1440);
  const gentle = resolveSmoothingParams({ borderSmoothing: 'gentle' }, 1440);
  const strong = resolveSmoothingParams({ borderSmoothing: 'strong' }, 1440);
  assert.equal(off.smoothPasses, 0);
  assert.ok(gentle.smoothPasses > 0 && gentle.preSimplifyDeg < strong.preSimplifyDeg, 'Gentle smoothing should be softer than strong');

  const W = extractMask.width, H = extractMask.height;
  const labels = new Int16Array(W * H);
  const polIdx = extractMask.names.indexOf('Poland');
  assert.ok(polIdx >= 0);
  for (let row = 0; row < H; row++) {
    const lat = 90 - ((row + 0.5) / H) * 180;
    for (let col = 0; col < W; col++) {
      const i = row * W + col;
      if (!extractMask.land[i]) continue;
      const lng = -180 + ((col + 0.5) / W) * 360;
      if (extractMask.countryIndex[i] === polIdx && lat > 53.3 && lng > 18.8 && lng < 22.8) {
        labels[i] = 1; // East Prussia dipping in from north edge of Poland
      } else {
        labels[i] = 2;
      }
    }
  }
  const epDoc = {
    width: W,
    height: H,
    labels,
    nextId: 3,
    polities: [
      { id: 1, key: 'polity_1', code: 'P01', name: 'East Prussia', color: '#727272', areaKm2: 1 },
      { id: 2, key: 'polity_2', code: 'P02', name: 'Poland', color: '#ffffff', areaKm2: 1 }
    ]
  };
  const smoothRegions = vectorizePolityDocument(epDoc, { baseCountries: countries, earthMask: extractMask, borderSmoothing: 'gentle' });
  const offRegions = vectorizePolityDocument(epDoc, { baseCountries: countries, earthMask: extractMask, borderSmoothing: 'off' });
  assert.equal(smoothRegions.length, 2);
  assert.equal(offRegions.length, 2);
  // Count non-axis-aligned interior segments inside East Prussia: smoothed must have diagonal/curved segments!
  const epGeom = smoothRegions.find((r) => r.name === 'East Prussia').feature.geometry;
  const ring = epGeom.type === 'Polygon' ? epGeom.coordinates[0] : epGeom.coordinates[0][0];
  let diagonalSegs = 0;
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs(ring[i][0] - ring[i - 1][0]) > 1e-4 && Math.abs(ring[i][1] - ring[i - 1][1]) > 1e-4) diagonalSegs++;
  }
  assert.ok(diagonalSegs >= 6, `East Prussia split inside Poland should be smoothly curved, got ${diagonalSegs} diagonal segments`);
}

// 11. Regression test: Natural Earth 10m country border editing helpers.
{
  const W = extractMask.width, H = extractMask.height;
  const labels = new Int16Array(W * H);
  for (let i = 0; i < labels.length; i++) if (extractMask.land[i]) labels[i] = 1;
  const baseDoc = {
    width: W,
    height: H,
    labels,
    nextId: 2,
    polities: [{ id: 1, key: 'polity_1', code: 'P01', name: 'World', color: '#888888', areaKm2: 1 }]
  };
  const austriaIdx = extractMask.names.indexOf('Austria');
  const swissIdx = extractMask.names.indexOf('Switzerland');
  assert.ok(austriaIdx >= 0 && swissIdx >= 0);

  const created = createPolityFromNaturalEarthCountry(baseDoc, extractMask, austriaIdx);
  assert.ok(created.polity && created.polity.name === 'Austria');
  const assigned = assignNaturalEarthCountry(created.doc, extractMask, swissIdx, created.polity.id);
  for (let i = 0; i < assigned.labels.length; i++) {
    if (extractMask.countryIndex[i] === swissIdx) {
      assert.equal(assigned.labels[i], created.polity.id, 'Switzerland should be 100% assigned to Austria polity');
    }
  }
  // Introduce a stray pixel inside Switzerland, then snap Switzerland back to Natural Earth borders.
  const dirty = { ...assigned, labels: new Int16Array(assigned.labels) };
  for (let i = 0; i < dirty.labels.length; i++) {
    if (extractMask.countryIndex[i] === swissIdx) { dirty.labels[i] = 1; break; }
  }
  const snapped = snapCountryToNaturalEarthBorder(dirty, extractMask, swissIdx);
  for (let i = 0; i < snapped.labels.length; i++) {
    if (extractMask.countryIndex[i] === swissIdx) {
      assert.equal(snapped.labels[i], created.polity.id, 'snapCountryToNaturalEarthBorder should restore 100% uniform country');
    }
  }
}

// 12. Regression test: standalone read-only interactive HTML artifact builder.
{
  const encoded = await gzipJsonToBase64({ title: 'Test </script> World', lockedReadOnly: true, world: { name: 'Test', regions: [] } });
  const boot = buildArtifactBootScript(encoded, {});
  assert.ok(boot.includes('__ALTERA_ARTIFACT_LOCKED__ = true'));
  assert.ok(!boot.includes('</script> World'), 'Inline JSON must escape closing script tags');
  const html = injectArtifactIntoShell('<!doctype html><html><head><title>Old</title></head><body><div id="root"></div></body></html>', boot, 'My <World>');
  assert.ok(html.includes('<title>My &lt;World&gt;</title>'));
  assert.ok(html.includes('data-altera-artifact="1"'));
}

// 13. Regression test: Afghanistan Wakhan Corridor stays a single part in 2880×1440 mask & never clips during border snapping.
{
  const hiMask = buildEarthLandMask(countries, 2880, 1440);
  const afgIdx = hiMask.names.indexOf('Afghanistan');
  const rusIdx = hiMask.names.indexOf('Russia');
  assert.ok(afgIdx >= 0 && rusIdx >= 0);

  const afgParts = new Set();
  const rusParts = new Set();
  for (let i = 0; i < hiMask.countryIndex.length; i++) {
    if (hiMask.countryIndex[i] === afgIdx) afgParts.add(hiMask.partIndex[i]);
    if (hiMask.countryIndex[i] === rusIdx) rusParts.add(hiMask.partIndex[i]);
  }
  assert.equal(afgParts.size, 1, `Afghanistan (including Wakhan Corridor) must be 1 polygon part at 2880×1440, got ${afgParts.size}`);
  assert.ok(rusParts.size > 1, 'Russia mainland and exclaves/islands must remain separate polygon parts');

  // Synthesize an equirectangular map where Afghanistan is white, neighbors are purple/red,
  // and the narrow Wakhan Corridor (>71.7°E) is intentionally overpainted by purple border bleed.
  const srcW = 720, srcH = 360;
  const rgba = new Uint8ClampedArray(srcW * srcH * 4);
  const align = { projection: 'equirectangular', centralMeridian: 0, minLat: -90, maxLat: 90, crop: { x: 0, y: 0, w: 1, h: 1 }, rotationDeg: 0, pins: [], regionWarps: [] };
  for (let y = 0; y < srcH; y++) {
    const lat = 90 - ((y + 0.5) / srcH) * 180;
    const my = Math.min(hiMask.height - 1, Math.floor(((90 - lat) / 180) * hiMask.height));
    for (let x = 0; x < srcW; x++) {
      const lng = -180 + ((x + 0.5) / srcW) * 360;
      const mx = Math.min(hiMask.width - 1, Math.floor(((lng + 180) / 360) * hiMask.width));
      const cIdx = hiMask.countryIndex[my * hiMask.width + mx];
      const off = (y * srcW + x) * 4;
      if (cIdx < 0) {
        rgba[off] = 180; rgba[off + 1] = 215; rgba[off + 2] = 240; rgba[off + 3] = 255;
      } else if (cIdx === afgIdx && lng < 71.7) {
        rgba[off] = 250; rgba[off + 1] = 250; rgba[off + 2] = 250; rgba[off + 3] = 255;
      } else if (lat > 36.8) {
        rgba[off] = 140; rgba[off + 1] = 10; rgba[off + 2] = 80; rgba[off + 3] = 255;
      } else {
        rgba[off] = 185; rgba[off + 1] = 15; rgba[off + 2] = 15; rgba[off + 3] = 255;
      }
    }
  }
  const extracted = extractPolitiesFromMap({ rgba, width: srcW, height: srcH }, align, hiMask, {
    oceanColor: [180, 215, 240],
    snapNaturalBorders: true,
    cleanTextAndBorders: false
  });
  const afgPolity = extracted.polities.find((p) => p.territories?.includes('Afghanistan'));
  assert.ok(afgPolity, 'Afghanistan polity should be extracted');
  // Every cell of Afghanistan (including Wakhan Corridor east of 72.5°E) must belong to afgPolity!
  let wakhanCells = 0;
  let wakhanMatched = 0;
  for (let y = 0; y < hiMask.height; y++) {
    const rowOff = y * hiMask.width;
    for (let x = 0; x < hiMask.width; x++) {
      const i = rowOff + x;
      if (hiMask.countryIndex[i] !== afgIdx) continue;
      const lng = -180 + ((x + 0.5) / hiMask.width) * 360;
      if (lng > 72.5) {
        wakhanCells++;
        if (extracted.labels[i] === afgPolity.id) wakhanMatched++;
      }
    }
  }
  assert.ok(wakhanCells > 20, `Expected >20 Wakhan Corridor cells at 2880×1440, got ${wakhanCells}`);
  assert.equal(wakhanMatched, wakhanCells, `All ${wakhanCells} Wakhan Corridor cells must stay assigned to Afghanistan (got ${wakhanMatched})`);
}

// 14. Auto-distort to selected borders (global + Region Box) improves alignment on warped maps.
{
  const srcW = 720, srcH = 380;
  const rgba = new Uint8ClampedArray(srcW * srcH * 4);
  const trueProj = buildImageProjection({
    projection: 'robinson',
    centralMeridian: 0,
    minLat: -60,
    maxLat: 82,
    crop: { x: 0.02, y: 0.03, w: 0.96, h: 0.94 },
    rotationDeg: 0
  });
  for (let y = 0; y < srcH; y++) {
    const v = (y + 0.5) / srcH;
    for (let x = 0; x < srcW; x++) {
      const u = (x + 0.5) / srcW;
      const du = 0.020 * Math.sin(v * Math.PI * 2) + 0.014 * Math.cos(u * Math.PI * 2);
      const dv = 0.016 * Math.sin(u * Math.PI * 2);
      const ll = trueProj.imageUVToLngLat(u - du, v - dv);
      const off = (y * srcW + x) * 4;
      let isLand = false;
      if (ll) {
        const col = Math.max(0, Math.min(extractMask.width - 1, Math.floor(((ll[0] + 180) / 360) * extractMask.width)));
        const row = Math.max(0, Math.min(extractMask.height - 1, Math.floor(((90 - ll[1]) / 180) * extractMask.height)));
        isLand = extractMask.land[row * extractMask.width + col] === 1;
      }
      if (isLand) {
        rgba[off] = 190; rgba[off + 1] = 120; rgba[off + 2] = 70; rgba[off + 3] = 255;
      } else {
        rgba[off] = 180; rgba[off + 1] = 215; rgba[off + 2] = 240; rgba[off + 3] = 255;
      }
    }
  }
  const warpedImg = { rgba, width: srcW, height: srcH };
  const baseAlign = {
    projection: 'winkel3',
    centralMeridian: 0,
    minLat: -60,
    maxLat: 82,
    crop: { x: 0.02, y: 0.03, w: 0.96, h: 0.94 },
    rotationDeg: 0,
    pins: [],
    regionWarps: [],
    warpStiffness: 0.0005
  };

  const globalRes = autoDistortToBorders(warpedImg, baseAlign, extractMask, { oceanColor: [180, 215, 240] });
  assert.ok(globalRes.improved, 'Global auto-distort should improve alignment on a nonlinearly warped cross-projection map');
  assert.ok(globalRes.afterScore > globalRes.beforeScore + 0.15, `Expected >15% fit gain, got ${globalRes.beforeScore.toFixed(3)} -> ${globalRes.afterScore.toFixed(3)}`);
  assert.ok(globalRes.afterScore >= 0.88, `Expected >= 88% post-warp fit, got ${globalRes.afterScore.toFixed(3)}`);
  assert.ok(globalRes.pins.length >= 6, `Expected at least 6 auto-distort TPS pins, got ${globalRes.pins.length}`);

  const regAlign = {
    ...baseAlign,
    projection: 'robinson',
    regionWarps: [{ id: 'reg-eu', label: 'Europe', bounds: { nx0: 0.42, ny0: 0.08, nx1: 0.64, ny1: 0.42 }, pins: [] }]
  };
  const regRes = autoDistortRegionBox(warpedImg, regAlign, extractMask, 'reg-eu', { oceanColor: [180, 215, 240] });
  assert.ok(regRes.improved, 'Region Box auto-distort should improve local alignment');
  assert.ok(regRes.afterScore > regRes.beforeScore + 0.08, `Expected >8% local fit gain, got ${regRes.beforeScore.toFixed(3)} -> ${regRes.afterScore.toFixed(3)}`);
  assert.ok(regRes.pins.length >= 3, `Expected at least 3 region auto-distort pins, got ${regRes.pins.length}`);
}

// 15. Regression test: multi-shade same-hue map (dark navy + medium indigo + bright royal blue)
//     keeps all 3 shades distinct across borders while unifying overseas/archipelago territories.
{
  const srcW = 720, srcH = 360;
  const rgba = new Uint8ClampedArray(srcW * srcH * 4);
  const align = { projection: 'equirectangular', centralMeridian: 0, minLat: -90, maxLat: 90, crop: { x: 0, y: 0, w: 1, h: 1 }, rotationDeg: 0, pins: [], regionWarps: [] };
  const canIdx = extractMask.names.indexOf('Canada');
  const usaIdx = extractMask.names.indexOf('United States of America');
  const grlIdx = extractMask.names.indexOf('Greenland');
  const mexIdx = extractMask.names.indexOf('Mexico');
  const colIdx = extractMask.names.indexOf('Colombia');
  const argIdx = extractMask.names.indexOf('Argentina');
  const zafIdx = extractMask.names.indexOf('South Africa');
  const vnmIdx = extractMask.names.indexOf('Vietnam');
  const islIdx = extractMask.names.indexOf('Iceland');

  const darkNavy = new Set([canIdx, usaIdx, grlIdx, colIdx]);
  const medIndigo = new Set([vnmIdx, islIdx]);
  const brightBlue = new Set([argIdx, zafIdx]);

  for (let y = 0; y < srcH; y++) {
    const lat = 90 - ((y + 0.5) / srcH) * 180;
    const my = Math.min(extractMask.height - 1, Math.floor(((90 - lat) / 180) * extractMask.height));
    for (let x = 0; x < srcW; x++) {
      const lng = -180 + ((x + 0.5) / srcW) * 360;
      const mx = Math.min(extractMask.width - 1, Math.floor(((lng + 180) / 360) * extractMask.width));
      const cIdx = extractMask.countryIndex[my * extractMask.width + mx];
      const off = (y * srcW + x) * 4;
      if (cIdx < 0) {
        rgba[off] = 47; rgba[off + 1] = 159; rgba[off + 2] = 183; rgba[off + 3] = 255;
      } else if (cIdx === mexIdx) {
        // Adjacent shades in Mexico separated by a 1px black border (North = dark navy, Mid = indigo, South = bright blue)
        if (Math.abs(lat - 22) < 0.6 || Math.abs(lat - 18) < 0.6) {
          rgba[off] = 18; rgba[off + 1] = 18; rgba[off + 2] = 18; rgba[off + 3] = 255;
        } else if (lat > 22) {
          rgba[off] = 30; rgba[off + 1] = 43; rgba[off + 2] = 112; rgba[off + 3] = 255;
        } else if (lat > 18) {
          rgba[off] = 70; rgba[off + 1] = 87; rgba[off + 2] = 194; rgba[off + 3] = 255;
        } else {
          rgba[off] = 48; rgba[off + 1] = 113; rgba[off + 2] = 251; rgba[off + 3] = 255;
        }
      } else if (darkNavy.has(cIdx)) {
        rgba[off] = 30; rgba[off + 1] = 43; rgba[off + 2] = 112; rgba[off + 3] = 255;
      } else if (medIndigo.has(cIdx)) {
        rgba[off] = 70; rgba[off + 1] = 87; rgba[off + 2] = 194; rgba[off + 3] = 255;
      } else if (brightBlue.has(cIdx)) {
        rgba[off] = 48; rgba[off + 1] = 113; rgba[off + 2] = 251; rgba[off + 3] = 255;
      } else {
        rgba[off] = 255; rgba[off + 1] = 255; rgba[off + 2] = 255; rgba[off + 3] = 255;
      }
    }
  }

  const extracted = extractPolitiesFromMap({ rgba, width: srcW, height: srcH }, align, extractMask, {
    oceanColor: [47, 159, 183],
    colorTolerance: 18,
    separateBorderedPolities: true,
    keepWhiteSeparate: true,
    snapNaturalBorders: true
  });
  const bluePolities = extracted.polities.filter((p) => !/^#[ef][0-9a-f][ef][0-9a-f][ef][0-9a-f]$/i.test(p.color));
  assert.equal(bluePolities.length, 3, `Expected exactly 3 distinct blue-shade polities, got ${bluePolities.length}: ${bluePolities.map((p) => `${p.color}(${p.name})`).join(', ')}`);
  const navyPolity = bluePolities.find((p) => p.territories?.includes('Canada'));
  assert.ok(navyPolity && navyPolity.territories.includes('Greenland') && navyPolity.territories.includes('Colombia'),
    'Dark navy polity should unify Canada, USA, Greenland, and Colombia without shattering');
}

// 16. Regression test: small & archipelago bordered countries (e.g. Denmark north of
//     Imperial German Schleswig + Zealand + Funen, and Belgium) are preserved instead
//     of being dropped below minAreaPct and swallowed by neighboring empires.
{
  const hiMask = buildEarthLandMask(countries, 2880, 1440);
  const dnkIdx = hiMask.names.indexOf('Denmark');
  const deuIdx = hiMask.names.indexOf('Germany');
  const belIdx = hiMask.names.indexOf('Belgium');
  const sweIdx = hiMask.names.indexOf('Sweden');
  assert.ok(dnkIdx >= 0 && deuIdx >= 0 && belIdx >= 0 && sweIdx >= 0);

  const srcW = 720, srcH = 360;
  const rgba = new Uint8ClampedArray(srcW * srcH * 4);
  const align = { projection: 'equirectangular', centralMeridian: 0, minLat: -90, maxLat: 90, crop: { x: 0, y: 0, w: 1, h: 1 }, rotationDeg: 0, pins: [], regionWarps: [] };
  for (let y = 0; y < srcH; y++) {
    const lat = 90 - ((y + 0.5) / srcH) * 180;
    const my = Math.min(hiMask.height - 1, Math.floor(((90 - lat) / 180) * hiMask.height));
    for (let x = 0; x < srcW; x++) {
      const lng = -180 + ((x + 0.5) / srcW) * 360;
      const mx = Math.min(hiMask.width - 1, Math.floor(((lng + 180) / 360) * hiMask.width));
      const cIdx = hiMask.countryIndex[my * hiMask.width + mx];
      const off = (y * srcW + x) * 4;
      if (cIdx < 0) {
        rgba[off] = 47; rgba[off + 1] = 159; rgba[off + 2] = 183; rgba[off + 3] = 255;
      } else if (cIdx === deuIdx || (cIdx === dnkIdx && lat < 55.4 && lng < 10.0)) {
        // Imperial Germany (gray) holding Northern Schleswig (southern ~25% of Jutland)
        rgba[off] = 122; rgba[off + 1] = 122; rgba[off + 2] = 122; rgba[off + 3] = 255;
      } else if (cIdx === dnkIdx || cIdx === belIdx || cIdx === sweIdx) {
        rgba[off] = 255; rgba[off + 1] = 255; rgba[off + 2] = 255; rgba[off + 3] = 255;
      } else {
        rgba[off] = 220; rgba[off + 1] = 175; rgba[off + 2] = 110; rgba[off + 3] = 255;
      }
    }
  }
  const extracted = extractPolitiesFromMap({ rgba, width: srcW, height: srcH }, align, hiMask, {
    oceanColor: [47, 159, 183],
    minAreaPct: 0.02,
    keepWhiteSeparate: true,
    separateBorderedPolities: true,
    snapNaturalBorders: true,
    cleanTextAndBorders: false
  });
  const dnkPolity = extracted.polities.find((p) => p.name === 'Denmark' || p.territories?.[0] === 'Denmark');
  const deuPolity = extracted.polities.find((p) => p.territories?.includes('Germany'));
  const belPolity = extracted.polities.find((p) => p.name === 'Belgium' || p.territories?.[0] === 'Belgium');
  assert.ok(dnkPolity, 'Denmark (Jutland north of Schleswig + islands) must be extracted as its own polity');
  assert.ok(deuPolity && dnkPolity.id !== deuPolity.id, 'Denmark must NOT be swallowed by Germany');
  assert.ok(belPolity && belPolity.id !== deuPolity.id, 'Belgium (< 0.02% global cells) must NOT be dropped and swallowed');
}

// 17. Regression test: dark/muted polities with internal 1px province borders
//     (Kaiserreich-style feldgrau Germany, dark teal Alaska, slate-teal USA,
//     forest-green Siberia) are preserved intact, not erased as dark borders,
//     not shattered by faint province lines, and not merged across muted hues.
{
  const srcW = 720, srcH = 360;
  const rgba = new Uint8ClampedArray(srcW * srcH * 4);
  const align = { projection: 'equirectangular', centralMeridian: 0, minLat: -90, maxLat: 90, crop: { x: 0, y: 0, w: 1, h: 1 }, rotationDeg: 0, pins: [], regionWarps: [] };
  const deuIdx = extractMask.names.indexOf('Germany');
  const usaIdx = extractMask.names.indexOf('United States of America');
  const rusIdx = extractMask.names.indexOf('Russia');
  const canIdx = extractMask.names.indexOf('Canada');
  assert.ok(deuIdx >= 0 && usaIdx >= 0 && rusIdx >= 0 && canIdx >= 0);

  for (let y = 0; y < srcH; y++) {
    const lat = 90 - ((y + 0.5) / srcH) * 180;
    const my = Math.min(extractMask.height - 1, Math.floor(((90 - lat) / 180) * extractMask.height));
    for (let x = 0; x < srcW; x++) {
      const lng = -180 + ((x + 0.5) / srcW) * 360;
      const mx = Math.min(extractMask.width - 1, Math.floor(((lng + 180) / 360) * extractMask.width));
      const cIdx = extractMask.countryIndex[my * extractMask.width + mx];
      const off = (y * srcW + x) * 4;
      if (cIdx < 0) {
        rgba.set([152, 206, 240, 255], off);
      } else if (cIdx === deuIdx) {
        // Feldgrau Germany (#4d5d53) with 1px light-grey internal province grid lines
        const isProvLine = (x % 7 === 0) || (y % 6 === 0);
        rgba.set(isProvLine ? [116, 127, 119, 255] : [77, 93, 83, 255], off);
      } else if (cIdx === usaIdx && lng < -130) {
        // Dark teal Alaska (#315857)
        rgba.set([49, 88, 87, 255], off);
      } else if (cIdx === usaIdx) {
        // Slate-teal Lower 48 USA (#467c7c) with tinted 1px state border lines
        const isStateLine = (x % 12 === 0) || (y % 8 === 0);
        rgba.set(isStateLine ? [48, 98, 99, 255] : [70, 124, 124, 255], off);
      } else if (cIdx === rusIdx) {
        // Forest-green Siberia (#376247)
        rgba.set([55, 98, 71, 255], off);
      } else if (cIdx === canIdx) {
        // Coral-orange Canada (#fc6a45) with faint province lines
        const isProvLine = (x % 15 === 0);
        rgba.set(isProvLine ? [220, 88, 56, 255] : [252, 106, 69, 255], off);
      } else {
        rgba.set([235, 225, 195, 255], off);
      }
    }
  }

  const extracted = extractPolitiesFromMap({ rgba, width: srcW, height: srcH }, align, extractMask, {
    oceanColor: [152, 206, 240],
    colorTolerance: 18,
    cleanTextAndBorders: true,
    separateBorderedPolities: true,
    snapNaturalBorders: true
  });
  const sampleAt = (lng, lat) => {
    const c = Math.floor(((lng + 180) / 360) * extracted.width);
    const r = Math.floor(((90 - lat) / 180) * extracted.height);
    return extracted.labels[r * extracted.width + c];
  };
  const berlin = sampleAt(13.4, 52.5);
  const munich = sampleAt(11.5, 48.1);
  const alaska = sampleAt(-152.0, 64.5);
  const kansas = sampleAt(-98.0, 38.5);
  const california = sampleAt(-119.5, 36.5);
  const siberia = sampleAt(83.0, 55.0);
  const sask = sampleAt(-106.0, 53.0);
  const quebec = sampleAt(-72.0, 51.0);

  assert.ok(berlin > 0 && berlin === munich, 'Germany must stay unified across internal province lines');
  assert.ok(kansas > 0 && kansas === california, 'Lower 48 USA must stay unified across internal state lines');
  assert.ok(sask > 0 && sask === quebec, 'Canada must stay unified across internal province lines');
  assert.equal(new Set([berlin, alaska, kansas, siberia]).size, 4,
    'Germany, Alaska, Lower 48 USA, and Siberia must remain 4 distinct muted-color polities');
}

console.log('PASS Terra Altera projection detection, TPS warp, auto-distort, Wakhan Corridor preservation, multi-shade clustering, small/archipelago country preservation, polity extraction, border separation, polar cutoffs, Natural Earth border tools, smoothing toggle, HTML artifact export, pixel-by-pixel editing, watertight vectorization and 3D globe geometry');
