"""Compile annual border lines; the app's existing land is never replaced.

Build dependency: Shapely 2.1.2. Input: pinned Cliopatria v0.1.3 and the decoded
existing countries asset. Generalized historical coastlines are removed from
the line network, then political boundaries are clipped to the existing land.
No nearest-neighbour territory assignments or invented gap-filling polygons.
"""
import argparse
import hashlib
import json
from pathlib import Path
from shapely import make_valid, union_all, line_merge
from shapely.geometry import shape, mapping, Point, box
from annual_topology import polygonal, resolve_territories, shared_borders


def polygons(g):
    if g.geom_type == 'Polygon':
        return [g]
    if hasattr(g, 'geoms'):
        return [p for child in g.geoms for p in polygons(child)]
    return []


def lines(g):
    if g.geom_type in ('LineString', 'LinearRing'):
        return [g]
    if hasattr(g, 'geoms'):
        return [p for child in g.geoms for p in lines(child)]
    return []


def prepare(native_path, land_path, output_path, corrections_path, patch_path, start=1900, end=2026):
    raw = Path(native_path).read_bytes()
    native = json.loads(raw)['features']
    countries = json.loads(Path(land_path).read_text())['features']
    land = union_all([p for f in countries for p in polygons(make_valid(shape(f['geometry'])))])
    corrections = json.loads(Path(corrections_path).read_text())
    entries = []
    for i, f in enumerate(native):
        p = f['properties']
        if p['ToYear'] < 1900 or p['FromYear'] > 2024:
            continue
        g = polygonal(shape(f['geometry']))
        if g.is_empty:
            raise ValueError(f'Empty native geometry {i}')
        entries.append({'id': f'clio-{i}', 'name': p['Name'], 'from': p['FromYear'], 'to': p['ToYear'],
                        'source_id': 'cliopatria', 'wikipedia': p.get('Wikipedia', ''),
                        'components': p.get('Components', ''), 'member_of': p.get('MemberOf', ''), 'g': g})
    patch_entries = json.loads(Path(patch_path).read_text()) if patch_path else []
    # Accepted regional composites are distinct from research/audit files.
    for file in ['accepted.json', 'asia-ohm.json', 'asia-native.json']:
        regional = Path('data/patches/annual') / file
        if regional.exists():
            patch_entries.extend(json.loads(regional.read_text()))
    for patch in patch_entries:
        entries.append({k: v for k, v in patch.items() if k != 'geometry'} | {
            'from': min(patch['years']), 'to': max(patch['years']), 'source_id': patch.get('source_id', 'ohm'), 'patch': True,
            'g': polygonal(shape(patch['geometry']))})
    source_count = len(entries)
    generalization_path = Path('data/patches/annual/generalizations.json')
    generalizations = json.loads(generalization_path.read_text()) if generalization_path.exists() else []
    generalized_records, generalized_recipients = {}, {}
    ibc_path = Path('data/patches/annual/ibc-partition.json')
    ibc = json.loads(ibc_path.read_text()) if ibc_path.exists() else None
    ibc_mask = polygonal(shape(ibc['mask'])) if ibc else None
    ibc_geometries = {key: polygonal(shape(ibc[key])) for key in ['usa', 'canada']} if ibc else {}
    ibc_clipped, ibc_named = {}, {}
    frames, records, record_ids, networks = {}, [], {}, {}
    for year in range(start, end + 1):
        source_year = min(year, 2024)
        selected = [i for i in range(source_count) if entries[i]['from'] <= source_year <= entries[i]['to']]
        for correction in corrections['geometry']:
            if not correction['from'] <= year <= correction['to']:
                continue
            names = correction['names']
            selected = [i for i in selected if entries[i]['name'] not in names]
            selected.extend(i for i in range(source_count) if entries[i]['name'] in names and entries[i]['from'] <= correction['source_year'] <= entries[i]['to'])
        selected = sorted(set(selected))
        for i in selected[:]:
            patch = entries[i]
            if not patch.get('patch'):
                continue
            # An explicit empty list is an additive island/enclave patch; it
            # must not replace the parent country's entire geometry.
            replaced = set(patch.get('replaces', [patch['name']]))
            selected = [j for j in selected if j == i or entries[j].get('patch') or entries[j]['name'] not in replaced]
        renames = {name: c['name'] for c in corrections.get('renames', []) if c['from'] <= year <= c['to'] for name in c['names']}
        def display_name(name):
            clean = name[1:-1] if name.startswith('(') and name.endswith(')') else name
            return renames.get(clean, corrections['names'].get(clean, clean))
        applied_generalizations = []
        for gi, rule in enumerate(generalizations):
            if not rule['from'] <= year <= rule['to']:
                continue
            scope = box(*rule['bbox'])
            moved, donors, next_selection = [], [], []
            for i in selected:
                e = entries[i]
                parts = polygons(e['g'])
                chosen = [p for p in parts if e['name'] in rule['donor_names'] and scope.covers(p)]
                if not chosen:
                    next_selection.append(i)
                    continue
                if any(p.area > rule['max_component_area_degrees2'] for p in chosen):
                    raise ValueError(f'Generalization exceeds reviewed city fragment size in {year}')
                moved.extend(chosen)
                donors.append(e['id'])
                key = (gi, i)
                if key not in generalized_records:
                    generalized_records[key] = len(entries)
                    entries.append({**e, 'id': e['id'] + ':city-generalization',
                        'g': polygonal(union_all([p for p in parts if not scope.covers(p)]))})
                next_selection.append(generalized_records[key])
            if moved:
                key = (gi, tuple(sorted(donors)))
                if key not in generalized_recipients:
                    generalized_recipients[key] = len(entries)
                    code = hashlib.sha256(json.dumps(key).encode()).hexdigest()[:12]
                    entries.append({'id': 'generalization-' + code, 'name': rule['recipient'],
                        'from': rule['from'], 'to': rule['to'], 'source_id': 'cliopatria', 'priority': 100,
                        'g': polygonal(union_all(moved)), 'notes': rule['reason']})
                next_selection.append(generalized_recipients[key])
                applied_generalizations.append({'recipient': rule['recipient'], 'donors': donors, 'reason': rule['reason']})
            selected = next_selection
        if ibc and ibc['from'] <= year <= ibc['to']:
            # Keep the annual owner identity (Canada was part of a colonial
            # grouping in early source frames) while refining only this border.
            north = Point(-110, 60)
            canada = min((entries[i] for i in selected if not entries[i].get('components') and entries[i]['g'].covers(north)), key=lambda e: e['g'].area)
            clipped_selection = []
            for i in selected:
                e = entries[i]
                if e.get('components') or not e['g'].intersects(ibc_mask):
                    clipped_selection.append(i)
                    continue
                if i not in ibc_clipped:
                    ibc_clipped[i] = len(entries)
                    entries.append({**e, 'id': e['id'] + ':outside-ibc', 'g': polygonal(e['g'].difference(ibc_mask))})
                clipped_selection.append(ibc_clipped[i])
            for side, name in [('usa', 'United States of America'), ('canada', canada['name'])]:
                key = (side, name)
                if key not in ibc_named:
                    ibc_named[key] = len(entries)
                    entries.append({'id': 'ibc-' + side + '-' + hashlib.sha256(name.encode()).hexdigest()[:8],
                        'name': name, 'from': ibc['from'], 'to': ibc['to'], 'source_id': 'ibc', 'priority': 200,
                        'g': ibc_geometries[side], 'notes': 'U.S.–Canada frontier refined from IBC mapping v1.3 (2018), within a 1° corridor. Earlier local river channels are not reconstructed. Other borders retain their annual source.'})
                clipped_selection.append(ibc_named[key])
            selected = clipped_selection
        signature = (tuple(selected), tuple(sorted(renames.items())))
        if signature in networks:
            frames[str(year)] = dict(networks[signature])
            print(f'{year}: reused unchanged source geometry', flush=True)
            continue
        owners, audit = resolve_territories(selected, entries, display_name)
        audit['generalizations'] = applied_generalizations
        shapes = [owner['g'] for owner in owners]
        coverage = union_all(shapes)
        overlap_area = sum(g.area for g in shapes) - coverage.area
        if abs(overlap_area) > 1e-6:
            raise ValueError(f'Overlapping resolved territories in {year}: {overlap_area}')
        network = shared_borders(owners)
        # Keep native border vertices; projection densification happens in the
        # renderer. Final clipping keeps every resulting segment on fixed land.
        network = line_merge(network).intersection(land)
        network = line_merge(union_all(lines(network)))
        final_lines = [list(g.coords) for g in lines(network) if g.length > .00001]
        for coords in final_lines:
            if any(abs(b[0] - a[0]) > 180 for a, b in zip(coords, coords[1:])):
                raise ValueError(f'Antimeridian chord in {year}')
        entity_ids = []
        for owner in owners:
            member = entries[max(owner['members'], key=lambda i: entries[i].get('priority', 100 if entries[i]['source_id'] == 'ohm' else 0))]
            digest = hashlib.sha256(owner['g'].wkb).hexdigest()
            record_key = (owner['name'], tuple(owner['members']), digest)
            if record_key not in record_ids:
                record_ids[record_key] = len(records)
                identity = [owner['name'], sorted(entries[i]['id'] for i in owner['members']), digest]
                identity_digest = hashlib.sha256(json.dumps(identity, separators=(',', ':')).encode()).hexdigest()[:16]
                records.append({k: v for k, v in member.items() if k not in ('g', 'components')} | {
                    'id': f"{member['id']}:{identity_digest}", 'name': owner['name'],
                    'aliases': sorted(set(entries[i]['name'] for i in owner['members'])),
                    'source_records': [entries[i]['id'] for i in owner['members']],
                    'source_ids': sorted(set(entries[i]['source_id'] for i in owner['members'])),
                    'credits': sorted(set(credit for i in owner['members'] for credit in entries[i].get('credits', []))),
                    'geometry': mapping(owner['g'])})
                for rename in corrections.get('renames', []):
                    if rename['from'] <= year <= rename['to'] and owner['name'] == rename['name'] and rename.get('qid'):
                        records[-1]['qid'] = rename['qid']
            entity_ids.append(record_ids[record_key])
        frame = {'entities': entity_ids, 'lines': final_lines,
                 'overlap_area_degrees2': max(0, overlap_area), 'boundary_length_degrees': network.length,
                 'audit': audit}
        frames[str(year)] = frame
        networks[signature] = frame
        print(f'{year}: {len(selected)} records, {sum(len(c) for c in final_lines)} border positions', flush=True)
    for year, frame in frames.items():
        frame['coverage'] = {'status': 'generalized', 'geometryThrough': min(int(year), 2024),
            'note': 'Source reconstruction; small territories, conflict lines and unsettled frontiers are not comprehensively verified.'}
        if int(year) > 2024:
            frame['coverage'] = {'status': 'carried-forward', 'geometryThrough': 2024, 'reviewedThrough': '2026-09-06',
                'note': '2024 geometry carried forward. The 2025 Kyrgyzstan–Tajikistan treaty and other recent boundary developments are documented below; their surveyed changes are not yet represented.'}
    result = {'version': 2, 'mode': 'annual-borders', 'years': list(range(start, end + 1)),
              'boundary_method': 'same-year-exclusive-territory-adjacency',
              'regional_refinements': [{'source_id': 'ibc', 'from': ibc['from'], 'to': ibc['to'], 'geometry_reference_year': 2018,
                  'coastal_extensions': ibc['coastal_extensions'], 'validation': ibc['validation']}] if ibc else [],
              'source_sha256': hashlib.sha256(raw).hexdigest(), 'land_sha256': hashlib.sha256(Path(land_path).read_bytes()).hexdigest(),
              'records': records, 'frames': frames, 'corrections': corrections, 'generalizations': generalizations}
    Path(output_path).write_text(json.dumps(result, separators=(',', ':')))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--native', required=True)
    parser.add_argument('--land', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--corrections', default='data/sources/annual-corrections.json')
    parser.add_argument('--patches')
    parser.add_argument('--start', type=int, default=1900)
    parser.add_argument('--end', type=int, default=2026)
    args = parser.parse_args()
    prepare(args.native, args.land, args.out, args.corrections, args.patches, args.start, args.end)
