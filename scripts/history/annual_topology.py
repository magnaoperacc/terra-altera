"""Deterministic territory ownership before extracting annual border linework.

Aggregate empires are metadata, not an additional layer of overlapping land.
Precision is normalized BEFORE overlays (about a centimetre at the equator),
never after clipping to the app's unchanged coastline. Border evidence comes
only from the selected year's territories, never from a different year's lines.
"""
from shapely import make_valid, union_all, set_precision


GRID = 1e-7


def polygons(g):
    if g.geom_type == 'Polygon':
        return [g]
    if hasattr(g, 'geoms'):
        return [p for child in g.geoms for p in polygons(child)]
    return []


def polygonal(g):
    return set_precision(union_all(polygons(make_valid(g))), GRID)


def resolve_territories(selected, entries, display_name):
    """Resolve patches first; retain explicit territorial components of empires.

    The native Components field identifies aggregate duplicates. Excluding those
    records also prevents an old empire aggregate resurrecting land removed by
    a dated correction. Within equal source priority, smaller territories win
    their source overlap, with stable IDs breaking ties. All losses are logged;
    this deterministic rendering precedence is not a sovereignty judgement.
    """
    ordered, omitted = [], []
    for i in selected:
        e = entries[i]
        if e.get('components'):
            omitted.append(e['id'])
            continue
        ordered.append({'name': display_name(e['name']), 'id': e['id'], 'members': [i], 'g': e['g'],
                        'priority': e.get('priority', 100 if e['source_id'] == 'ohm' else 0)})
    ordered.sort(key=lambda e: (-e['priority'], e['g'].area, e['id']))
    owners, losses = [], []
    for e in ordered:
        g = e['g']
        # Only touch intersecting territories. This keeps the detailed regional
        # overlays independent of distant parts of the world's geometry.
        neighbours = [owner for owner in owners if owner['g'].intersects(g)]
        if neighbours:
            occupied = union_all([owner['g'] for owner in neighbours])
            clipped = polygonal(g.difference(occupied))
            lost = g.area - clipped.area
            if lost > 1e-9:
                losses.append({'loser': e['id'], 'winners': [n['id'] for n in neighbours
                    if g.intersection(n['g']).area > 1e-9], 'area_degrees2': lost})
            g = clipped
        if not g.is_empty:
            owners.append({**e, 'g': g})
    # Dissolve AFTER spatial precedence: an island correction must not upgrade
    # the priority of its country's unrelated mainland and swallow enclaves.
    groups = {}
    for owner in owners:
        name = owner['name']
        if name not in groups:
            groups[name] = {**owner, 'members': [], 'shapes': []}
        group = groups[name]
        group['members'].extend(owner['members'])
        group['shapes'].append(owner['g'])
        group['id'] = min(group['id'], owner['id'])
        group['priority'] = max(group['priority'], owner['priority'])
    merged = []
    for group in groups.values():
        group['g'] = polygonal(union_all(group.pop('shapes')))
        merged.append(group)
    return merged, {'omitted_aggregates': omitted, 'overlap_resolutions': losses}


def shared_borders(owners):
    """Only an edge separating two owners is a political boundary.

    Pairwise intersections avoid subtracting a differently-noded world union
    from the candidate network, which can leave floating-point slivers. They
    also exclude empty raster holes and artificial source coastlines entirely.
    """
    edges = []
    for i, owner in enumerate(owners):
        boundary = owner['g'].boundary
        for neighbour in owners[:i]:
            if owner['g'].intersects(neighbour['g']):
                edge = boundary.intersection(neighbour['g'].boundary)
                if edge.length:
                    edges.append(edge)
    return union_all(edges)
