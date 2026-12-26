"""Geometric regression checks for the scoped IBC ownership correction.

Run with the history builder's Shapely environment. These tests establish
topology and provenance handling, not legal or historical survey accuracy.
"""
import json
import unittest
from pathlib import Path

from shapely import union_all
from shapely.geometry import LineString, Point, box, shape

ROOT = Path(__file__).resolve().parents[1]


class IbcPartitionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = json.loads((ROOT / 'data/patches/annual/ibc-boundary.json').read_text())
        cls.data = json.loads((ROOT / 'data/patches/annual/ibc-partition.json').read_text())
        cls.metadata = json.loads((ROOT / 'data/sources/ibc.json').read_text())
        cls.canonical = shape(cls.raw['geometry'])
        cls.mask = shape(cls.data['mask'])
        cls.usa = shape(cls.data['usa'])
        cls.canada = shape(cls.data['canada'])
        cls.border = shape(cls.data['border'])
        cls.shared = cls.usa.boundary.intersection(cls.canada.boundary)

    def test_scoped_dates_and_source_epoch(self):
        for data in [self.raw, self.data]:
            self.assertEqual((data['from'], data['to']), (1925, 2026))
            self.assertEqual(data['geometry_reference_year'], 2018)
        self.assertEqual(self.metadata['publication_date'], '2018-04-20')

    def test_original_detail_and_excluded_eez(self):
        self.assertEqual([s['section'] for s in self.raw['sections']], list(range(1, 30)))
        self.assertEqual(sum(len(line) for line in self.raw['geometry']['coordinates']), 17794)
        self.assertEqual(self.metadata['excluded_sections'][0]['section'], 0)
        self.assertFalse(self.metadata['validation']['simplified'])

    def test_explicit_source_licence(self):
        self.assertEqual(self.metadata['license'], 'Open Government Licence - Canada')
        self.assertEqual(len(self.metadata['license_evidence']), 2)
        self.assertIn('Contains information licensed under', self.metadata['attribution'])
        self.assertEqual(self.metadata['coordinate_operation_accuracy_m'], 4)

    def test_mask_is_tiled_without_overlap(self):
        self.assertLess(self.usa.intersection(self.canada).area, 1e-10)
        self.assertLess(self.mask.symmetric_difference(union_all([self.usa, self.canada])).area, 1e-10)

    def test_colors_follow_every_displayed_border(self):
        self.assertLess(self.border.difference(self.shared.buffer(1e-8)).length, 1e-6)
        self.assertLess(self.shared.difference(self.border.buffer(1e-8)).length, 1e-6)

    def test_display_line_has_no_unattributed_segments(self):
        connectors = [LineString([c['survey_endpoint'], c['coast_endpoint']]) for c in self.data['coastal_extensions']]
        documented = union_all([self.canonical, *connectors])
        self.assertLess(self.border.difference(documented.buffer(1e-8)).length, 1e-6)

    def test_known_sides_of_boundary(self):
        for point in [(-123.06, 48.99), (-141.005, 65), (-105, 48.9)]:
            self.assertTrue(self.usa.covers(Point(point)), point)
            self.assertFalse(self.canada.covers(Point(point)), point)
        for point in [(-123.05, 49.005), (-140.995, 65), (-105, 49.1)]:
            self.assertTrue(self.canada.covers(Point(point)), point)
            self.assertFalse(self.usa.covers(Point(point)), point)

    def test_no_modernization_of_mexico_boundary(self):
        self.assertTrue(self.mask.intersection(box(-118, 25, -96, 33)).is_empty)
        self.assertEqual(self.data['corridor_degrees'], 1)

    def test_only_reviewed_arctic_connector(self):
        self.assertEqual(len(self.data['coastal_extensions']), 1)
        connector = self.data['coastal_extensions'][0]
        line = LineString([connector['survey_endpoint'], connector['coast_endpoint']])
        self.assertLess(line.length, .01)
        last = self.raw['geometry']['coordinates'][-1]
        self.assertEqual(connector['survey_endpoint'], last[-1])
        a = [last[-1][i] - last[-2][i] for i in [0, 1]]
        b = [connector['coast_endpoint'][i] - connector['survey_endpoint'][i] for i in [0, 1]]
        self.assertAlmostEqual(a[0] * b[1] - a[1] * b[0], 0, places=12)
        self.assertGreater(a[0] * b[0] + a[1] * b[1], 0)


if __name__ == '__main__':
    unittest.main()
