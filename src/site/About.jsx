import { ParentBrand } from './Brand.jsx';
import { SitePage } from './SiteChrome.jsx';

// Replace the `href` values below with real accounts. They are intentionally
// left as placeholders rather than guesses — a wrong profile link is worse than
// an obviously unfinished one.
const LINKS = [
  { label: 'GitHub', href: '', hint: 'github.com/…' },
  { label: 'LinkedIn', href: '', hint: 'linkedin.com/in/…' },
  { label: 'Bluesky', href: '', hint: '….bsky.social' },
  { label: 'X / Twitter', href: '', hint: 'x.com/…' },
  { label: 'Email', href: '', hint: 'you@example.com' }
];

export default function About({ path }) {
  return (
    <SitePage
      path={path}
      title="About Terra Altera"
      lead="A Terra Cognita fork built for importing, distorting, and editing alternate history world maps."
    >
      <div className="site-shell prose">
        <ParentBrand original />
        <p>
          Terra Altera is a specialized fork of <strong>Terra Cognita</strong> made for worldbuilders
          and alternate history cartographers. Upload any global alternate history map that shares our
          existing Earth’s coastlines, and Terra Altera reverse-engineers its projection, lets you
          rubber-sheet borders into exact alignment, detects polities automatically, and gives you
          direct map editing tools before opening the result in Terra Cognita’s interactive 2D and 3D studio.
        </p>
        <p>
          Terra Altera is part of{' '}
          <span>Magna Opera</span>,
          where we build focused tools for exploring geography, data, and alternate worlds.
        </p>

        <h2>How it is built</h2>
        <p>
          Everything runs in your browser. Maps and data you import stay on your machine — there is
          no account, no server, and no external upload. Earth reference coastlines come from{' '}
          <a href="https://www.naturalearthdata.com" target="_blank" rel="noreferrer">Natural Earth</a>,
          which is in the public domain.
        </p>

        <h2>Elsewhere</h2>
        <ul className="link-list">
          {LINKS.map((link) => (
            <li key={link.label}>
              <span className="cu-label">{link.label}</span>
              {link.href
                ? <a href={link.href} target="_blank" rel="noreferrer">{link.href}</a>
                : <span className="dim" data-placeholder="true">Add a link ({link.hint})</span>}
            </li>
          ))}
        </ul>
        <p className="dim small">
          These are placeholders in the source. They are not live accounts yet.
        </p>
      </div>
    </SitePage>
  );
}
