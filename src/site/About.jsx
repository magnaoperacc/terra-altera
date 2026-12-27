import { ParentBrand } from './Brand.jsx';
import { SitePage } from './SiteChrome.jsx';
import { CONTACT_LINKS } from './contact.js';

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

        {!!CONTACT_LINKS.length && <>
          <h2>Elsewhere</h2>
          <ul className="link-list">
            {CONTACT_LINKS.map((link) => (
              <li key={link.label}>
                <span className="cu-label">{link.label}</span>
                <a href={link.href} target="_blank" rel="noreferrer">{link.href}</a>
              </li>
            ))}
          </ul>
        </>}
      </div>
    </SitePage>
  );
}
