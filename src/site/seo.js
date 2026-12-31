// The title and description of each public page, for the browser tab, search
// results and shared links. Search results cut titles off after about 60
// characters and descriptions after about 155. scripts/seo.mjs puts them in the
// hosted pages and lists the same pages in the sitemap.
export const APP_NAME = 'Terra Altera';
export const ORIGIN = 'https://terraaltera.magnaopera.cc';

export const PAGE_META = {
  '/': {
    title: 'Terra Altera: put alternate history maps on a globe',
    description: 'Turn a picture of an alternate history map into a world you can spin. Upload a flat map, edit its countries and borders, and see it in 2D and 3D. Free.'
  },
  '/about': {
    title: 'About Terra Altera, the alternate history map app',
    description: 'Why Terra Altera exists, who makes it, and where its geography comes from. A free app for alternate history maps by Magna Opera.'
  },
  '/support': {
    title: 'Terra Altera help: importing and editing maps',
    description: 'How to import an alternate history map, match its projection, adjust its borders and edit its countries in Terra Altera, with answers to common problems.'
  }
};
