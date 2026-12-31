import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { SiteLink } from './SiteChrome.jsx';
import { DEMO_LENGTH, STAGES, coastPath, demoFrame, formatArea } from './pipelineDemo.js';

const EXAMPLE = 'examples/years-of-rice-and-salt.png';
const WIDTH = 1200;
const HEIGHT = 610;
const stillOf = (stage) => stage.start + stage.still;

// The heavy paths, kept out of the per-frame render.
const Coast = memo(function Coast({ data, shape, pull, settle }) {
  const d = useMemo(() => coastPath(data, { shape, pull, settle }), [data, shape, pull, settle]);
  return (
    <>
      <path className="ta-demo-coast-halo" d={d} />
      <path className="ta-demo-coast" d={d} />
    </>
  );
});

const Polities = memo(function Polities({ polities, active }) {
  return polities.map((polity, i) => (
    <path
      key={polity.name}
      d={polity.d}
      data-polity={i}
      fill={polity.color}
      className={`ta-demo-polity ${active === null ? '' : active === i ? 'lit' : 'dimmed'}`}
    />
  ));
});

function Readout({ data, frame, active }) {
  let cells;
  if (frame.stage === 'source') {
    cells = [['Format', 'PNG image'], ['Size', `${data.width} × ${data.height}`], ['Coastlines', 'Real Earth'], ['Picture', 'Read in your browser']]
      .map(([label, value]) => ({ key: label, title: value, detail: label }));
  } else if (frame.stage === 'warp') {
    cells = data.candidates.map((c) => ({ key: c.label, title: c.label, detail: `${c.overlap}% overlap`, share: c.overlap }));
  } else {
    cells = data.polities.filter((p) => p.at)
      .map((p) => ({ key: p.name, title: p.name, detail: formatArea(p.areaKm2), color: p.color }));
  }
  return (
    <ul className="ta-demo-readout">
      {cells.map((cell, i) => (
        <li key={cell.key} className={`${i < frame.revealed || active === i ? 'shown' : ''} ${active === i ? 'active' : ''}`}>
          <strong>
            {cell.color && <i style={{ background: cell.color }} aria-hidden="true" />}
            {cell.title}
          </strong>
          <span>{cell.detail}</span>
          {cell.share && <b style={{ width: `${cell.share}%` }} aria-hidden="true" />}
        </li>
      ))}
    </ul>
  );
}

