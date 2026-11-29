"""Appendix map assets: administrative layout and one satellite map per parcel."""
import json
import sys
import math
from pathlib import Path

from PIL import Image, ImageDraw
from satellite_map import label_point, make_satellite_map, mercator, polygons, ring_area, rounded_scale

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.python-packages'))


def feature_id(feature):
    props = feature.get('properties', {})
    return str(next((props[key] for key in ['XIAO_BAN', '小班号', 'smallClassId', 'OBJECTID'] if props.get(key) not in (None, '')), ''))


def layout_map(features, admin, target, font, name):
    width, height = 2400, 1480
    image = Image.new('RGB', (width, height), 'white')
    draw = ImageDraw.Draw(image)
    county_name = admin.get('metadata', {}).get('countyName', '')
    draw.text((width / 2, 48), county_name + ' ' + name + ' 作业设计布局图', anchor='mm', fill='black', font=font(36, True))
    draw.rectangle((45, 90, width - 45, height - 95), outline='black', width=2)
    rows = []
    for feature in admin['features']:
        parts = [[[mercator(point) for point in ring] for ring in polygon] for polygon in polygons(feature['geometry'])]
        if parts:
            rows.append((feature, parts))
    points = [point for _, parts in rows for polygon in parts for ring in polygon for point in ring]
    if not points:
        raise ValueError('Administrative boundary has no valid polygons')
    xs, ys = zip(*points)
    scale = min(1900 / (max(xs) - min(xs)), 1130 / (max(ys) - min(ys)))
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2

    def xy(point):
        return 1170 + (point[0] - cx) * scale, 735 - (point[1] - cy) * scale

    palette = ['#f3dce6', '#e0efd9', '#dce9f3', '#f5e8cd', '#e6dff2', '#d9eee9']
    # Render the dissolved outer county boundary separately from township lines.
    from shapely.geometry import shape, mapping
    from shapely.ops import unary_union
    county = mapping(unary_union([shape(feature['geometry']) for feature, _ in rows]))
    for polygon in polygons(county):
        ring = [xy(mercator(p)) for p in polygon[0]]
        draw.line(ring + ring[:1], fill='#777777', width=9, joint='curve')
    town_labels = []
    for index, (feature, parts) in enumerate(rows):
        projected = [[[xy(point) for point in ring] for ring in polygon] for polygon in parts]
        for polygon in projected:
            draw.polygon(polygon[0], fill=palette[index % len(palette)], outline='#999999', width=2)
            for hole in polygon[1:]:
                draw.polygon(hole, fill='white', outline='#999999', width=1)
        anchor = label_point(max(projected, key=lambda p: ring_area(p[0])))
        props = feature.get('properties', {})
        label = props.get('name') or props.get('乡') or props.get('Name') or props.get('township') or ''
        town_labels.append((anchor, str(label)))
    parcel_towns, anchors = {}, []
    for feature in features:
        parts = polygons(feature.get('geometry'))
        if not parts:
            continue
        # Associate by real spatial intersection rather than historic township codes.
        geometry = shape(feature['geometry'])
        point = geometry.representative_point()
        anchors.append((feature_id(feature), xy(mercator((point.x, point.y)))))
        matches = [(geometry.intersection(shape(town['geometry'])).area, town) for town, _ in rows]
        area, town = max(matches, key=lambda item: item[0])
        if area > 0:
            props = town.get('properties', {})
            parcel_towns[feature_id(feature)] = props.get('name') or props.get('乡', '')
    occupied = []
    for (x, y), label in town_labels:
        tw = draw.textlength(label, font=font(27))
        for dy in [0, -32, 32, -64, 64]:
            box = (x - tw / 2, y + dy - 16, x + tw / 2, y + dy + 16)
            if not any(box[0] < b[2] and box[2] > b[0] and box[1] < b[3] and box[3] > b[1] for b in occupied):
                break
        draw.text((x, y + dy), label, font=font(27), fill='black', anchor='mm', stroke_width=1, stroke_fill='white')
        occupied.append(box)
    draw.text((2210, 140), 'N', font=font(28), fill='black', anchor='mm')
    draw.polygon([(2210, 170), (2196, 220), (2210, 207), (2224, 220)], fill='black')
    latitude = 2 * math.atan(math.exp(cy / 6378137)) - math.pi / 2
    # Each parcel is a point at its true interior location on the county map.
    printed_width = min(0.261, 0.15 * width / height)
    denominator = round(2400 / scale * math.cos(latitude) / printed_width)
    draw.text((2210, 260), f'约 1:{rounded_scale(denominator):,}', font=font(29), fill='black', anchor='mm')
    labels = [{'plotId': parcel_id, 'anchor': [ax, ay]} for parcel_id, (ax, ay) in anchors]
    for _, (ax, ay) in anchors:
        draw.ellipse((ax - 4, ay - 4, ax + 4, ay + 4), fill='#ee1111')
    bar_length = 5000 / math.cos(latitude) * scale
    draw.line((100, 1290, 100 + bar_length, 1290), fill='black', width=4)
    for x in [100, 100 + bar_length]:
        draw.line((x, 1282, x, 1298), fill='black', width=3)
    draw.text((100, 1305), '5 km', font=font(22), fill='black')
    draw.rectangle((1940, 1125, 2290, 1330), fill='white', outline='black', width=1)
    draw.text((1970, 1145), '图例', font=font(26, True), fill='black')
    for index, (color, label, line_width) in enumerate([('#ff2020', '项目小班位置', 4), ('#777777', '县界', 7), ('#999999', '乡镇（场）界', 2)]):
        y = 1200 + index * 43
        if index == 0:
            draw.ellipse((1999, y - 5, 2009, y + 5), fill=color)
        else:
            draw.line((1970, y, 2040, y), fill=color, width=line_width)
        draw.text((2060, y), label, font=font(22), fill='black', anchor='lm')
    draw.text((60, height - 66), f'共 {len(anchors)} 个小班；每班一个红点，按真实地理位置标注。县乡界：china_geo_data 公开示意资料，以主管部门资料为准。', font=font(20), fill='#444444')
    image.save(target, optimize=True)
    target.with_suffix('.json').write_text(json.dumps({'parcelCount': len(anchors),
        'parcelIds': [item[0] for item in anchors], 'countyScale': denominator,
        'displayScaleDenominator': rounded_scale(denominator),
        'layoutStyle': 'single-administrative-map', 'parcelSymbol': 'point-only', 'labels': labels,
        'mapCenter': [cx, cy], 'pixelCenter': [1170, 735], 'pixelsPerMercatorMetre': scale}, ensure_ascii=False, indent=2), encoding='utf-8')
    return parcel_towns


