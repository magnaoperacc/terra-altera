import { SitePage, SiteLink } from './SiteChrome.jsx';
import { CONTACT_LINKS } from './contact.js';

const SECTIONS = [
  ['getting-started', 'Getting started'],
  ['exploring', 'Exploring and selecting regions'],
  ['importing', 'CSV and JSON import'],
  ['colouring', 'Colouring and scales'],
  ['timelines', 'Timelines'],
  ['exporting', 'Exporting'],
  ['sharing', 'View-only sharing'],
  ['mobile', 'Mobile use'],
  ['offline', 'Offline use'],
  ['troubleshooting', 'Troubleshooting'],
  ['feedback', 'Bug reports and feature requests']
];

function Section({ id, title, children }) {
  return (
    <section id={id} className="support-section">
      <h2>
        <a className="anchor" href={`#${id}`} aria-label={`Link to ${title}`}>#</a>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function Support({ path }) {
  return (
    <SitePage
      path={path}
      title="Support"
      lead="How Terra Altera imports alternate history maps, detects projections, warps borders, and edits polities."
    >
      <div className="site-shell support-layout">
        <nav className="support-toc" aria-label="On this page">
          <span className="cu-label">On this page</span>
          <ul>
            {SECTIONS.map(([id, title]) => (
              <li key={id}><a href={`#${id}`}>{title}</a></li>
            ))}
          </ul>
        </nav>

        <div className="prose support-body">
          <Section id="getting-started" title="Getting started">
            <p>
              Open <SiteLink to="/app">Terra Altera</SiteLink> and drop in any global alternate history
              map image (PNG, JPEG, WebP, or GIF) that uses our existing Earth’s coastlines — or pick
              one of the built-in CC0/public-domain example maps to test immediately.
            </p>
            <p>
              The importer runs in three steps: <strong>1 · Upload map</strong>,{' '}
              <strong>2 · Projection &amp; distort</strong> (automatic projection, central meridian,
              latitude crop, and Thin-Plate Spline rubber-sheet pins + 3D globe fit check), and{' '}
              <strong>3 · Detect &amp; edit polities</strong> (brush, flood-fill, eyedropper, source
              overlay, rename, recolor, merge, split pieces, and absorb). Once imported, your polities
              open in the Studio.
            </p>
            <p>
              The bar at the top (at the bottom on a phone) moves between <strong>Import Map</strong>,{' '}
              <strong>Edit Polities</strong> once you have a world, <strong>Studio</strong> for your own
              map, in two steps: <strong>Data</strong> and <strong>Style</strong>, and{' '}
              <strong>Earth</strong> for present-day country guides and World Bank maps.{' '}
              <strong>View</strong> and <strong>Export</strong> work in both Studio and Earth.
              Press <kbd>Escape</kbd> to close a panel; <em>Open panel</em> brings it back.
            </p>
            <p>
              Your work is saved in this browser automatically. The project menu beside the search
              box names, duplicates, and switches between saved projects. Undo and redo are{' '}
              <kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd>.
            </p>
          </Section>

          <Section id="exploring" title="Exploring and selecting regions">
            <ul>
              <li><strong>3D globe</strong> — drag to rotate, scroll to zoom. Set the rotation in turns per minute under <strong>View</strong>; zero holds it still.</li>
              <li><strong>2D map</strong> — drag to pan, scroll to zoom, and choose from 12 projections under <strong>View</strong>.</li>
              <li><strong>Detail</strong> (Studio → View, for present-day regions) — <em>National</em> shows 251 countries; <em>Subnational</em> shows 4,596 first-level subdivisions (states, provinces, oblasts, prefectures).</li>
              <li><strong>Hover</strong> shows a region’s values. In Earth it shows key figures, trends, and rankings for the country.</li>
              <li><strong>Click</strong> opens a country guide in Earth. In Studio it opens the region panel, where you can set a manual colour or add your own label/value fields.</li>
              <li><strong>Search</strong> matches a name, an ISO code, or an administrative code, and flies the globe to the result.</li>
              <li><strong>Layers</strong> — rivers, lakes, and a graticule, under <strong>View</strong>.</li>
            </ul>
          </Section>

          <Section id="importing" title="CSV and JSON import">
            <p>Open <strong>Studio → Data</strong> and choose <em>Import CSV or JSON</em>, or drop a file on the map. The importer expects the region in the first column:</p>
            <pre>{`code,value
USA,29298013000000
CAN,2242182000000
Japan,4204494000000`}</pre>
            <ul>
              <li>The first column matches an <strong>ISO 3166-1 alpha-3</strong> code (national), an <strong>ISO 3166-2</strong> code (subnational), an administrative code, or the region’s name.</li>
              <li>A column named <code>color</code>, <code>colour</code>, <code>fill</code>, or <code>hex</code> sets that region’s colour directly.</li>
              <li>Every other column becomes a data field you can colour by.</li>
              <li>Numbers may carry units: <code>$1.2T</code>, <code>18.4%</code>, <code>(3,200)</code>, and <code>42 million</code> all parse.</li>
            </ul>
            <p>
              Not sure which codes are accepted? <strong>Data → CSV templates</strong> downloads a
              template with every code the importer recognises — 251 national and 4,596
              subnational — one row each, with an empty column to fill in.
            </p>
            <p>
              JSON import takes either a plain object keyed by region, or a full exported
              workspace. <em>Download JSON project</em>, under <strong>Export</strong>, produces the latter, so an exported file loads
              straight back in.
            </p>
          </Section>

          <Section id="colouring" title="Colouring and scales">
            <p>
              Open <strong>Studio → Style</strong>. Numeric and repeated categorical fields are detected
              automatically after an import and appear in the field list with their own minimum
              and maximum.
            </p>
            <ul>
              <li><strong>Ramps</strong> — Blues, Viridis, Warm, Red ↔ Blue, Pink ↔ Green, Spectral, or a custom range where you pick the low, optional middle, and high colours.</li>
              <li><strong>Scales</strong> — linear, quantile, or logarithmic. Log treats zero and negative values as no data.</li>
              <li><strong>Clamps</strong> — set a minimum or maximum to stop one outlier flattening everything else. “Use the data extremes” resets them.</li>
              <li><strong>Categorical fields</strong> get one colour per category, each individually editable.</li>
              <li><strong>Manual colours win.</strong> A colour set on a region in the region panel always overrides the choropleth for that region.</li>
            </ul>
            <p>
              <strong>View</strong> sets the default land, water, and border colours. These
              are theme defaults, not data — they never change a value or a computed colour.
            </p>
          </Section>

          <Section id="timelines" title="Timelines">
            <p>A timeline is one wide CSV: the region down the first column, the year across the top row.</p>
            <pre>{`GDP (current US$),2020,2021,2022
USA,21375281000000,23725645000000,26054614000000
CHN,14687744000000,17820460000000,17881782000000`}</pre>
            <ul>
              <li>The top-left cell names the series. Row-identifying headers such as <code>Country Code</code> are ignored.</li>
              <li>Any CSV whose header row is mostly four-digit years is detected as a timeline automatically.</li>
              <li>Playback runs at a <strong>seconds-per-frame</strong> you set. Scrub with the slider at any time.</li>
              <li><strong>Lock colour scale</strong> (on by default) fits the ramp to every year at once, so a frame change shows the data moving rather than the legend rescaling underneath it.</li>
              <li><strong>Show numbers</strong> prints each region’s value on the map, in full with thousands separators or shortened to <code>18.3T</code>. Overlapping labels are dropped largest-value-first.</li>
              <li>The tooltip shows the value for the year you are looking at, with the latest available observation listed separately.</li>
            </ul>
          </Section>

          <Section id="exporting" title="Exporting">
            <p>Open <strong>Export</strong>.</p>
            <ul>
              <li><strong>PNG</strong> and <strong>JPEG</strong> capture the current view at 1×, 2×, or 3× the on-screen resolution.</li>
              <li><strong>GIF</strong> and <strong>WebM</strong> animate a loaded timeline, one frame per year, at the timeline’s own seconds-per-frame. Progress is shown and the export can be cancelled.</li>
              <li>The colour scale and the year stamp are optional. Value labels are drawn exactly as they appear on screen.</li>
              <li>Standard image exports carry the Terra Cognita mark in the top-right corner.</li>
            </ul>
            <p>The same panel downloads the data itself, as a JSON project or a CSV, and an imported world’s borders as GeoJSON. On the 2D map it also offers a <strong>Pixel map</strong>: the whole world in solid colours with crisp edges.</p>
          </Section>

          <Section id="sharing" title="View-only sharing">
            <p>
              <em>Copy shareable link</em> saves a copy of the map on our server and copies a
              short link to it. The copy holds your imported world and its data, colours, scales, projection, area
              of focus, timeline, and current year.
            </p>
            <p>
              Switch on <strong>View only</strong> before copying and the recipient gets an
              exploring-but-not-editing version: they can rotate, search, select regions, run the
              timeline, and switch views, but data, colours, scales, and appearance are locked.
              A <em>Make an editable copy</em> button turns it back into a normal, independent
              workspace on their machine.
            </p>
            <p className="callout">
              Anyone with the link can open the map and read its data, and view-only does not change
              that: it hides controls, and the recipient can choose <strong>Make an editable
              copy</strong>. There is no way to delete a shared map early. It is deleted after at
              least a year without being opened. Do not share anything confidential this way.
            </p>
            <p>
              Links made before December 2026 carried the whole map in the address. They no longer
              open, so copy a new link from your project. To send a map without saving it on the
              server, use a JSON project instead.
            </p>
          </Section>

          <Section id="mobile" title="Mobile use">
            <ul>
              <li>On a phone the toolbar collapses into a compact app bar with bottom navigation; panels open as bottom sheets.</li>
              <li>Rotating the device re-measures the map, globe, labels, and legend without a reload.</li>
              <li>The 3D globe needs WebGL. If it is unavailable the app falls back to the 2D map automatically.</li>
              <li>Large subnational datasets are heavy on older phones — National detail is noticeably lighter.</li>
            </ul>
          </Section>

          <Section id="offline" title="Offline use">
            <p>
              Terra Altera can be built as a single self-contained HTML file with the geography,
              fonts, styles, and code embedded. Opening it makes no network requests at all — it
              works on a plane, on an air-gapped machine, or from a USB stick.
            </p>
            <p>
              The offline file always opens directly in the workspace; the public pages are part
              of the hosted site only.
            </p>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting">
            <dl className="faq">
              <dt>My CSV imported but some rows were “not found”.</dt>
              <dd>The first column did not match a code or a name. Download a CSV template from <strong>Data</strong> and compare spellings — it lists every accepted code.</dd>

              <dt>Everything is grey.</dt>
              <dd>No field is selected, or the selected field has no numeric values. Open <strong>Style</strong> and pick a field. Regions with no value use the “no data” colour shown in the legend.</dd>

              <dt>One country is dark and everything else is pale.</dt>
              <dd>An outlier is stretching the scale. Set a maximum clamp, or switch the scale to quantile or log.</dd>

              <dt>The globe will not appear.</dt>
              <dd>WebGL is unavailable or disabled. The app switches to the 2D map on its own; every feature except the 3D view still works.</dd>

              <dt>A shared link will not open.</dt>
              <dd>Check that the whole link was copied. A shared map is deleted after a year without being opened, and links made before December 2026 no longer work. Ask the sender for a new one.</dd>

              <dt>My work disappeared.</dt>
              <dd>State is kept in this browser’s local storage for this site. Private windows, cleared site data, and a different browser or device all start empty. Export JSON for anything you want to keep.</dd>
            </dl>
          </Section>

          <Section id="feedback" title="Bug reports and feature requests">
            {!!CONTACT_LINKS.length && <p>
              Bug reports are welcome, especially with the dataset that triggered them. The
              contact links live on the <SiteLink to="/about">About page</SiteLink>.
            </p>}
            <p>Useful things to include in a report:</p>
            <ul>
              <li>What you expected and what happened instead.</li>
              <li>2D or 3D, National or Subnational.</li>
              <li>Browser and device.</li>
              <li>A share link or an exported JSON file that reproduces it.</li>
            </ul>
          </Section>
        </div>
      </div>
    </SitePage>
  );
}