export default function PipelineDemo() {
  const [data, setData] = useState(null);
  const [time, setTime] = useState(0);
  // Someone who asked for less motion gets the finished map and a play button.
  const [playing, setPlaying] = useState(() => typeof matchMedia !== 'undefined' && !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(false);
  // The visitor's own pointer over an extracted polity: { index, x, y } in percent.
  const [pointed, setPointed] = useState(null);
  const host = useRef(null);

  // The recording is its own chunk, so the headline never waits for it.
  useEffect(() => {
    let live = true;
    import('./altera-demo.json').then((module) => {
      if (!live) return;
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) setTime(stillOf(STAGES[2]));
      setData(module.default);
    }).catch(() => {}); // The plain map stays up, which is a fair fallback.
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let onScreen = false;
    const sync = () => setVisible(onScreen && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); }, { threshold: 0.2 });
    observer.observe(host.current);
    document.addEventListener('visibilitychange', sync);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', sync); };
  }, []);

  const running = !!data && playing && visible && !pointed;
  useEffect(() => {
    if (!running) return undefined;
    let last = null;
    let request = requestAnimationFrame(function step(now) {
      // A missed frame slows the demo down rather than making it jump.
      const passed = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      if (passed) setTime((t) => (t + passed) % DEMO_LENGTH);
      request = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(request);
  }, [running]);

  const frame = data && demoFrame(data, time);
  const stage = frame?.stage ?? 'source';
  const active = pointed ? pointed.index : frame?.active ?? null;
  const cursor = frame?.cursor;

  const point = (event) => {
    if (event.pointerType === 'touch' || !(frame?.polities > 0.9)) return;
    const index = event.target.dataset?.polity;
    if (index === undefined) { setPointed(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    setPointed({
      index: Number(index),
      x: (event.clientX - rect.left) / rect.width * 100,
      y: (event.clientY - rect.top) / rect.height * 100
    });
  };

  const tag = pointed ?? (cursor && { x: cursor.x / WIDTH * 100, y: cursor.y / HEIGHT * 100 });
  const named = frame?.polities && active !== null ? data.polities[active] : null;

  return (
    <div className="ta-pipeline-card" ref={host} role="group" aria-label="Demonstration of importing a map">
      <div className="ta-pipeline-tabs">
        {STAGES.map((s, i) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={stage === s.id}
            className={`ta-pipeline-tab ${stage === s.id ? 'active' : ''}`}
            onClick={() => { setPointed(null); setTime(playing ? s.start : stillOf(s)); }}
          >
            {i + 1} · {s.tab}
            {stage === s.id && (
              <span className="ta-pipeline-progress" style={{ transform: `scaleX(${frame?.progress ?? 0})` }} aria-hidden="true" />
            )}
          </button>
        ))}
      </div>

      <div
        className="ta-pipeline-stage"
        role="img"
        aria-label="A flat map of The Years of Rice and Salt is matched to the Robinson projection, adjusted over Europe, and separated into its four powers."
        onPointerMove={point}
        onPointerLeave={() => setPointed(null)}
      >
        {!frame && <img src={EXAMPLE} alt="" className="ta-demo-fallback" />}
        {frame && (
          <>
            <div className="ta-demo-dropzone" style={{ opacity: frame.dropzone }}><span>Drop a map here</span></div>
            <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} style={{ opacity: frame.fade }} aria-hidden="true" focusable="false">
              <g transform={`translate(${frame.camera.x} ${frame.camera.y}) scale(${frame.camera.k})`}>
                {frame.polities > 0 && <path className="ta-demo-ocean" d={data.sphere} style={{ opacity: frame.polities }} />}
                <image href={EXAMPLE} width={WIDTH} height={HEIGHT} style={{ opacity: frame.image }} />
                {frame.polities > 0 && (
                  <g style={{ opacity: frame.polities }}><Polities polities={data.polities} active={active} /></g>
                )}
                {frame.coast > 0 && (
                  <g style={{ opacity: frame.coast }}>
                    <Coast data={data} shape={frame.shape} pull={frame.pull} settle={frame.settle} />
                  </g>
                )}
                {frame.box && (
                  <rect className="ta-demo-box" x={data.region.box[0]} y={data.region.box[1]}
                    width={frame.box.w} height={frame.box.h} style={{ opacity: frame.box.shown }} />
                )}
                {frame.pins > 0 && data.region.pins.map(([x, y], i) => {
                  const held = i === data.region.middle;
                  return (
                    <circle key={i} className={`ta-demo-pin ${held && frame.pull > 0 ? 'held' : ''}`} r={held ? 4 : 3}
                      cx={x + (held ? data.region.pull[0] * frame.pull : 0)}
                      cy={y + (held ? data.region.pull[1] * frame.pull : 0)}
                      style={{ opacity: frame.pins }} />
                  );
                })}
              </g>
            </svg>
            {!pointed && (
              <span className={`ta-demo-cursor ${cursor.down ? 'down' : ''}`}
                style={{ left: `${tag.x}%`, top: `${tag.y}%`, opacity: cursor.shown }} aria-hidden="true">
                <svg viewBox="0 0 20 24" width="20" height="24"><path d="M2 1.5v18l4.6-4.3 3 6.9 3.4-1.5-3-6.8h6.4z" /></svg>
              </span>
            )}
            {named && (
              <div key={named.name} className={`ta-demo-tag ${tag.x > 50 ? 'left' : ''} ${tag.y > 55 ? 'above' : ''}`}
                style={{ left: `${tag.x}%`, top: `${tag.y}%` }} aria-hidden="true">
                <i style={{ background: named.color }} />
                <div><strong>{named.name}</strong><span>{formatArea(named.areaKm2)}</span></div>
              </div>
            )}
          </>
        )}
      </div>

      {frame ? <Readout data={data} frame={frame} active={active} /> : <div className="ta-demo-readout" />}

      <div className="ta-pipeline-foot">
        <button type="button" className="ta-demo-play" onClick={() => setPlaying((on) => !on)}
          aria-label={playing ? 'Pause demonstration' : 'Play demonstration'}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d={playing ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M4.5 2.5v11l9-5.5z'} />
          </svg>
        </button>
        <span className="ta-telemetry">{frame?.note}</span>
        <SiteLink to="/app?example=years-of-rice-and-salt" className="btn">Try live →</SiteLink>
      </div>
    </div>
  );
}
