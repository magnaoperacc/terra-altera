# Terra Altera change log

What changed in Terra Altera, newest first. Dates are Las Vegas time. Entries before December 28, 2026 were written afterwards from the project's commit history.

The Magna Opera website has [its own change log](https://magnaopera.cc/changelog).

## January 1, 2027

### Added

- Copy buttons sit on sample CSV blocks, the offline build command, admin configuration JSON, and a share link that could not be copied automatically. Each copies the exact text shown.

## December 31, 2026

### Added

- Each public page has its own title, description and address for search results and shared links, and its text can be read before the app loads. There is a sitemap and a robots.txt.

### Fixed

- An address that does not exist now says so to search engines. It still opens the app.

## December 29, 2026

### Added

- **Your worlds.** Every map you import is now a world of its own, and one list shows them all with a picture of each. Before, a project held one map, and importing a second replaced the first.
- **Drafts.** An import you leave halfway waits on the list, and so do border changes you have not applied. Before, both were lost.
- Deleted worlds can be restored for 30 days.
- The bar beside the name now says whether your work is saved.
- **Replace map picture** swaps the picture of a world you already have. It warns you first about what goes with the old one, and undo brings it back.
- **Save as a world** keeps a World Bank map from Earth.

### Changed

- Your projects have been moved to the new list. A project that held separate work in Earth and Studio became two worlds. The old copies are kept for 30 days.
- A world has one name. It is also the title on its links, pictures and files.
- The tabs are now Borders, Data, Style and Export.
- Opening a project file or an editable link adds a world. It no longer replaces what you have open.
- Light or dark is one choice for the whole app. Opening another project or a shared map no longer changes it.

### Fixed

- Changing borders no longer removes the values, colours and timeline you had added.
- The same world open in two tabs no longer overwrites itself. You can load the newer version or keep yours as a copy.
- An error screen no longer offers to clear your saved work.

## December 28, 2026

### Added

- **Provinces tool.** Move whole present-day provinces from one country to another, one at a time or many together. They keep their real borders.
- Collect several provinces first, then assign them together or make a new country from them.

### Changed

- **The map editor was rebuilt.** The map is sharp at every zoom level, real coastlines are drawn on top, and the side panel is in a clearer order.
- **Share links are now short.** Copying a link saves a copy of the map on our server. A map is deleted after at least a year without being opened.
- Shared maps now include your imported world. Before, links left it out.
- **Old share links no longer open.** Links made before this change held the whole map in the address. The app tells you when you open one. Copy a new link from your project instead.
- View-only maps no longer replace your own project.
- The website, welcome card and Support page now say clearly when a map is saved on our server. The welcome card used to say that nothing leaves your browser. That is not true for maps you share.
- The Support page now covers importing a picture, lining it up, editing, area of focus and the interactive HTML file. It also says correctly what a view-only link locks.

### Security

- Saving maps now has daily limits, for each visitor and for everyone together, and a limit on the total stored. The app tells you when one is reached. Maps already saved still open. To count them, a visitor's address is kept until the next day.
- The site now sends security headers that block outside scripts and stop other websites from putting the app in a frame.
- CSV files you download can no longer run formulas from someone else's map when opened in a spreadsheet.

### Fixed

- Editing tools now act exactly where you point. Before, they could be slightly off.
- An area of focus drawn from outside the edge of a curved map no longer jumps to another part of the world.

## December 27, 2026

### Added

- Paste a map picture from the clipboard.
- **Auto-distort** bends a picture to fit Earth's coastlines and borders for you.
- Border smoothing you can turn on, off, or adjust.
- Give any country its exact present-day borders from Natural Earth.
- Fill in land that was cut off near the poles.
- Download a map as one interactive HTML file that cannot be edited.
- A pixel map export that keeps your colors.
- Every dropdown has a search box.
- The first step shows your saved world, so you can open, edit or clear it.
- A homepage example that plays by itself and shows the real import steps.
- A Terra Altera logo, with a globe and pen nib, and a preview image for shared links.
- The MIT License.

### Changed

- Coastlines and natural borders follow detailed Natural Earth data.
- The app layout matches the cleaned-up Terra Cognita: each control has one place, and panels no longer cover each other.
- The app is hosted on Cloudflare at terraaltera.magnaopera.cc and links to magnaopera.cc.

### Fixed

- Countries drawn in several shades of one color, and countries made of islands, are now found correctly.
- Small countries and island countries with drawn borders are no longer lost.
- Narrow areas such as the Wakhan Corridor and Alsace-Lorraine keep their shape.
- Countries of the same color with a border between them are kept apart.
- Gaps between countries and the ocean are gone, and separated areas such as East Prussia have smooth borders.
- An old map no longer appears when you upload a new one, and the app no longer freezes at the start.
- The logo and Home link work from every screen.

## December 26, 2026

**Terra Altera begins**, as a separate app built from Terra Cognita.

### Added

- Upload a picture of an alternate history map. The app works out which of 12 projections it was drawn in.
- Pull pins to bend the picture until it fits Earth.
- Bend one area at a time with a region box. Press Esc to leave it.
- Countries are found automatically from the colors and borders in the picture.
- Fix the result with a brush, fill, box, lasso, merge, split and rename.
- See the world on a globe or a 2D map, and export it as GeoJSON.
- Zoom at any time, and use the usual keyboard shortcuts.
- A Terra Altera homepage.

### Changed

- Finding countries was rebuilt to read the picture pixel by pixel. It follows drawn borders and no longer mixes land with ocean.
- Colonies are recognized as part of the country that holds them.

## Before Terra Altera

Terra Altera's code started as a copy of Terra Cognita, so its history includes this earlier work. The History tab described here was removed before Terra Altera began.

### December 26, 2026

- Added country guides, World Bank indicators and rankings to Explore.
- Removed the History tab, the border importer and the border data that came with it. Projects saved in History open in Explore or Create and keep your data.

### October 17, 2026

- Historical years loaded much faster, without freezing the page. Each year's file shrank from about 31 MB to 0.4 MB.
- Fixed a security hole that let a specially written address reach the border importer without signing in.
- Sign-in limits can count each visitor separately when the server is behind a proxy.
- Fixed one country covering the whole 2D map.
- Fixed the color scale in the homepage example.
- Fixed border names, error messages and smoothing where borders meet.

### September 25, 2026

- Added an Admin area with feature switches, content releases and a tool for importing historical borders.
- Added World Bank data and separate areas of the app for different tasks.
- The History tab showed only borders that had been imported and published.
- Imported borders were smoothed, and coastlines from the source map were removed.
- Publishing imported borders became simpler.
- Moved the light and dark switch to the top right.

### September 5, 2026

- The first saved version of Terra Cognita, then called Carta Datum. See the [Terra Cognita change log](https://github.com/magnaoperacc/terra-cognita/blob/main/CHANGELOG.md).
