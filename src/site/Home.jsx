import { SitePage, SiteLink } from './SiteChrome.jsx';
import { EXAMPLE_MAPS } from '../altera/storage.js';
import PipelineDemo from './PipelineDemo.jsx';
import './alteraHome.css';

const PROJECTION_GROUPS = [
  {
    title: 'Robinson-style ovals',
    desc: 'Curved flanks and oval globes — including Wikipedia BlankMap-World and QBAM variants.',
    tags: ['Robinson', 'Natural Earth', 'Winkel Tripel', 'Kavrayskiy VII', 'Equal Earth', 'Mollweide', 'Eckert IV']
  },
  {
    title: 'Rectangular & cropped maps',
    desc: 'Cylindrical plates with or without Antarctica, white or colored oceans, and crisp pixel art.',
    tags: ['Equirectangular', 'Miller Cylindrical', 'Mercator', 'Gall-Peters', 'Van der Grinten']
  },
  {
    title: 'Re-centred & infographic insets',
    desc: 'Pacific-centred, Americas-centred, or embedded inside multi-panel lore posters.',
    tags: ['0° Greenwich', '11°E Bering', '150°E Pacific', '95°W Americas', 'Auto-crop frame']
  }
];

export default function Home({ path }) {
  return (
    <SitePage path={path} wide>
      <section className="site-shell ta-hero">
        <div className="ta-hero-copy">
          <span className="ta-eyebrow">
            <span className="ta-eyebrow-dot" aria-hidden="true" />
            Terra Altera · Alternate History Map Engine
          </span>
          <h1>Any flat world map. Reverse-engineered into a living globe.</h1>
          <p className="site-lead">
            Upload an alternate history map of Earth. Terra Altera automatically detects its
            projection and central meridian, lets you zoom and distort borders inside local
            region boxes, extracts clean editable polities, and opens your world in 2D and 3D.
          </p>
          <div className="ta-hero-actions">
            <SiteLink to="/app?import=1" className="btn primary large">Upload a map →</SiteLink>
            <SiteLink to="/app?example=years-of-rice-and-salt" className="btn large">
              Try with an example
            </SiteLink>
          </div>
          <div className="ta-spec-strip">
            <span>12 global projections</span>
            <span>Local region-box distortion</span>
            <span>Brush &amp; flood-fill editor</span>
            <span>Runs in your browser</span>
          </div>
        </div>

        <PipelineDemo />
      </section>

      <section className="site-shell ta-band" aria-label="Supported projections and map types">
        <div className="ta-band-head">
          <div>
            <span className="cu-label">Automatic projection detection</span>
            <h2>Built for how alternate history maps are actually drawn</h2>
          </div>
          <span className="dim small">Sweeps 12 projections × 24 meridians × crop frames in ~1 second</span>
        </div>

        <div className="ta-projection-strip">
          {PROJECTION_GROUPS.map((group) => (
            <article key={group.title} className="ta-proj-group">
              <h3>{group.title}</h3>
              <p className="dim small">{group.desc}</p>
              <div className="ta-tag-cloud">
                {group.tags.map((tag) => (
                  <span key={tag} className="ta-tag">{tag}</span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="site-shell ta-band" aria-label="Core capabilities">
        <div className="ta-band-head">
          <div>
            <span className="cu-label">Precision studio tools</span>
            <h2>Warp borders to fit, then fix every polity by hand</h2>
          </div>
        </div>

        <div className="ta-bento">
          <article className="ta-bento-card ta-bento-wide">
            <span className="cu-label">Region-Box Distortion &amp; 3D Fit Check</span>
            <h3>Distort one continent without moving the rest of the world</h3>
            <p className="dim">
              Zoom in anywhere on the alignment canvas, drag a <strong>Region Box</strong> around
              Europe, East Asia, or the Caribbean, and pull interior Thin-Plate Spline pins to lock
              borders onto Earth’s coastlines. Smooth boundary feathering keeps every pixel outside
              the box untouched — press <kbd>Esc</kbd> to step right back out, or switch to the
              3D Globe Check to inspect polar and antimeridian seams.
            </p>
            <div className="ta-shortcut-grid" aria-label="Studio keyboard shortcuts">
              <span className="ta-shortcut-pill"><kbd>Ctrl+Z</kbd> Undo</span>
              <span className="ta-shortcut-pill"><kbd>Ctrl+Y</kbd> Redo</span>
              <span className="ta-shortcut-pill"><kbd>+</kbd>/<kbd>−</kbd>/<kbd>0</kbd> Zoom</span>
              <span className="ta-shortcut-pill"><kbd>Space</kbd>+drag Pan</span>
              <span className="ta-shortcut-pill"><kbd>Esc</kbd> Exit region box</span>
            </div>
          </article>

          <article className="ta-bento-card ta-bento-side ta-rule-card">
            <span className="cu-label">The One Map Rule</span>
            <h3>Global map, existing Earth geography</h3>
            <p className="dim">
              Terra Altera uses Natural Earth coastlines to reverse-engineer projections and mask
              out oceans, decorative frames, and legend boxes automatically. As long as your map
              depicts the whole world with our existing Earth’s landmasses, flat colors, text labels,
              cropped Antarctica, and re-centred meridians all work cleanly.
            </p>
          </article>

          <article className="ta-bento-card ta-bento-half">
            <span className="cu-label">Post-Import Polity Editor</span>
            <h3>Brush, flood-fill, merge, split, and compare against your source</h3>
            <p className="dim">
              Automatic CIE Lab color clustering removes thin text labels and border strokes while
              keeping solid black or white states intact. Blend your aligned source map on top at
              any opacity, paint corrections with a coastline-clipped brush (<kbd>B</kbd>), reassign
              regions with Flood Fill (<kbd>G</kbd>), split colonies, merge shades, or absorb artifacts.
            </p>
          </article>

          <article className="ta-bento-card ta-bento-half">
            <span className="cu-label">Powered by Terra Cognita</span>
            <h3>Watertight 3D globe, 12 projections &amp; GeoJSON export</h3>
            <p className="dim">
              Shared-arc topological vectorization turns your edited polities into seamless GeoJSON
              MultiPolygons with zero border cracks. Spin them on a 3D WebGL globe, attach custom
              CSV/JSON datasets, build choropleths and timelines, or download PNG, GIF, JSON, and
              standard <code>.geojson</code>.
            </p>
          </article>
        </div>
      </section>

      <section className="site-shell ta-band" aria-label="Try built-in example maps">
        <div className="ta-band-head">
          <div>
            <span className="cu-label">Test immediately</span>
            <h2>Launch a public-domain alternate history map</h2>
          </div>
          <span className="dim small">One click loads the image and runs automatic projection detection</span>
        </div>

        <div className="ta-gallery">
          {EXAMPLE_MAPS.map((ex) => (
            <SiteLink key={ex.id} to={`/app?example=${ex.id}`} className="ta-gallery-card">
              <div className="ta-gallery-thumb">
                <img src={ex.url} alt={ex.title} loading="lazy" />
              </div>
              <div className="ta-gallery-body">
                <strong>{ex.title}</strong>
                <span className="dim small">{ex.subtitle}</span>
                <span className="ta-gallery-cta">Import &amp; detect projection →</span>
              </div>
            </SiteLink>
          ))}
        </div>
      </section>

      <section className="site-shell">
        <div className="ta-cta-banner">
          <div>
            <h2>Ready to bring your timeline to the globe?</h2>
            <p className="dim">
              No account needed. Your picture is read in your browser and your work is saved there. A map goes to our server only when you copy a share link.
            </p>
          </div>
          <div className="home-cta">
            <SiteLink to="/app" className="btn primary large">Open Terra Altera →</SiteLink>
            <SiteLink to="/support" className="btn large">Read the guide</SiteLink>
          </div>
        </div>
      </section>
    </SitePage>
  );
}
