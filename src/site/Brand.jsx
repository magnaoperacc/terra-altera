import markLight from '../assets/logo-mark-light.svg';
import markDark from '../assets/logo-mark-dark.svg';

// ---------------------------------------------------------------------------
// The approved Coordinate Globe identity.
//
// Both variants are always in the DOM and swapped in CSS rather than picked in
// JavaScript: the theme is resolved by `data-theme` / prefers-color-scheme
// before React runs, so a CSS swap cannot flash the wrong mark on first paint.
// The horizontal lockup already carries the CURIOUS UTILITIES endorsement, so
// nothing else should repeat it beside the logo.
// ---------------------------------------------------------------------------

// Sizing lives in CSS, and the wordmark is real text.
//
// It used to be the supplied horizontal SVG, whose wordmark is a `<text>`
// element naming Geist. An SVG loaded through `<img>` is an isolated document
// with no access to this page's `@font-face` rules, so that text always fell
// back to a system face — which is why the logo never quite matched the
// interface beside it and never scaled with it. Composing the approved mark
// with HTML text gives the same lockup in the actual brand font, at a size
// driven by the same `clamp()`ed rem tokens as every control around it.

/** Standalone mark, for compact contexts. */
export function BrandMark({ className = '', alt = '' }) {
  return (
    <span className={`brand-art brand-art-mark ${className}`}>
      <img className="brand-light" src={markLight} alt={alt} />
      <img className="brand-dark" src={markDark} alt={alt} />
    </span>
  );
}

/** Horizontal lockup: the mark, the wordmark, and the Curious Utilities endorsement. */
export function BrandLockup({ className = '', title = 'Carta Datum' }) {
  return (
    <span className={`brand-art brand-art-lockup ${className}`}>
      <img className="brand-light" src={markLight} alt="" />
      <img className="brand-dark" src={markDark} alt="" />
      <span className="brand-words">
        <span className="brand-word">{title}</span>
        <span className="brand-endorse">Curious Utilities</span>
      </span>
    </span>
  );
}

/**
 * The lockup, collapsing to the standalone mark once the viewport is too narrow
 * for the wordmark to sit beside the controls without crowding them. Only one
 * of the two is ever displayed, and `display: none` content is not announced,
 * so the mark carries the accessible name in the compact case and the real
 * wordmark carries it in the wide one.
 */
export function ResponsiveBrand({ className = '' }) {
  return (
    <span className={`brand-responsive ${className}`}>
      <BrandLockup className="brand-wide" />
      <BrandMark className="brand-narrow" alt="Carta Datum, a Curious Utilities project" />
    </span>
  );
}
