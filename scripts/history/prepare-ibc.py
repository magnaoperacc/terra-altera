"""Prepare the IBC mapping line without changing its vertices or the app's land.

Dependencies: pyshp 3.1.6, pyproj 3.8.0, and Shapely 2.1.2 for partitioning.
The checked archive is the IBC's
2018 v1.3 publication. Its country-specific metadata permits reuse under the
Open Government Licence - Canada. It is a cartographic reference, not a
survey of each historical year or a legal definition of the boundary.
"""
import argparse
import hashlib
import json
import math
from collections import deque
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

import shapefile
from pyproj import CRS
from pyproj.transformer import AreaOfInterest, TransformerGroup


ARCHIVE_SHA256 = 'eb327459528b87cbc27e55ccc6bfd6982562c75559823a00b6dc50c04abcaab1'
SOURCE_URL = 'https://www.internationalboundarycommission.org/uploads/shapefile/us-canada-boundary-v1-3.zip'
LICENSE_URL = 'https://open.canada.ca/en/open-government-licence-canada'
BASE = 'US-Canada_Boundary_v1.3'


def prepare(archive_path, output_path, metadata_path):
    raw = Path(archive_path).read_bytes()
    if hashlib.sha256(raw).hexdigest() != ARCHIVE_SHA256:
        raise ValueError('IBC archive does not match reviewed v1.3 input')
    metadata = []
    with ZipFile(BytesIO(raw)) as archive:
        for filename in ['Canada_Metadata_v1.3.xml', 'UnitedStates_Metadata_v1.3.xml']:
            contents = archive.read(filename)
            root = ElementTree.fromstring(contents)
            text = ' '.join(' '.join(root.itertext()).split())
            if 'OPEN GOVERNMENT LICENCE' not in text or 'CANADA' not in text:
                raise ValueError(f'Missing reviewed licence in {filename}')
            metadata.append({'file': filename, 'sha256': hashlib.sha256(contents).hexdigest(),
                             'license': 'Open Government Licence - Canada'})
        source_crs = CRS.from_wkt(archive.read(BASE + '.prj').decode())
        if source_crs.to_epsg() != 4269:
            raise ValueError(f'Unexpected IBC CRS: {source_crs}')
        operations = TransformerGroup(source_crs, CRS.from_epsg(4326), always_xy=True,
                                      area_of_interest=AreaOfInterest(-142, 40, -65, 70),
                                      allow_ballpark=False)
        if not operations.transformers:
            raise ValueError('No non-ballpark NAD83 to WGS84 operation is available')
        transform = operations.transformers[0]
        if transform.accuracy < 0 or transform.accuracy > 4:
            raise ValueError('Coordinate operation has insufficient stated accuracy')
        with shapefile.Reader(shp=BytesIO(archive.read(BASE + '.shp')),
                              shx=BytesIO(archive.read(BASE + '.shx')),
                              dbf=BytesIO(archive.read(BASE + '.dbf')),
                              encoding='cp1252') as reader:
            sections = []
            excluded = []
            source_count = 0
            for record in reader.iterShapeRecords():
                attrs = record.record.as_dict()
                number = attrs['SectionNum']
                # This separate line delimits continental shelf/fisheries
                # zones following the 1984 ICJ judgment. Backdating it to 1925
                # would be an anachronism; this atlas does not map EEZs.
                if number == 0:
                    excluded.append({'section': number, 'name': attrs['SectionEng'],
                                     'reason': '1984 continental-shelf and fisheries delimiter; outside this land-border overlay'})
                    continue
                if number not in range(1, 30):
                    raise ValueError(f'Unexpected IBC section: {number}')
                geometry = record.shape.__geo_interface__
                if geometry['type'] != 'LineString':
                    raise ValueError('Expected one continuous line per IBC section')
                source_points = geometry['coordinates']
                coords = [list(transform.transform(x, y, errcheck=True)) for x, y in source_points]
                if len(coords) != len(record.shape.points):
                    raise ValueError('IBC vertices were dropped during conversion')
                source_count += len(coords)
                sections.append({'section': number, 'name': attrs['SectionEng'],
                                 'source_max_scale': attrs['MaxScale'],
                                 'vertex_count': len(coords), 'coordinates': coords})
    sections.sort(key=lambda section: section['section'])
    if [section['section'] for section in sections] != list(range(1, 30)):
        raise ValueError('Incomplete IBC section inventory')
    for first, second in zip(sections, sections[1:]):
        if first['section'] != 26 and first['coordinates'][-1] != second['coordinates'][0]:
            raise ValueError(f'IBC sections do not meet: {first["section"]}/{second["section"]}')
    coordinates = [section['coordinates'] for section in sections]
    all_points = [point for line in coordinates for point in line]
    bbox = [min(p[0] for p in all_points), min(p[1] for p in all_points),
            max(p[0] for p in all_points), max(p[1] for p in all_points)]
    source = {
        'id': 'ibc', 'name': 'International Boundary Commission v1.3',
        'source_url': SOURCE_URL, 'archive_sha256': ARCHIVE_SHA256,
        'publication_date': '2018-04-20', 'reviewed_through': '2026-09-06',
        'license': 'Open Government Licence - Canada', 'license_url': LICENSE_URL,
        'attribution': 'International Boundary Commission — Canada / United States of America Boundary Dataset v1.3. Contains information licensed under the Open Government Licence – Canada.',
        'license_evidence': metadata,
        'source_crs': 'EPSG:4269', 'output_crs': 'EPSG:4326',
        'coordinate_operation': transform.description,
        'coordinate_operation_definition': transform.definition,
        'coordinate_operation_accuracy_m': transform.accuracy,
        'coordinate_note': 'The available NAD83 to WGS84 (1) operation preserves these numeric coordinates with a stated 4 metre transformation accuracy. This does not imply boundary or historical survey accuracy.',
        'temporal_scope': {'from': 1925, 'to': 2026, 'geometry_reference_year': 2018,
                           'status': 'dated-cartographic-reference',
                           'note': 'The 2018 IBC mapping line is used as a detailed reference for the post-1925 treaty boundary. Earlier-year survey positions, subsequent survey revisions, and local river-channel movement are not reconstructed.'},
        'evidence': [
            {'url': 'https://www.internationalboundarycommission.org/en/maps-coordinates/coordinates.php',
             'supports': 'Mapping line generated from NAD83 monument and turning-point coordinates; not for legally defining the boundary.'},
            {'url': 'https://www.internationalboundarycommission.org/en/about/history.php',
             'supports': 'The 1925 treaty made the final listed adjustments at Grand Manan, Lake of the Woods, and between monuments on the 49th parallel. Earlier Alaska and water-boundary changes prevent unqualified backdating.'},
            {'url': 'https://www.icj-cij.org/case/67',
             'supports': 'The Gulf of Maine continental-shelf and fisheries boundary was decided in 1984 and is excluded from this overlay.'},
            {'url': 'https://internationalboundarycommission.org/uploads/joint%20annual%20reports/ibc-2011-report-eng.pdf',
             'supports': 'St. Francis River and Halls Stream are susceptible to stream meandering. A present mapping line cannot certify each historical river channel.'}
        ],
        'excluded_sections': excluded,
        'validation': {'sections': len(sections), 'source_vertices': source_count,
                       'output_vertices': len(all_points), 'simplified': False,
                       'connected_chains': 2, 'bbox': bbox}
    }
    result = {'id': 'ibc-us-canada-post-1925', 'source_id': 'ibc', 'from': 1925, 'to': 2026,
              'country_codes': ['USA', 'CAN'], 'geometry_reference_year': 2018,
              'geometry': {'type': 'MultiLineString', 'coordinates': coordinates},
              'sections': [{k: v for k, v in section.items() if k != 'coordinates'} for section in sections],
              'notes': source['temporal_scope']['note'], 'bbox': bbox}
    for path, content in [(output_path, result), (metadata_path, source)]:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(json.dumps(content, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'IBC: {len(sections)} sections, {source_count} original vertices, two connected chains; no simplification.')


def prepare_partition(land_path, boundary_path, output_path):
    """Fit ownership to the IBC within a narrow strip of unchanged base land.

    Polygonization uses the canonical IBC line. One explicitly recorded Arctic
    endpoint extension closes the line against the generalized fixed coastline.
    Adjacent faces must have opposite owners; each graph component is oriented
    to maximize agreement with existing USA/Canada land. This avoids assigning
    a small coastal face independently from its continental neighbour.
    """
    from shapely import get_parts, line_merge, make_valid, polygonize, union_all
    from shapely.geometry import LineString, Point, mapping, shape
    from shapely.strtree import STRtree

    def polygons(g):
        if g.geom_type == 'Polygon':
            return [g]
        return [p for child in getattr(g, 'geoms', []) for p in polygons(child)]

    land_bytes = Path(land_path).read_bytes()
    originals = {f['properties']['ISO_A3']: union_all(polygons(make_valid(shape(f['geometry']))))
                 for f in json.loads(land_bytes)['features'] if f['properties']['ISO_A3'] in ['USA', 'CAN']}
    if set(originals) != {'USA', 'CAN'}:
        raise ValueError('Fixed base must contain USA and Canada separately')
    mask = union_all(list(originals.values()))
    canonical = shape(json.loads(Path(boundary_path).read_text())['geometry'])
    rays, extensions = [], []
    for chain in get_parts(line_merge(canonical)):
        for endpoint, previous in [(chain.coords[0], chain.coords[1]), (chain.coords[-1], chain.coords[-2])]:
            point = Point(endpoint)
            if not mask.covers(point) or mask.boundary.distance(point) < 1e-8:
                continue
            # The only reviewed mismatch is the 141st-meridian terminus at
            # the Arctic shore. Fail if a later input changes another coast.
            if abs(endpoint[0] + 141.00059138899996) > 1e-8 or abs(endpoint[1] - 69.64661388900004) > 1e-8:
                raise ValueError('Unreviewed IBC endpoint falls inside the fixed coastline')
            dx, dy = endpoint[0] - previous[0], endpoint[1] - previous[1]
            norm = math.hypot(dx, dy)
            ray = LineString([endpoint, (endpoint[0] + dx / norm * .01, endpoint[1] + dy / norm * .01)])
            hits = [p for p in get_parts(ray.intersection(mask.boundary))
                    if p.geom_type == 'Point' and p.distance(point) > 1e-10]
            if not hits:
                raise ValueError('Arctic coastal closure exceeds the reviewed .01-degree cap')
            target = min(hits, key=lambda p: p.distance(point))
            connector = LineString([endpoint, target.coords[0]])
            rays.append(ray)
            extensions.append({'survey_endpoint': list(endpoint), 'coast_endpoint': list(target.coords[0]),
                               'distance_degrees': connector.length, 'max_extension_degrees': .01,
                               'purpose': 'Display alignment with the unchanged generalized coastline; not an additional surveyed boundary segment'})
    if len(extensions) != 1:
        raise ValueError('Expected exactly the reviewed Arctic display connector')
    linework = union_all([mask.boundary, canonical, *rays])
    faces = [f for f in polygonize(get_parts(linework)).geoms if mask.covers(f.representative_point())]
    intended_border = union_all([canonical, *rays]).intersection(mask)
    # Millimetre-scale numerical tolerance, used only for comparing already
    # noded edges; it does not move vertices or construct the partition.
    border_tolerance = intended_border.buffer(1e-8)
    tree = STRtree(faces)
    neighbours = [set() for _ in faces]
    overlap = []
    for i, face in enumerate(faces):
        overlap.append({code: face.intersection(g).area for code, g in originals.items()})
        for match in tree.query(face, predicate='intersects'):
            j = int(match)
            if j <= i:
                continue
            shared = face.boundary.intersection(faces[j].boundary)
            if shared.length > 1e-10 and shared.intersection(border_tolerance).length > 1e-10:
                neighbours[i].add(j)
                neighbours[j].add(i)
    colors, assigned, components = {}, {}, []
    for start in range(len(faces)):
        if start in colors:
            continue
        queue, component = deque([start]), []
        colors[start] = 0
        while queue:
            i = queue.popleft()
            component.append(i)
            for j in neighbours[i]:
                if j not in colors:
                    colors[j] = 1 - colors[i]
                    queue.append(j)
                elif colors[j] == colors[i]:
                    raise ValueError('IBC ownership adjacency is not bipartite')
        score0 = sum(overlap[i]['USA' if colors[i] == 0 else 'CAN'] for i in component)
        score1 = sum(overlap[i]['CAN' if colors[i] == 0 else 'USA'] for i in component)
        if abs(score0 - score1) < 1e-12:
            raise ValueError('Ambiguous IBC ownership component')
        flip = score1 > score0
        for i in component:
            assigned[i] = 'USA' if colors[i] == flip else 'CAN'
        if len(component) > 1:
            components.append({'faces': len(component), 'score_margin_area_degrees2': abs(score0 - score1)})
    partition = {code: union_all([f for i, f in enumerate(faces) if assigned[i] == code]) for code in ['USA', 'CAN']}
    shared = partition['USA'].boundary.intersection(partition['CAN'].boundary)
    missing = intended_border.difference(shared.buffer(1e-8)).length
    extra = shared.difference(border_tolerance).length
    coverage_difference = mask.symmetric_difference(union_all(list(partition.values()))).area
    overlap_area = partition['USA'].intersection(partition['CAN']).area
    if missing > 1e-6 or extra > 1e-6 or coverage_difference > 1e-10 or overlap_area > 1e-10:
        raise ValueError(f'IBC partition failed: missing={missing}, extra={extra}, gap={coverage_difference}, overlap={overlap_area}')
    for code, point in [('USA', (-123.06, 48.99)), ('CAN', (-123.05, 49.005))]:
        if not partition[code].covers(Point(point)):
            raise ValueError(f'Incorrect Point Roberts ownership for {point}')
    # The root annual compositor should replace only this corridor. Applying
    # the full modern USA polygon would silently change the Mexico frontier.
    corridor = canonical.buffer(1, quad_segs=8)
    strip_mask = mask.intersection(corridor)
    strip = {code: g.intersection(strip_mask) for code, g in partition.items()}
    strip_difference = strip_mask.symmetric_difference(union_all(list(strip.values()))).area
    if strip_difference > 1e-10 or strip['USA'].intersection(strip['CAN']).area > 1e-10:
        raise ValueError('IBC corridor no longer tiles the fixed mask')
    result = {'version': 1, 'id': 'ibc-us-canada-ownership-corridor', 'source_id': 'ibc',
              'from': 1925, 'to': 2026, 'geometry_reference_year': 2018,
              'corridor_degrees': 1, 'land_sha256': hashlib.sha256(land_bytes).hexdigest(),
              'boundary_sha256': hashlib.sha256(Path(boundary_path).read_bytes()).hexdigest(),
              'mask': mapping(strip_mask), 'usa': mapping(strip['USA']), 'canada': mapping(strip['CAN']),
              'border': mapping(shared), 'coastal_extensions': extensions,
              'validation': {'faces': len(faces), 'boundary_components': components,
                             'fixed_mask_difference_degrees2': coverage_difference,
                             'overlap_degrees2': overlap_area,
                             'intended_border_length_degrees': intended_border.length,
                             'shared_border_length_degrees': shared.length,
                             'missing_border_length_degrees': missing,
                             'extra_border_length_degrees': extra,
                             'corridor_mask_difference_degrees2': strip_difference,
                             'comparison_tolerance_degrees': 1e-8}}
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    Path(output_path).write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'IBC ownership: {len(faces)} faces; {shared.length:.8f} degrees of matching border; one recorded coastal connector; no overlap.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', required=True)
    parser.add_argument('--out', default='data/patches/annual/ibc-boundary.json')
    parser.add_argument('--metadata', default='data/sources/ibc.json')
    parser.add_argument('--land', help='Decoded fixed National countries GeoJSON; enables ownership partitioning')
    parser.add_argument('--partition-out', default='data/patches/annual/ibc-partition.json')
    args = parser.parse_args()
    prepare(args.archive, args.out, args.metadata)
    if args.land:
        prepare_partition(args.land, args.out, args.partition_out)
