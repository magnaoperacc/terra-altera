import { useCallback, useEffect, useRef, useState } from 'react';
import { AlteraWorkflow } from './altera/AlteraWorkflow.jsx';
import { importedDocument } from './altera/worldPatch.js';
import { loadRegions } from './geo.js';
import { PROJECTIONS } from './MapView.jsx';
import { ResponsiveBrand } from './site/Brand.jsx';
import { ThemeSwitch } from './ui/common/ThemeSwitch.jsx';
import { APP } from './worlds/app.js';
import { createDraftWorld, createWorld, saveWorld, writeDraft } from './worlds/library.js';
import { go, replaceRoute } from './worlds/route.js';
import { BackToWorlds } from './worlds/WorldBar.jsx';

const DRAFT_STATUS = { saved: 'Draft saved ✓', error: 'Draft not saved', gone: 'Draft not saved' };

/**
 * Where every world begins, and where an unfinished import is picked up again.
 * The draft gets a card as soon as its picture has loaded.
 */
export default function NewWorld({ first, row, draft, picture, onBlank, onFile, onFinished, onUnsaved, say }) {
  const [countries, setCountries] = useState([]);
  const [failed, setFailed] = useState('');
  const [status, setStatus] = useState(row ? 'saved' : '');
  const [file, setFile] = useState(picture || null);
  const fileInput = useRef(null);
  const saved = useRef(row ? { id: row.id, revision: row.revision } : null);
  // One write at a time, so that the first creates the card the rest belong to.
  const queue = useRef(Promise.resolve());

  const load = useCallback(() => { setFailed(''); loadRegions('countries').then(setCountries).catch((error) => setFailed(error.message)); }, []);
  useEffect(load, [load]);

  const onDraft = useCallback((next, name) => {
    queue.current = queue.current.then(async () => {
      try {
        if (saved.current) {
          setStatus(await writeDraft(saved.current.id, next, { importing: true, name }) ? 'saved' : 'gone');
        } else {
          const created = await createDraftWorld({ name, draft: next });
          saved.current = { id: created.id, revision: created.revision };
          setStatus('saved');
          if (location.hash === '#new' || !location.hash) replaceRoute({ screen: 'world', id: created.id });
        }
      } catch { setStatus('error'); }
    });
  }, []);

  const onComplete = async (world) => {
    await queue.current;
    const doc = importedDocument(world, PROJECTIONS);
    const { name } = world;
    try {
      let id = saved.current?.id;
      const result = id ? await saveWorld(id, JSON.stringify(doc), { revision: saved.current.revision, endDraft: true, name }) : null;
      // Finished or deleted in another tab meanwhile: this one is kept beside it.
      if (!result?.ok) ({ id } = await createWorld({ name, doc }));
      await onFinished(id, { message: `Made “${name}” with ${world.regions.length} ${world.regions.length === 1 ? 'polity' : 'polities'}.` });
    } catch { onUnsaved({ name, doc }); }
  };

  const starts = !row && <div className="new-world-starts">
    <button className="btn" onClick={onBlank}>Start from today’s borders</button>
    <button className="btn" onClick={() => fileInput.current?.click()}>Open a project file</button>
    <input ref={fileInput} type="file" accept=".json,.csv" hidden onChange={(event) => { const chosen = event.target.files[0]; event.target.value = ''; if (chosen) onFile(chosen); }} />
  </div>;

  return <div className="app">
    <header className="topbar">
      {first ? <span className="brand-block"><ResponsiveBrand /></span> : <div className="world-bar">
        <BackToWorlds />
        <strong className="world-name">New {APP.noun}</strong>
        {status && <span className={`world-status ${status}`} role="status">{DRAFT_STATUS[status]}</span>}
      </div>}
      <div className="topbar-tail">
        {first && <button className="btn" onClick={() => go({ screen: 'earth' })}>{APP.earth}</button>}
        <ThemeSwitch />
      </div>
    </header>
    <main className="stage">
      {failed && <div className="load-error" role="alert">Failed to load map data: {failed}<button onClick={load}>Try again</button></div>}
      <AlteraWorkflow
        baseCountries={countries}
        initialDraft={draft || null}
        initialFile={file}
        onConsumeInitialFile={() => setFile(null)}
        onOtherFile={onFile}
        starts={starts}
        onDraft={onDraft}
        onComplete={onComplete}
      />
      {status === 'gone' && <div className="save-warning" role="alert"><p>This draft was finished or deleted in another tab. Finishing here makes a separate {APP.noun}.</p><button className="btn" onClick={() => { setStatus(''); say('Carry on; it will be saved when you finish.'); }}>OK</button></div>}
    </main>
  </div>;
}
