import { SitePage, CURIOUS_UTILITIES_URL } from './SiteChrome.jsx';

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
      title="About Carta Datum"
      lead="A passion project about geography, data, and looking at the world properly."
    >
      <div className="site-shell prose">
        <p>
          Carta Datum is my passion project. I’m obsessed with geography and data, and I
          wasn’t able to find a tool that brought together the flexibility, visual quality,
          and ease of exploration I wanted—so I started building one.
        </p>
        <p>
          Carta Datum is for anyone who wants to understand the world spatially. It combines
          interactive 3D and 2D maps, custom datasets, choropleths, timelines, and shareable
          exports in one browser-based workspace.
        </p>
        <p>
          Carta Datum is part of{' '}
          <a href={CURIOUS_UTILITIES_URL} target="_blank" rel="noreferrer">Curious Utilities</a>,
          where I make other focused tools for exploring data and answering interesting
          questions.
        </p>

        <h2>How it is built</h2>
        <p>
          Everything runs in your browser. Data you import stays on your machine — there is
          no account, no server, and no upload. Geography comes from{' '}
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
