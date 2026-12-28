import { useEffect, useMemo, useRef, useState } from 'react';
import MapView from '../MapView.jsx';
import { loadRegions } from '../geo.js';
import { getMapPalette } from '../palette.js';
import { buildColorModel } from '../choropleth.js';
import { useStore } from '../store.js';
import { exampleDataset, EXAMPLE_CHOROPLETH } from '../example.js';
import { Tooltip } from '../ui.jsx';

/**
 * A real, inert instance of the 2D map for the landing page. It reuses the
 * workspace's own MapView and colour model — a separate mock would drift from
 * the project it is advertising — but it never writes to the store, so
 * hovering it cannot alter the visitor's saved workspace.
 */
export default function ExamplePreview() {
  const [regions, setRegions] = useState([]);
  const [hover, setHover] = useState(null);
  const { theme, mapColors } = useStore((s) => s);
  const api = useRef(null);

  useEffect(() => {
    let dead = false;
    loadRegions('countries').then((r) => { if (!dead) setRegions(r); });
    return () => { dead = true; };
  }, []);

  const data = useMemo(() => (regions.length ? exampleDataset(regions) : {}), [regions]);
  const colorModel = useMemo(
    () => buildColorModel(data, EXAMPLE_CHOROPLETH, getMapPalette(theme, mapColors)),
    [data, theme, mapColors]
  );
  const regionsByKey = useMemo(() => new Map(regions.map((r) => [r.key, r])), [regions]);

  const noop = useMemo(() => () => {}, []);

  return (
    <div className="example-live">
      <MapView
        regions={regions}
        rivers={null}
        lakes={null}
        onSelect={noop}
        onHover={setHover}
        colorForRegion={colorModel.color}
        apiRef={api}
      />
      <Tooltip hover={hover} regionsByKey={regionsByKey} data={data} />
    </div>
  );
}
