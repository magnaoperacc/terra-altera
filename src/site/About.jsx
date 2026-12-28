import { MagnaOperaLink, ParentBrand } from './Brand.jsx';
import { SitePage } from './SiteChrome.jsx';
import { CONTACT_LINKS } from './contact.js';

export default function About({ path }) {
  return (
    <SitePage
      path={path}
      title="About Terra Altera"
      lead="A passion project about geography, alternate history, and worlds that never were."
    >
      <div className="site-shell prose">
        <ParentBrand />
        <p>
          Terra Altera is a spin-off of my passion project,{' '}
          <a href="https://terracognita.magnaopera.cc/" target="_blank" rel="noreferrer">Terra Cognita</a>.
          Alternate history maps are usually flat pictures, and I wanted to be able to spin them,
          edit them, and explore them like the real world—so I started building a way to do it.
        </p>
        <p>
          Terra Altera is for worldbuilders, alternate history fans, and anyone with a map of a
          world that never was. It combines automatic projection detection, border alignment,
          territory editing, and interactive 3D and 2D maps in one browser-based workspace.
        </p>
        <p>
          Terra Altera is part of{' '}
          <MagnaOperaLink>Magna Opera</MagnaOperaLink>,
          where I make other focused tools for exploring data and answering interesting
          questions.
        </p>

        <h2>How it is built</h2>
        <p>
          Everything runs in your browser. Maps and data you import stay on your machine, and there is
          no account. A map is <a href="/support#sharing">saved on the server</a> only when you copy a
          share link to it. Earth’s coastlines come from{' '}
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
