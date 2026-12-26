"""GIS regression checks; run with the build's Shapely Python environment.

  /path/to/history-python/bin/python tests/history-topology.test.py

Set CARTA_HISTORY_ANNUAL_AUDIT to an unpacked prepare-annual.py JSON output to
also check its source ownership and the reported 1900 artifact regions. These
checks establish topology, not the historical accuracy of source coordinates.
"""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

from shapely import union_all
from shapely.geometry import LineString, Polygon, box, mapping, shape


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts' / 'history'))
from annual_topology import polygonal, resolve_territories, shared_borders


def entry(identifier, name, geometry, **extra):
    return {'id': identifier, 'name': name, 'source_id': 'cliopatria',
            'g': polygonal(geometry), **extra}


def resolve(entries, selected=None):
    return resolve_territories(list(range(len(entries))) if selected is None else selected,
                               entries, lambda name: name.strip('()'))


class TerritoryTopology(unittest.TestCase):
    def test_only_shared_frontier_survives_not_coasts(self):
        owners, _ = resolve([entry('a', 'A', box(0, 0, 2, 2)),
                             entry('b', 'B', box(2, 0, 4, 2))])
        self.assertTrue(shared_borders(owners).equals(LineString([(2, 0), (2, 2)])))

    def test_point_contact_is_not_a_border(self):
        owners, _ = resolve([entry('a', 'A', box(0, 0, 1, 1)),
                             entry('b', 'B', box(1, 1, 2, 2))])
        self.assertTrue(shared_borders(owners).is_empty)

    def test_unmapped_hole_does_not_become_a_border(self):
        outer, hole = box(0, 0, 4, 4), box(1, 1, 2, 2)
        owners, _ = resolve([entry('a', 'A', Polygon(outer.exterior.coords,
                                                   [hole.exterior.coords]))])
        self.assertTrue(shared_borders(owners).is_empty)

    def test_real_enclave_keeps_its_boundary(self):
        outer, enclave = box(0, 0, 4, 4), box(1, 1, 2, 2)
        owners, _ = resolve([entry('a', 'A', outer), entry('b', 'B', enclave)])
        self.assertTrue(shared_borders(owners).equals(enclave.boundary))
        self.assertAlmostEqual(sum(owner['g'].area for owner in owners), outer.area)

    def test_aggregate_cannot_resurrect_component_seams(self):
        entries = [entry('aggregate', '(Empire)', box(0, 0, 4, 2), components='A;B'),
                   entry('a', 'A', box(0, 0, 2, 2)), entry('b', 'B', box(2, 0, 4, 2))]
        owners, audit = resolve(entries)
        self.assertEqual({owner['id'] for owner in owners}, {'a', 'b'})
        self.assertEqual(audit['omitted_aggregates'], ['aggregate'])
        self.assertTrue(shared_borders(owners).equals(LineString([(2, 0), (2, 2)])))

    def test_same_polity_fragments_are_dissolved(self):
        entries = [entry('a2', 'A', box(1, 0, 3, 2)), entry('a1', 'A', box(0, 0, 2, 2))]
        owners, _ = resolve(entries)
        self.assertEqual(len(owners), 1)
        self.assertEqual(owners[0]['id'], 'a1')
        self.assertEqual(set(owners[0]['members']), {0, 1})
        self.assertTrue(owners[0]['g'].equals(box(0, 0, 3, 2)))
        self.assertTrue(shared_borders(owners).is_empty)

    def test_overlap_resolution_is_disjoint_and_deterministic(self):
        entries = [entry('large', 'Large', box(0, 0, 4, 4)),
                   entry('small', 'Small', box(3, 1, 5, 3)),
                   entry('third', 'Third', box(4, 2, 6, 4))]
        forward, audit = resolve(entries)
        reverse, _ = resolve(entries, [2, 1, 0])
        self.assertEqual([owner['id'] for owner in forward], [owner['id'] for owner in reverse])
        for a, b in zip(forward, reverse):
            self.assertTrue(a['g'].equals(b['g']))
        self.assertTrue(audit['overlap_resolutions'])
        self.assertTrue(union_all([owner['g'] for owner in forward]).equals(
            union_all([item['g'] for item in entries])))
        network = shared_borders(forward)
        for i, owner in enumerate(forward):
            self.assertLess(network.intersection(owner['g'].buffer(-1e-6)).length, 1e-9)
            for neighbour in forward[:i]:
                self.assertLess(owner['g'].intersection(neighbour['g']).area, 1e-12)

    def test_explicit_patch_priority_wins_even_for_larger_territory(self):
        entries = [entry('native', 'Native', box(0, 0, 1, 1)),
                   entry('patch', 'Patch', box(0, 0, 2, 2), source_id='ohm')]
        owners, audit = resolve(entries)
        self.assertEqual([owner['id'] for owner in owners], ['patch'])
        self.assertEqual(audit['overlap_resolutions'][0]['loser'], 'native')

    def test_additive_island_patch_does_not_raise_mainland_priority(self):
        entries = [entry('mainland', 'A', box(0, 0, 5, 5)),
                   entry('enclave', 'B', box(1, 1, 2, 2)),
                   entry('island', 'A', box(10, 10, 11, 11), source_id='ohm', replaces=[])]
        owners, _ = resolve(entries)
        countries = {owner['name']: owner for owner in owners}
        self.assertEqual(set(countries), {'A', 'B'})
        self.assertTrue(countries['B']['g'].equals(box(1, 1, 2, 2)))
        self.assertTrue(countries['A']['g'].covers(box(10, 10, 11, 11)))
        self.assertEqual(countries['A']['g'].intersection(countries['B']['g']).area, 0)
        self.assertTrue(shared_borders(owners).equals(box(1, 1, 2, 2).boundary))

    def test_numerical_precision_joins_only_sub_grid_edge_error(self):
        owners, _ = resolve([entry('a', 'A', box(0, 0, 1, 1)),
                             entry('b', 'B', box(1 + 2e-8, 0, 2, 1))])
        self.assertTrue(shared_borders(owners).equals(LineString([(1, 0), (1, 1)])))

    def test_missing_neighbour_is_not_filled_from_other_years(self):
        owners, _ = resolve([entry('a', 'A', box(0, 0, 1, 1)),
                             entry('b', 'B', box(1.001, 0, 2, 1))])
        self.assertTrue(shared_borders(owners).is_empty)


