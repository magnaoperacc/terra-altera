import { useEffect } from 'react';
import { SitePage, SiteLink } from './SiteChrome.jsx';
import { CONTACT_LINKS } from './contact.js';
import { CopyableBlock } from '../ui/common/CopyButton.jsx';

const CSV_EXAMPLE = `code,value
USA,29298013000000
CAN,2242182000000
Japan,4204494000000`;

const TIMELINE_EXAMPLE = `GDP (current US$),2020,2021,2022
USA,21375281000000,23725645000000,26054614000000
CHN,14687744000000,17820460000000,17881782000000`;

const OFFLINE_BUILD = 'npm run build:offline';

const SECTIONS = [
  ['getting-started', 'Getting started'],
  ['picture', 'Importing a map picture'],
  ['aligning', 'Lining the picture up with Earth'],
  ['editing', 'Editing polities'],
  ['exploring', 'Exploring and selecting regions'],
  ['importing', 'CSV and JSON import'],
  ['colouring', 'Colouring and scales'],
  ['timelines', 'Timelines'],
  ['focus', 'Area of focus'],
  ['exporting', 'Exporting'],
  ['sharing', 'Share links and view-only'],
  ['mobile', 'Mobile use'],
  ['offline', 'Offline use'],
  ['troubleshooting', 'Troubleshooting'],
  // There is nowhere to send a report until contact.js lists somewhere.
  ...(CONTACT_LINKS.length ? [['feedback', 'Bug reports and feature requests']] : [])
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
  // The browser looks for #section before React has drawn it, so a link
  // straight to a section has to be followed once the page exists.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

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
              Open <SiteLink to="/app">Terra Altera</SiteLink> and give it a picture of an alternate
              history world map. It works out how the map was drawn, lines it up with Earth, and turns
              each country, or <strong>polity</strong>, into something you can edit. There is nothing to
              install and no account to create.
            </p>
            <p>There are three steps, and then your world opens:</p>
            <ol>
              <li><strong>Upload map</strong>: <a href="#picture">choose or paste a picture</a>.</li>
              <li><strong>Projection &amp; distort</strong>: <a href="#aligning">check that it lines up</a> with Earth’s coastlines.</li>
              <li><strong>Detect &amp; edit polities</strong>: <a href="#editing">fix names, colours, and borders</a>.</li>
            </ol>
            <p>
              Inside a world, the bar at the top (at the bottom on a phone) opens <strong>Borders</strong>,{' '}
              <strong>Data</strong>, <strong>Style</strong>, and <strong>Export</strong>. Choose one again, or press{' '}
              <kbd>Escape</kbd>, to close it. Undo and redo are <kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd>.
            </p>
            <p>
              <strong>Earth</strong>, on the list of worlds, is for looking around the present day: country
              guides and World Bank maps. <strong>Save as a world</strong> keeps what you see there as a world of your own.
            </p>
          </Section>

          <Section id="worlds" title="Your worlds">
            <p>
              Each picture you import is a world of its own, with its own borders, data, colours, and
              timeline. <strong>Your worlds</strong> lists them all. A world has one name, which is also the
              title on its links, pictures, and files. Click the name to change it.
            </p>
            <ul>
              <li>Everything is saved as you work. The words beside the name say so, and say when it could not be saved.</li>
              <li>An import you leave halfway stays on the list as a <strong>Draft</strong>. Border changes you have not applied wait too.</li>
              <li>The <strong>⋯</strong> menu renames, duplicates, downloads, or deletes a world. A deleted world stays under <strong>Recently deleted</strong> for 30 days.</li>
              <li>Opening a project file or an editable link always adds a world. It never replaces the one you have open.</li>
              <li>Worlds are kept in this browser only. Clearing its site data removes them, so <strong>Download</strong> a project file of anything you could not bear to lose.</li>
            </ul>
            <p>
              Your picture is read in your browser. A copy of a world goes to our server only when
              you <a href="#sharing">copy a share link</a>.
            </p>
          </Section>

          <Section id="picture" title="Importing a map picture">
            <p>
              Drop a PNG, JPEG, WebP, or GIF on the page, click to browse, or paste it
              with <kbd>Ctrl+V</kbd> or <kbd>⌘V</kbd>. Some browsers also show a <strong>Paste map from
              clipboard</strong> button. To try the app without a map of your own, pick one of the examples.
            </p>
            <ul>
              <li>The picture must show the whole world with Earth’s real coastlines. Invented continents will not line up.</li>
              <li>Flat colours, text labels, a cropped Antarctica, a map centred somewhere other than Greenwich, and a map inside a larger poster can all work.</li>
              <li>No picture? <strong>Start from today’s borders</strong>, or open a project file or CSV.</li>
            </ul>
          </Section>

          <Section id="aligning" title="Lining the picture up with Earth">
            <p>
              The app compares the picture with 12 map projections and picks the best match. Earth’s
              coastlines are drawn on top so you can check. If the match is wrong, choose one of
              the <strong>Runner-ups</strong> or set the projection yourself.
            </p>
            <ul>
              <li><strong>Auto-distort</strong> bends the picture to fit Earth’s borders for you. It is in the toolbar and the side panel.</li>
              <li><strong>Pin &amp; Distort</strong> (<kbd>1</kbd>) lets you pull a point on the picture to where it belongs. <strong>Drop 5×3 mesh</strong> adds a grid of them.</li>
              <li><strong>Region Box</strong> (<kbd>2</kbd>) limits the change to one area. Drag a box, then move its pins or auto-distort inside it. <kbd>Esc</kbd> leaves the box.</li>
              <li><strong>Crop &amp; Frame</strong> (<kbd>3</kbd>) cuts away a frame, legend, or poster around the map.</li>
              <li><strong>3D Globe Check</strong> (<kbd>4</kbd>) shows the result on a globe.</li>
            </ul>
            <p>Choose <strong>Detect polities</strong> when it lines up.</p>
          </Section>

          <Section id="editing" title="Editing polities">
            <p>
              Click a polity on the map or in the list to select it. Change its name, code, colour, and
              notes in the side panel. Every tool has a key:
            </p>
            <ul>
              <li><strong>Select</strong> (<kbd>V</kbd>): choose a polity. Drag to pan and scroll to zoom.</li>
              <li><strong>Provinces</strong> (<kbd>P</kbd>): move whole present-day provinces. Choose a polity under <strong>Assign to</strong>, then click a province or drag across several. Shift-click collects them first, so you can assign them together or make a new polity from them.</li>
              <li><strong>Brush</strong> (<kbd>B</kbd>): paint land. <kbd>[</kbd> and <kbd>]</kbd> change the size. Painting stays on land.</li>
              <li><strong>Box</strong> (<kbd>R</kbd>) and <strong>Lasso</strong> (<kbd>L</kbd>): draw around the land to assign.</li>
              <li><strong>Fill</strong> (<kbd>G</kbd>): give a whole connected area to the chosen polity.</li>
              <li><strong>Pick</strong> (<kbd>I</kbd>): choose a polity by clicking it, then go back to the last tool.</li>
            </ul>
            <p>
              Provinces moved whole keep their real borders on the finished map. About 500 very small provinces,
              less than roughly 14 km across, cannot be moved on their own.
            </p>
            <p>
              Hold <kbd>Space</kbd> and drag to pan with any tool, press <kbd>+</kbd>, <kbd>−</kbd>,
              or <kbd>0</kbd> to zoom, and <kbd>Ctrl+Z</kbd> or <kbd>Ctrl+Y</kbd> (<kbd>⌘</kbd> on a Mac) to undo or
              redo. The <strong>Original map</strong> slider shows your picture on top so you can compare.
            </p>
            <h3>Joining and splitting</h3>
            <ul>
              <li><strong>Merge into…</strong> joins the selected polity to another. To join several, tick them in the list and choose <strong>Merge</strong>.</li>
              <li><strong>Split pieces</strong> makes each separate territory its own polity.</li>
              <li><strong>Absorb</strong> removes a polity and gives its land to its neighbours. Use it for specks left by text.</li>
            </ul>
            <h3>Map settings</h3>
            <ul>
              <li><strong>Border smoothing</strong>: gentle, medium, strong, or off.</li>
              <li><strong>Fill cut-off north &amp; south land</strong>: extends colours to the poles when the picture was cropped.</li>
              <li><strong>Natural Earth borders</strong>: gives a polity the exact present-day borders of a country.</li>
              <li><strong>Re-run automatic detection</strong>: change how similar colours are joined and how small a territory can be, then detect again. This replaces the edits you have made.</li>
            </ul>
            <p>
              Choose <strong>Finish</strong> when you are done. <strong>Borders</strong> brings you back to a finished
              world, where <strong>Apply borders</strong> keeps your changes. Values, colours, and the timeline stay with
              their polities.
            </p>
            <p>
              <strong>Replace map picture</strong> starts the borders again from another picture. The region values,
              timeline, and styling go with the old polities, so for a second map import a new world instead.
            </p>
          </Section>

          <Section id="exploring" title="Exploring and selecting regions">
            <ul>
              <li><strong>3D globe</strong> — drag to rotate, scroll to zoom. Set the rotation in turns per minute under <strong>View</strong>; zero holds it still.</li>
              <li><strong>2D map</strong> — drag to pan, scroll to zoom, and choose from 12 projections under <strong>View</strong>.</li>
              <li><strong>Detail</strong> (View, for present-day regions) — <em>National</em> shows 251 countries; <em>Subnational</em> shows 4,596 first-level subdivisions (states, provinces, oblasts, prefectures).</li>
              <li><strong>Hover</strong> shows a region’s values. In Earth it shows key figures, trends, and rankings for the country.</li>
              <li><strong>Click</strong> opens a country guide in Earth. In a world it opens the region panel, where you can set a manual colour or add your own label/value fields.</li>
              <li><strong>Search</strong> matches a name, an ISO code, or an administrative code, and flies the globe to the result.</li>
              <li><strong>Layers</strong> — rivers, lakes, and a graticule, under <strong>View</strong>.</li>
            </ul>
          </Section>

          <Section id="importing" title="CSV and JSON import">
            <p>Open <strong>Data</strong> and choose <em>Import CSV or JSON</em>, or drop a file on the map. The importer expects the region in the first column:</p>
            <CopyableBlock text={CSV_EXAMPLE}><pre>{CSV_EXAMPLE}</pre></CopyableBlock>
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
              JSON import takes either a plain object keyed by region, which is added to this world, or a
              project file, which opens as a world of its own. <em>Download project file</em>, under{' '}
              <strong>Export</strong>, makes one.
            </p>
          </Section>

          <Section id="colouring" title="Colouring and scales">
            <p>
              Open <strong>Style</strong>. Numeric and repeated categorical fields are detected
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
            <CopyableBlock text={TIMELINE_EXAMPLE}><pre>{TIMELINE_EXAMPLE}</pre></CopyableBlock>
            <ul>
              <li>The top-left cell names the series. Row-identifying headers such as <code>Country Code</code> are ignored.</li>
              <li>Any CSV whose header row is mostly four-digit years is detected as a timeline automatically.</li>
              <li>Playback runs at a <strong>seconds-per-frame</strong> you set. Scrub with the slider at any time.</li>
              <li><strong>Lock colour scale</strong> (on by default) fits the ramp to every year at once, so a frame change shows the data moving rather than the legend rescaling underneath it.</li>
              <li><strong>Show numbers</strong> prints each region’s value on the map, in full with thousands separators or shortened to <code>18.3T</code>. Overlapping labels are dropped largest-value-first.</li>
              <li>The tooltip shows the value for the year you are looking at, with the latest available observation listed separately.</li>
            </ul>
          </Section>

          <Section id="focus" title="Area of focus">
            <p>
              A focus outlines one area, dims everything around it, and moves the view to fit. It never
              changes the data. Focus on a region from its panel, or choose <strong>View → Draw an
              area</strong> and drag on the 2D map. The bar over the map refits, changes, or clears it.
            </p>
          </Section>

          <Section id="exporting" title="Exporting">
            <p>Open <strong>Export</strong>.</p>
            <ul>
              <li><strong>PNG</strong> and <strong>JPEG</strong> capture the current view at 1×, 2×, or 3× the on-screen resolution.</li>
              <li><strong>GIF</strong> and <strong>WebM</strong> animate a loaded timeline, one frame per year, at the timeline’s own seconds-per-frame. Progress is shown and the export can be cancelled.</li>
              <li>The colour scale and the year stamp are optional. Value labels are drawn exactly as they appear on screen.</li>
              <li>Standard image exports carry the Terra Cognita mark in the top-right corner.</li>
            </ul>
            <p>
              <strong>Download standalone interactive HTML</strong> saves the current map as one file that
              opens in a browser without a connection. Whoever opens it can switch between the globe and
              the 2D map, search, and look at regions, but cannot edit. Anyone who has the file can read
              the data in it.
            </p>
            <p>The same panel downloads the data itself, as a project file or a CSV, and an imported world’s borders as GeoJSON. On the 2D map it also offers a <strong>Pixel map</strong>: the whole world in solid colours with crisp edges.</p>
          </Section>

          <Section id="sharing" title="Share links and view-only">
            <p>
              <em>Copy shareable link</em> saves a copy of the map on our server and copies a
              short link to it. The copy holds your imported world and its data, colours, scales, projection, area
              of focus, timeline, and current year. The original picture is not included.
            </p>
            <p>
              A link is a copy. Changes you make later do not reach people who already have it, so copy
              a new link to send them.
            </p>
            <p>
              Switch on <strong>View only</strong> before copying to hide the editing controls. The
              recipient can explore, search, select regions, and play the timeline, but cannot edit the
              world, the data, or the colour scale. They can still change the projection, layers, and
              land, water, and border colours for themselves. <em>Make an editable copy</em> turns the map
              into a world of their own.
            </p>
            <p className="callout">
              Anyone with the link can open the map and read its data, and view-only does not change
              that: it hides controls, and the recipient can choose <strong>Make an editable
              copy</strong>. There is no way to delete a shared map early. It is deleted after at
              least a year without being opened. Do not share anything confidential this way.
            </p>
            <p>
              Links made before December 2026 carried the whole map in the address. They no longer
              open, so copy a new link from your world. To send a map without saving it on the
              server, use a project file or an interactive HTML file instead.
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
              The hosted app needs a connection to load. To look at a map without one,
              use <strong>Download standalone interactive HTML</strong> under <a href="#exporting">Export</a>. Keep
              a project file too if you want to carry on editing later.
            </p>
            <p>
              Developers with the source code can build the whole workspace as one HTML file that works
              without a connection:
            </p>
            <CopyableBlock text={OFFLINE_BUILD}><pre>{OFFLINE_BUILD}</pre></CopyableBlock>
            <p>It cannot make or open share links.</p>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting">
            <dl className="faq">
              <dt>The coastlines do not match my picture.</dt>
              <dd>Try a runner-up projection, then crop away any frame or legend. Use <strong>Auto-distort</strong>, and a region box for one stubborn area.</dd>

              <dt>Two countries came out as one, or one came out as several.</dt>
              <dd>Open <strong>Re-run automatic detection</strong> and change the colour merge sensitivity. You can also use <strong>Split pieces</strong> or <strong>Merge into…</strong> to fix one by hand.</dd>

              <dt>My CSV imported but some rows were “not found”.</dt>
              <dd>The first column did not match a code or a name. Download a CSV template from <strong>Data</strong> and compare spellings — it lists every accepted code.</dd>

              <dt>Everything is grey.</dt>
              <dd>No field is selected, or the selected field has no numeric values. Open <strong>Style</strong> and pick a field. Regions with no value use the “no data” colour shown in the legend.</dd>

              <dt>One country is dark and everything else is pale.</dt>
              <dd>An outlier is stretching the scale. Set a maximum clamp, or switch the scale to quantile or log.</dd>

              <dt>The globe will not appear.</dt>
              <dd>WebGL is unavailable or disabled. The app switches to the 2D map on its own; every feature except the 3D view still works.</dd>

              <dt>A shared link will not open.</dt>
              <dd>Check that the whole link was copied. A shared map is deleted after at least a year without being opened, and links made before December 2026 no longer work. Ask the sender for a new one.</dd>

              <dt>The app will not make a share link.</dt>
              <dd>Check your connection. If the app says the map is too large, send a project file instead. If it says too many links were made, wait a minute and try again. If it says no more links can be saved today, try again tomorrow or send a project file.</dd>

              <dt>My work disappeared.</dt>
              <dd>Look under <strong>Recently deleted</strong> on the list of worlds first. Worlds are kept in this browser, so private windows, cleared site data, and a different browser or device all start empty. Open a project file to bring one back.</dd>
            </dl>
          </Section>

          {!!CONTACT_LINKS.length && <Section id="feedback" title="Bug reports and feature requests">
            <p>
              Bug reports are welcome, especially with the dataset that triggered them. The
              contact links live on the <SiteLink to="/about">About page</SiteLink>.
            </p>
            <p>Useful things to include in a report:</p>
            <ul>
              <li>What you expected and what happened instead.</li>
              <li>2D or 3D, National or Subnational.</li>
              <li>Browser and device.</li>
              <li>A share link or an exported JSON file that reproduces it.</li>
            </ul>
          </Section>}
        </div>
      </div>
    </SitePage>
  );
}
