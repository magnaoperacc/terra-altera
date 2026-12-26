"""Audit annual ownership and render geometry. Requires the history build Shapely environment."""
import argparse,hashlib,json,sys,time
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
from shapely import STRtree,union_all,line_merge,get_coordinates,points,distance
from shapely.geometry import shape,LineString,box

repo=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--input',type=Path,required=True)
parser.add_argument('--output',type=Path,default=repo/'data/sources/ANNUAL_GEOMETRY_AUDIT.json')
args=parser.parse_args()
sys.path.insert(0,str(repo/'scripts/history'))
from annual_topology import polygonal
started=time.monotonic()
source=args.input
raw=source.read_bytes();data=json.loads(raw)
assert data.get('generalizations'), 'Waiting for the final build containing generalizations'
assert data['years']==list(range(1900,2027))
records=data['records'];geometries=[shape(r['geometry']) for r in records]
assert len({r['id'] for r in records})==len(records), 'Duplicate annual record IDs'
invalid=[i for i,g in enumerate(geometries) if not g.is_valid or g.is_empty]
assert not invalid,invalid
interiors={};pairs={};seen={};results={};failures=[]
maximum_overlap=maximum_inside=0;checked_pairs=checked_owners=0;precision_slivers=[]
for year in data['years']:
 frame=data['frames'][str(year)];ids=frame['entities'];signature=tuple(ids)
 if signature in seen:
  previous=seen[signature]
  assert frame['lines']==data['frames'][str(previous)]['lines'], 'Same owners but different border lines'
  results[str(year)]={**results[str(previous)],'reused_geometry_from':previous}
  continue
 seen[signature]=year
 local=[geometries[i] for i in ids];tree=STRtree(local)
 lines=[LineString(coords) for coords in frame['lines']];line_tree=STRtree(lines)
 frame_overlap=frame_inside=0
 for j,g in enumerate(local):
  record_index=ids[j]
  for k in tree.query(g,predicate='intersects'):
   k=int(k)
   if k>=j:continue
   key=tuple(sorted((record_index,ids[k])))
   if key not in pairs:pairs[key]=g.intersection(local[k]).area
   overlap=pairs[key];checked_pairs+=1;frame_overlap=max(frame_overlap,overlap)
   if overlap>1e-8:
    surviving=g.intersection(local[k]).buffer(-2e-7).area
    detail={'year':year,'records':list(key),'area_degrees2':overlap,'area_after_inward_2e_7_degrees':surviving}
    if surviving>1e-12:failures.append({'check':'overlap',**detail})
    else:precision_slivers.append(detail)
  if record_index not in interiors:interiors[record_index]=g.buffer(-1e-6)
  interior=interiors[record_index];checked_owners+=1
  candidates=line_tree.query(interior,predicate='intersects')
  inside=sum(lines[int(k)].intersection(interior).length for k in candidates)
  frame_inside=max(frame_inside,inside)
  if inside>1e-8:failures.append({'year':year,'check':'interior_line','record':record_index,'name':records[record_index]['name'],'length_degrees':inside})
 maximum_overlap=max(maximum_overlap,frame_overlap);maximum_inside=max(maximum_inside,frame_inside)
 results[str(year)]={'owners':len(ids),'max_pair_overlap_degrees2':frame_overlap,'max_interior_border_length_degrees':frame_inside}
 print(f'{year}: checked {len(ids)} owners; overlap={frame_overlap:.3g}, inside={frame_inside:.3g}; {time.monotonic()-started:.1f}s',flush=True)

tianjin_rule=next(rule for rule in data['generalizations'] if rule['id']=='tianjin-municipal-concessions-source-scale')
tianjin=box(*tianjin_rule['bbox']);city=[]
for year in range(1900,1912):
 frame=data['frames'][str(year)];foreign=[]
 for i in frame['entities']:
  if records[i]['name']=='Qing Dynasty':continue
  area=geometries[i].intersection(tianjin).area
  if area>1e-8:foreign.append({'name':records[i]['name'],'record':i,'area_degrees2':area})
 city.append({'year':year,'foreign_territory_area_degrees2':sum(f['area_degrees2'] for f in foreign),'foreign_records':foreign})
 if foreign:failures.append({'year':year,'check':'tianjin_generalization','foreign':foreign})

ibc_raw=(repo/'data/patches/annual/ibc-partition.json').read_bytes();ibc=json.loads(ibc_raw)
expected={side:polygonal(shape(ibc[side])) for side in ['usa','canada']}
expected_shared=line_merge(expected['usa'].boundary.intersection(expected['canada'].boundary))
border_coords=get_coordinates(expected_shared)
# Endpoints and midpoints of every constituent segment verify the emitted
# frontier without costly world-wide polygon buffering.
sample_coords=[]
for line in expected_shared.geoms if hasattr(expected_shared,'geoms') else [expected_shared]:
 coords=np.asarray(line.coords);sample_coords.extend(coords);sample_coords.extend((coords[:-1]+coords[1:])/2)