class AnnualIdentity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('prepare_annual', ROOT / 'scripts/history/prepare-annual.py')
        cls.compiler = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.compiler)

    def compile(self, start, end, corrections):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            native = {'type': 'FeatureCollection', 'features': [
                {'type': 'Feature', 'properties': {'Name': name, 'FromYear': 1900,
                 'ToYear': 2024, 'Components': ''}, 'geometry': mapping(geometry)}
                for name, geometry in [('A', box(0, 0, 2, 2)), ('B', box(2, 0, 4, 2))]]}
            land = {'type': 'FeatureCollection', 'features': [
                {'type': 'Feature', 'properties': {}, 'geometry': mapping(box(-1, -1, 5, 3))}]}
            for name, data in [('native', native), ('land', land), ('corrections', corrections)]:
                (directory / f'{name}.json').write_text(json.dumps(data))
            previous = Path.cwd()
            try:
                # Isolate the fixture from any real accepted regional patches.
                os.chdir(directory)
                with contextlib.redirect_stdout(io.StringIO()):
                    self.compiler.prepare(directory / 'native.json', directory / 'land.json',
                        directory / 'result.json', directory / 'corrections.json', None, start, end)
            finally:
                os.chdir(previous)
            return json.loads((directory / 'result.json').read_text())

    def test_unchanged_years_reuse_records_and_source_ids(self):
        data = self.compile(1900, 1902, {'geometry': [], 'names': {}, 'events': {}, 'renames': [
            {'from': 1901, 'to': 1901, 'names': ['A'], 'name': 'Renamed A', 'qid': 'Q123'}]})
        self.assertEqual(data['frames']['1900']['entities'], data['frames']['1902']['entities'])
        renamed = next(record for record in data['records'] if record['name'] == 'Renamed A')
        self.assertEqual(renamed['qid'], 'Q123')
        self.assertEqual(renamed['source_records'], ['clio-0'])
        self.assertEqual(renamed['aliases'], ['A'])
        self.assertEqual(data['frames']['1900']['lines'], data['frames']['1901']['lines'])
        ids = [record['id'] for record in data['records']]
        self.assertEqual(len(ids), len(set(ids)), 'A rename must retain source identity without duplicating record IDs')

    def test_carried_forward_year_metadata_does_not_mutate_2024(self):
        data = self.compile(2024, 2026, {'geometry': [], 'names': {}, 'events': {}})
        self.assertEqual(data['frames']['2024']['coverage']['status'], 'generalized')
        for year in ['2025', '2026']:
            self.assertEqual(data['frames'][year]['coverage']['status'], 'carried-forward')
            self.assertEqual(data['frames'][year]['coverage']['geometryThrough'], 2024)
            self.assertEqual(data['frames'][year]['entities'], data['frames']['2024']['entities'])


@unittest.skipUnless(os.environ.get('CARTA_HISTORY_ANNUAL_AUDIT'),
                     'Set CARTA_HISTORY_ANNUAL_AUDIT to inspect compiled annual geometry')
class CompiledGeometry(unittest.TestCase):
    def test_tianjin_generalization_covers_every_configured_year(self):
        data = json.loads(Path(os.environ['CARTA_HISTORY_ANNUAL_AUDIT']).read_text())
        rules = data.get('generalizations', [])
        rule = next((rule for rule in rules if rule['id'] == 'tianjin-municipal-concessions-source-scale'), None)
        if not rule:
            self.skipTest('This input predates the Tianjin generalization')
        scope = box(*rule['bbox'])
        for year in range(rule['from'], rule['to'] + 1):
            if str(year) not in data['frames']:
                continue
            for index in data['frames'][str(year)]['entities']:
                record = data['records'][index]
                if record['name'] == rule['recipient']:
                    continue
                with self.subTest(year=year, owner=record['name']):
                    self.assertLess(shape(record['geometry']).intersection(scope).area, 1e-8)

    def test_1900_reported_artifact_regions_have_no_interior_borders(self):
        data = json.loads(Path(os.environ['CARTA_HISTORY_ANNUAL_AUDIT']).read_text())
        frame = data['frames']['1900']
        network = shape({'type': 'MultiLineString', 'coordinates': frame['lines']})
        owners = [data['records'][index] for index in frame['entities']]
        targets = {'French Africa', 'Wadai Empire', 'Congo Free State', 'Ottoman Empire'}
        self.assertTrue(targets.issubset({owner['name'] for owner in owners}))
        for owner in owners:
            if owner['name'] not in targets:
                continue
            with self.subTest(name=owner['name']):
                geometry = shape(owner['geometry'])
                self.assertLess(network.intersection(geometry.buffer(-1e-6)).length, 1e-8)
                self.assertTrue(owner['source_records'])
        self.assertIn('clio-13791', frame['audit']['omitted_aggregates'])
        self.assertLessEqual(frame['overlap_area_degrees2'], 1e-6)


if __name__ == '__main__':
    unittest.main(verbosity=2)
