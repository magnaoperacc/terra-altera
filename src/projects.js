const INDEX = 'idg-projects';
const ACTIVE = 'idg-active-project';
export const projectKey = (id) => `idg-project:${id}`;
export const newProjectId = () => globalThis.crypto?.randomUUID?.() || `project-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function readProjects() {
  try {
    const rows = JSON.parse(localStorage.getItem(INDEX) || '[]');
    return Array.isArray(rows) ? rows.filter((row) => row && typeof row.id === 'string' && typeof row.name === 'string') : [];
  } catch { return []; }
}
export function activeProjectId() {
  try { return localStorage.getItem(ACTIVE) || null; } catch { return null; }
}
export function readProject(id) { return JSON.parse(localStorage.getItem(projectKey(id)) || 'null'); }
export function writeProject(id, name, document) {
  localStorage.setItem(projectKey(id), JSON.stringify(document));
  const rows = readProjects().filter((row) => row.id !== id);
  rows.push({ id, name: name.trim() || 'Untitled project', updatedAt: new Date().toISOString() });
  localStorage.setItem(INDEX, JSON.stringify(rows));
  localStorage.setItem(ACTIVE, id);
}
export function removeProject(id) {
  localStorage.setItem(INDEX, JSON.stringify(readProjects().filter((row) => row.id !== id)));
  localStorage.removeItem(projectKey(id));
}
export function selectProject(id) { localStorage.setItem(ACTIVE, id); }