def build_appendix_maps(root, payload, output, features, font):
    selected = {str(plan['smallClassId']) for plan in payload.get('plans', [])}
    features = [feature for feature in features if feature_id(feature) in selected]
    county_codes = {str(feature.get('properties', {}).get('XIAN', ''))[:6] for feature in features}
    manifest = {'layout': '', 'parcels': [], 'warnings': []}
    missing = selected - {feature_id(feature) for feature in features}
    if missing:
        manifest['warnings'].append('以下小班缺少可匹配空间边界，未生成附图：' + '、'.join(sorted(missing)))
    towns = {}
    if len(county_codes) == 1:
        code = next(iter(county_codes))
        admin_path = root / 'resources' / 'admin-boundaries' / f'{code}.json'
        if admin_path.exists():
            admin = json.loads(admin_path.read_text(encoding='utf-8'))
            towns = layout_map(features, admin, output / 'appendix-layout.png', font, payload['project']['name'])
            manifest.update(layout='assets/appendix-layout.png', boundarySource=admin.get('metadata', {}))
    if not manifest['layout']:
        manifest['warnings'].append('缺少与上传区域匹配的县乡行政边界文件，无法生成县乡布局图。')
    cache = root / 'local-data' / 'map-tile-cache'
    for index, feature in enumerate(features):
        filename = f'appendix-parcel-{index + 1:03d}.jpg'
        try:
            make_satellite_map([feature], output / filename, cache, font, '', width=2400, height=1000, framed=False)
        except Exception as error:
            raise RuntimeError(f'小班 {feature_id(feature)} 卫星附图生成失败：{error}') from error
        manifest['parcels'].append({'smallClassId': feature_id(feature), 'image': 'assets/' + filename,
                                    'township': towns.get(feature_id(feature), '')})
    (output / 'appendix-maps.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