sample_points=points(np.asarray(sample_coords))
ibc_checked={};ibc_years=[];ibc_tolerance=2e-7
for year in range(1925,2027):
 frame=data['frames'][str(year)];sides={}
 for i in frame['entities']:
  for side in ['usa','canada']:
   if any(s.startswith('ibc-'+side+'-') for s in records[i]['source_records']):sides[side]=i
 assert set(sides)=={'usa','canada'},(year,sides)
 signature=tuple(sides[side] for side in ['usa','canada'])
 if signature not in ibc_checked:
  actual_shared=line_merge(geometries[sides['usa']].boundary.intersection(geometries[sides['canada']].boundary))
  missing={side:expected[side].difference(geometries[sides[side]]).area for side in ['usa','canada']}
  lost_border=expected_shared.difference(actual_shared).length
  # Every expected shared line must also survive the emitted render network.
  candidates=[LineString([a,b]) for coords in frame['lines'] for a,b in zip(coords,coords[1:]) if a!=b]
  tree=STRtree(candidates)
  nearest=tree.nearest(sample_points)
  maximum_render_distance=float(np.max(distance(sample_points,np.asarray(candidates,dtype=object)[nearest])))
  result={'records':sides,'missing_ownership_area_degrees2':missing,'missing_shared_border_length_degrees':lost_border,'rendered_border_samples':len(sample_points),'max_sample_distance_to_rendered_border_degrees':maximum_render_distance}
  ibc_checked[signature]=result
  print(f'IBC {year}: owner pair checked; {time.monotonic()-started:.1f}s',flush=True)
  if max(missing.values())>1e-8 or lost_border>1e-5 or maximum_render_distance>ibc_tolerance:failures.append({'year':year,'check':'ibc_partition',**result})
 ibc_years.append({'year':year,**ibc_checked[signature]})

report={'version':1,'created_utc':datetime.now(timezone.utc).isoformat(),
 'scope':'Structural GIS validation of the unpacked annual render dataset; not a certification of historical accuracy.',
 'input':{'path':str(source),'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'years':data['years'],'records':len(records),'boundary_method':data['boundary_method']},
 'packed_asset':{'path':'public/data/history/world-1900-2026.json','sha256':hashlib.sha256((repo/'public/data/history/world-1900-2026.json').read_bytes()).hexdigest()},
 'passed':not failures,'runtime_seconds':round(time.monotonic()-started,3),
 'checks':{'all_127_years_present':True,'record_ids_unique':True,'all_record_geometries_valid_nonempty':True,
 'unique_ownership_frames':len(seen),'owner_frame_checks':checked_owners,'pair_checks':checked_pairs,'unique_pair_intersections':len(pairs),
 'maximum_pair_overlap_degrees2':maximum_overlap,'maximum_interior_border_length_degrees':maximum_inside,
 'interior_buffer_degrees':1e-6,'raw_overlap_reporting_threshold_degrees2':1e-8,'overlap_inward_tolerance_degrees':2e-7,'overlap_after_inward_tolerance_failure_threshold_degrees2':1e-12,'interior_length_failure_threshold_degrees':1e-8},
 'precision_scale_overlap_slivers':precision_slivers,
 'annual_results':results,'tianjin_1900_1911':city,
 'ibc_partition':{'input_sha256':hashlib.sha256(ibc_raw).hexdigest(),'years_checked':len(ibc_years),'unique_owner_pairs':len(ibc_checked),'comparison_tolerance_degrees':ibc_tolerance,'results':ibc_years},
 'failures':failures,
 'limitations':['Ownership precedence is deterministic source conflict resolution and does not establish legal sovereignty or historical control.',
 'Tianjin checks validate the documented omission of municipal-scale concession outlines; they do not assert that historical concessions were absent.',
 'IBC checks validate consistency between the fixed-land ownership corridor and rendered linework. Its 2018 geometry is not a reconstruction of earlier local river channels.',
 '2025 and 2026 retain explicitly marked 2024 geometry; current surveyed changes are not certified.',
 'This audit does not compare every national frontier in every year against a dated map or treaty.']}
target=args.output;target.write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'passed':report['passed'],'runtime_seconds':report['runtime_seconds'],'unique_frames':len(seen),'failures':failures,'output':str(target)}),flush=True)
sys.exit(0 if report['passed'] else 1)
