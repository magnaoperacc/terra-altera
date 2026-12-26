import { useState } from 'react';
import HeroGlobe from './HeroGlobe.jsx';
import { SitePage, SiteLink } from './SiteChrome.jsx';
import ExamplePreview from './ExamplePreview.jsx';

const STEPS = [
  {
    n: '01',
    title: 'Upload a world map',
    body: 'Drop any global alternate history map sharing our existing Earth’s geography — rectangular, Robinson-style oval, re-centred meridian, or embedded inside an infographic.'
  },
  {
    n: '02',
    title: 'Detect & distort',
    body: 'Terra Altera automatically reverse-engineers the projection, central meridian, latitude bounds, and crop frame. Drop rubber-sheet control pins or a 5×3 warp mesh to lock borders onto Earth’s coastlines.'
  },
  {
    n: '03',
    title: 'Extract & edit polities',
    body: 'Automatic CIE Lab polity detection cleans thin borders and text labels, masks out oceans and legends, and lets you brush, flood-fill, rename, recolor, merge, split, or absorb any territory.'
  },
  {
    n: '04',
    title: 'Explore in 2D & 3D',
    body: 'Vectorized watertight polities open straight into the full Terra Cognita studio — spin a 3D globe, switch across 12 projections, attach datasets, or export PNG, GIF, JSON, and GeoJSON.'
  }
];

const FEATURES = [
  {
    title: 'Automatic projection reverse-engineering',
    body: 'Detects 12 global projections (Robinson, Equirectangular, Miller, Mercator, Natural Earth, Winkel Tripel, Equal Earth, Kavrayskiy VII, Mollweide, Eckert IV, Gall-Peters, Van der Grinten) plus arbitrary central meridians and latitude crops.'
  },
  {
    title: 'Interactive Thin-Plate Spline distortion',
    body: 'Drop individual coastline pins or a 5×3 warp mesh under any projection — or spin the 3D globe fit check — so hand-drawn or non-standard base maps line up cleanly with Earth.'
  },
  {
    title: 'Automatic polity detection & label cleanup',
    body: 'Masks oceans and infographic margins using Natural Earth coastlines, erases thin text labels and border strokes while keeping solid black/white states intact, and auto-names polities by overlapping geography.'
  },
  {
    title: 'Full post-import polity editor',
    body: 'Fix any mistake right on the map with a coastline-clipped paint brush, flood-fill wand, eyedropper, source-map opacity overlay, undo/redo, merge, split pieces, and neighbor absorb.'
  },
  {
    title: 'Watertight 3D globe & 12 2D projections',
    body: 'Shared-arc topological vectorization produces seamless GeoJSON MultiPolygons with zero cracks between borders, ready for Terra Cognita’s WebGL globe, focus dimming, choropleths, and timelines.'
  },
  {
    title: '100% private & browser-native',
    body: 'Every step — projection search, rubber-sheet warping, polity clustering, and vectorization — runs locally in your browser. Export your finished world as GeoJSON, PNG, GIF, or a Terra Altera project.'
  }
];

/**
 * The live example is deliberately click-to-load: the full country geometry is
 * several megabytes, and a landing page should not spend that before a visitor
 * has asked to see anything.
 */
function ExampleStage() {
  const [shown, setShown] = useState(false);

  return (
    <section className="site-shell home-example">
      <div className="home-section-head">
        <h2>Built on Terra Cognita</h2>
        <p className="dim">
          Once your alternate history map is imported, every Terra Cognita tool — 3D globe,
          2D projections, custom data fields, choropleths, and exports — works directly on your polities.
        </p>
      </div>
      <div className="example-stage">
        {shown ? <ExamplePreview /> : (
          <div className="example-placeholder">
            <p>Preview the interactive 2D/3D studio engine beneath Terra Altera.</p>
            <button className="btn primary" onClick={() => setShown(true)}>Load the live preview</button>
            <p className="dim small">Loads the Natural Earth reference geometry — a few megabytes.</p>
          </div>
        )}
      </div>
    </section>
  );
}

export default function Home({ path }) {
  return (
    <SitePage path={path} wide>
      <section className="site-shell home-hero">
        <HeroGlobe />
        <div className="home-hero-copy">
          <h1>Turn any alternate history map into an interactive world.</h1>
          <p className="site-lead">
            Terra Altera is a fork of Terra Cognita built for importing alternate history world maps.
            Upload a map of Earth, reverse-engineer its projection, warp borders to fit, edit
            detected polities, and explore your world on a 3D globe or 12 2D projections — all in your browser.
          </p>
        </div>
      </section>

      <section className="site-shell home-steps" aria-label="How it works">
        {STEPS.map((step) => (
          <article key={step.n} className="home-step">
            <span className="cu-label step-number">{step.n}</span>
            <h3>{step.title}</h3>
            <p className="dim">{step.body}</p>
          </article>
        ))}
      </section>

      <ExampleStage />

      <section className="site-shell home-features" aria-label="Features">
        <div className="home-section-head">
          <h2>What is in it</h2>
        </div>
        <div className="feature-grid">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="feature-card">
              <h3>{feature.title}</h3>
              <p className="dim">{feature.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="site-shell home-final">
        <h2>Bring your alternate history map to life.</h2>
        <p className="dim">
          Upload a global map image or test immediately with built-in public-domain example maps.
        </p>
        <div className="home-cta">
          <SiteLink to="/app" className="btn primary large">Open Terra Altera</SiteLink>
          <SiteLink to="/support" className="btn large">Read the guide</SiteLink>
        </div>
        <p className="dim small">
          Terra Altera is a fork of Terra Cognita, part of{' '}
          <span>Magna Opera</span>.
        </p>
      </section>
    </SitePage>
  );
}
