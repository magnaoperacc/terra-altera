// The only file in this folder that differs between Terra Altera and Terra Cognita.
export const APP = {
  title: 'Terra Altera',
  db: 'terra-altera-worlds',
  noun: 'world',
  plural: 'worlds',
  earth: 'Earth',
  slug: 'terra-altera',
  // Worlds can be made from a picture of a map.
  pictures: true
};

/** An exported map: read only, with no worlds of its own. */
export const isLocked = () => typeof window !== 'undefined' && !!window.__ALTERA_ARTIFACT_LOCKED__;
/** Is a file being made of this map on the server? Only Terra Cognita does that. */
export const isExporting = () => false;
export const localStore = () => localStorage;
