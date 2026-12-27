import assert from 'node:assert/strict';
import { paintMask, PIXEL_DEFAULTS } from '../src/pixelMap.js';
const mask = new Uint8ClampedArray([0,0,0,0, 0,0,0,127, 0,0,0,128, 0,0,0,255]);
const pixels = new Uint8ClampedArray(16);
paintMask(pixels, mask, '#ffffff');
paintMask(pixels, mask, '#8bb4f7', true);
assert.deepEqual([...pixels], [139,180,247,255, 139,180,247,255, 255,255,255,255, 255,255,255,255]);
paintMask(pixels, new Uint8ClampedArray([0,0,0,255, 0,0,0,0, 0,0,0,0, 0,0,0,0]), '#000000');
assert.deepEqual([...pixels.slice(0, 4)], [0,0,0,255]);
assert.deepEqual(PIXEL_DEFAULTS.order, ['land', 'water', 'rivers', 'lakes', 'borders']);
assert.equal(PIXEL_DEFAULTS.rivers && PIXEL_DEFAULTS.lakes, true);
console.log('Pixel map palette, opacity, compositing, and default checks passed.');

const { exportProjection, qualityValue, geographicBorders, EARTH_KM2, SPHERE, PROJECTIONS } = await import('../src/mapProjections.js');
const { geoPath } = await import('d3-geo');
const { pngChunk, pngHeader } = await import('../src/pixelPng.js');
assert.equal(PIXEL_DEFAULTS.km2PerPixel,20);
assert.equal(qualityValue(0),20);
assert.equal(qualityValue(1001),1000);
for(const id of Object.keys(PROJECTIONS)) for(const q of [1,20,1000]) {
  const {projection,width,height}=exportProjection(id,q,11);
  const area=geoPath(projection).area(SPHERE);
  assert.ok(Math.abs(area*q/EARTH_KM2-1)<1e-4,`${id}: area scales with quality`);
  assert.ok(width>0 && height>0);
}
const border=geographicBorders([{geometry:{type:'Polygon',coordinates:[[[180,60],[180,70],[170,70],[170,60],[180,60]]]}}]);
assert.ok(border.coordinates.flatMap(line=>line.slice(1).map((p,i)=>[line[i],p])).every(([a,b])=>!(a[0]===180&&b[0]===180)));
assert.deepEqual([...pngChunk('IEND',new Uint8Array())],[0,0,0,0,73,69,78,68,174,66,96,130]);
assert.equal(new DataView(pngHeader(33314,17324,[[0,0,0]])[1].buffer).getUint32(8),33314);
console.log('PASS quality endpoints, projection bounds, dateline closures, and PNG chunks');

assert.equal(PIXEL_DEFAULTS.centralMeridian,11);
assert.equal(PIXEL_DEFAULTS.keepColors,false);
const { normalizeHexColor } = await import('../src/pixelMap.js');
assert.equal(normalizeHexColor('#f0a'),'#ff00aa');
assert.equal(normalizeHexColor('rgb(10, 20, 30)'),'#0a141e');
assert.equal(normalizeHexColor('#ABCDEF'),'#abcdef');
const rgbaHeader = pngHeader(120, 60, null);
assert.equal(rgbaHeader.length, 2, 'RGBA PNG header omits PLTE and tRNS chunks');
assert.equal(rgbaHeader[1][17], 6, 'RGBA IHDR uses colorType 6');
const indexedHeader = pngHeader(120, 60, [[0,0,0],[255,0,0],[0,255,0],[0,0,255]]);
assert.equal(indexedHeader.length, 4, 'Indexed PNG header emits IHDR + PLTE + tRNS');
assert.equal(indexedHeader[1][17], 3, 'Indexed IHDR uses colorType 3');
console.log('PASS keepColors normalization and indexed/RGBA PNG header checks');
