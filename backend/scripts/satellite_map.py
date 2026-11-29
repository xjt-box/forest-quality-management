"""Georeferenced satellite map with parcel-interior labels and cached imagery."""
import hashlib
import io
import json
import math
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageStat

SERVICE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
HALF = math.pi * 6378137


def rounded_scale(value):
    """Readable approximate denominator using standard integer scale steps."""
    if not math.isfinite(value) or value <= 0:
        raise ValueError('Scale denominator must be finite and positive')
    power = 10 ** math.floor(math.log10(value))
    return max(1, round(min([1, 2, 2.5, 5, 10], key=lambda step: abs(step * power - value)) * power))


def mercator(point):
    lon, lat = point[:2]
    if not (math.isfinite(lon) and math.isfinite(lat) and -180 <= lon <= 180 and -85 <= lat <= 85):
        raise ValueError('Satellite map requires WGS84 longitude/latitude coordinates')
    return 6378137 * math.radians(lon), 6378137 * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def polygons(geometry):
    kind = (geometry or {}).get('type')
    coordinates = (geometry or {}).get('coordinates', [])
    if kind == 'Polygon':
        return [coordinates]
    if kind == 'MultiPolygon':
        return coordinates
    return []


def ring_area(ring):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))) / 2


def inside(point, ring):
    x, y = point
    hit = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            hit = not hit
    return hit


def clearance(point, polygon):
    x, y = point
    nearest = float('inf')
    for ring in polygon:
        for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
            nearest = min(nearest, math.hypot(x - ax - t * dx, y - ay - t * dy))
    return nearest if inside(point, polygon[0]) and not any(inside(point, hole) for hole in polygon[1:]) else -nearest


def label_point(polygon):
    """Scanline seeds guarantee an interior anchor, then refine its clearance."""
    ring = polygon[0]
    xs, ys = zip(*ring)
    best, best_distance = ring[0], -1
    for row in range(1, 31):
        y = min(ys) + (max(ys) - min(ys)) * row / 31
        intersections = sorted(ax + (y - ay) * (bx - ax) / (by - ay)
                               for boundary in polygon for (ax, ay), (bx, by) in zip(boundary, boundary[1:] + boundary[:1])
                               if (ay > y) != (by > y))
        for left, right in zip(intersections[::2], intersections[1::2]):
            point = ((left + right) / 2, y)
            distance = clearance(point, polygon)
            if distance > best_distance:
                best, best_distance = point, distance
    step = max(max(xs) - min(xs), max(ys) - min(ys)) / 10
    while step > 0.5:
        for dx, dy in [(0, 0), (-step, 0), (step, 0), (0, -step), (0, step)]:
            point = best[0] + dx, best[1] + dy
            distance = clearance(point, polygon)
            if distance > best_distance:
                best, best_distance = point, distance
        step /= 2
    return best


def make_satellite_map(features, target, cache, font, project_name, width=1600, height=1100, framed=True):
    rows = []
    for feature in features:
        parts = [[[mercator(point) for point in ring] for ring in polygon if len(ring) >= 3]
                 for polygon in polygons(feature.get('geometry'))]
        parts = [part for part in parts if part]
        if not parts:
            continue
        props = feature.get('properties', {})
        plot_id = next((str(props[key]) for key in ['XIAO_BAN', '小班号', 'smallClassId', 'OBJECTID'] if props.get(key) is not None), str(len(rows) + 1))
        rows.append((plot_id, parts))
    if not rows:
        return False
    points = [point for _, parts in rows for polygon in parts for ring in polygon for point in ring]
    xs, ys = zip(*points)
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    # Level 18 is the highest available imagery here; permit at most 2x resampling.
    span_x = max((max(xs) - min(xs)) * 1.28, (max(ys) - min(ys)) * 1.28 * width / height,
                 2 * HALF / (256 * 2 ** 18) * width / 2)
    span_y = span_x * height / width
    bbox = [cx - span_x / 2, cy - span_y / 2, cx + span_x / 2, cy + span_y / 2]
    zoom = max(0, min(18, math.ceil(math.log2(2 * HALF / (256 * span_x / width)))))
    resolution = 2 * HALF / (256 * 2 ** zoom)
    tile_span = resolution * 256
    left, right = math.floor((bbox[0] + HALF) / tile_span), math.floor((bbox[2] + HALF) / tile_span)
    top, bottom = math.floor((HALF - bbox[3]) / tile_span), math.floor((HALF - bbox[1]) / tile_span)
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    canvas = Image.new('RGB', ((right - left + 1) * 256, (bottom - top + 1) * 256))

    def tile(pair):
        x, y = pair
        path = cache / f'{zoom}-{x}-{y}.jpg'
        if path.exists():
            raw = path.read_bytes()
        else:
            request = urllib.request.Request(f'{SERVICE}/tile/{zoom}/{y}/{x}', headers={'User-Agent': 'ForestQualityReport/1.0'})
            with urllib.request.urlopen(request, timeout=8) as response:
                raw = response.read()
        bitmap = Image.open(io.BytesIO(raw)).convert('RGB')
        stats = ImageStat.Stat(bitmap)
        # Esri returns an HTTP 200 gray 'Map data not yet available' placeholder.
        if max(stats.mean) - min(stats.mean) < 1 and max(stats.stddev) < 12:
            raise ValueError(f'No satellite imagery available for tile {zoom}/{y}/{x}')
        if not path.exists():
            path.write_bytes(raw)
        return x, y, bitmap

    # Reuse a georeferenced local mosaic when it covers the requested extent.
    # This also makes PDF generation independent of browser/network tile access.
    mosaic = None
    fallback = None
    manifest_root = cache.parent.parent.parent / 'frontend' / 'public' / 'map-base'
    for manifest in manifest_root.glob('*.json'):
        meta = json.loads(manifest.read_text(encoding='utf-8'))
        extent = meta.get('bbox3857', [])
        source = manifest.parent / meta.get('image', '')
        if (len(extent) == 4 and source.is_file() and extent[0] <= min(xs) and extent[1] <= min(ys)
                and extent[2] >= max(xs) and extent[3] >= max(ys)
                and max(xs) - min(xs) < extent[2] - extent[0] and max(ys) - min(ys) < extent[3] - extent[1]):
            fitted_span = min(span_x, extent[2] - extent[0], (extent[3] - extent[1]) * width / height)
            if fitted_span < max(max(xs) - min(xs), (max(ys) - min(ys)) * width / height) * 1.02:
                continue
            span_x, span_y = fitted_span, fitted_span * height / width
            bbox = [cx - span_x / 2, cy - span_y / 2, cx + span_x / 2, cy + span_y / 2]
            left_x = max(extent[0], min(bbox[0], extent[2] - span_x))
            bottom_y = max(extent[1], min(bbox[1], extent[3] - span_y))
            bbox = [left_x, bottom_y, left_x + span_x, bottom_y + span_y]
            mosaic = Image.open(source).convert('RGB')
            crop = ((bbox[0] - extent[0]) / (extent[2] - extent[0]) * mosaic.width,
                    (extent[3] - bbox[3]) / (extent[3] - extent[1]) * mosaic.height,
                    (bbox[2] - extent[0]) / (extent[2] - extent[0]) * mosaic.width,
                    (extent[3] - bbox[1]) / (extent[3] - extent[1]) * mosaic.height)
            fallback = (mosaic, extent)
            if crop[2] - crop[0] < width / 2:
                mosaic = None
            break
    if mosaic is None:
        # Local fitting may have shifted the extent; tile indices must match it.
        left, right = math.floor((bbox[0] + HALF) / tile_span), math.floor((bbox[2] + HALF) / tile_span)
        top, bottom = math.floor((HALF - bbox[3]) / tile_span), math.floor((HALF - bbox[1]) / tile_span)
        canvas = Image.new('RGB', ((right - left + 1) * 256, (bottom - top + 1) * 256))
        try:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for x, y, bitmap in pool.map(tile, [(x, y) for x in range(left, right + 1) for y in range(top, bottom + 1)]):
                    canvas.paste(bitmap, ((x - left) * 256, (y - top) * 256))
            crop = ((bbox[0] + HALF) / resolution - left * 256, (HALF - bbox[3]) / resolution - top * 256,
                    (bbox[2] + HALF) / resolution - left * 256, (HALF - bbox[1]) / resolution - top * 256)
            mosaic = canvas
        except Exception:
            if fallback is None:
                raise
            mosaic, extent = fallback
            span_x = min(max(span_x, (extent[2] - extent[0]) / mosaic.width * width / 2),
                         extent[2] - extent[0], (extent[3] - extent[1]) * width / height)
            span_y = span_x * height / width
            bx = max(extent[0], min(cx - span_x / 2, extent[2] - span_x))
            by = max(extent[1], min(cy - span_y / 2, extent[3] - span_y))
            bbox = [bx, by, bx + span_x, by + span_y]
            crop = ((bx - extent[0]) / (extent[2] - extent[0]) * mosaic.width,
                    (extent[3] - bbox[3]) / (extent[3] - extent[1]) * mosaic.height,
                    (bbox[2] - extent[0]) / (extent[2] - extent[0]) * mosaic.width,
                    (extent[3] - by) / (extent[3] - extent[1]) * mosaic.height)
    bitmap = mosaic.transform((width, height), Image.Transform.EXTENT, crop, resample=Image.Resampling.BICUBIC)
    draw = ImageDraw.Draw(bitmap)

    def pixel(point):
        return (point[0] - bbox[0]) / span_x * width, (bbox[3] - point[1]) / span_y * height

    labels = []
    for plot_id, parts in rows:
        projected = [[[pixel(point) for point in ring] for ring in polygon] for polygon in parts]
        for polygon in projected:
            for ring in polygon:
                draw.line(ring + ring[:1], fill='#FF2020', width=3, joint='curve')
        anchor = label_point(max(projected, key=lambda polygon: ring_area(polygon[0])))
        labels.append((plot_id, anchor))
    occupied, metadata = [], []
    for plot_id, (x, y) in labels:
        label_width = draw.textlength(plot_id, font=font(18)) + 12
        candidates = [(0, 0)] + [(dx, dy) for distance in range(30, 301, 30)
                                               for dx, dy in [(0, -distance), (0, distance), (-distance, 0), (distance, 0), (-distance, -distance), (distance, distance)]]
        for dx, dy in candidates:
            box = x + dx - label_width / 2, y + dy - 15, x + dx + label_width / 2, y + dy + 15
            if box[0] < 5 or box[1] < 5 or box[2] > width - 5 or box[3] > height - 5:
                continue
            if not any(box[0] < old[2] + 4 and box[2] > old[0] - 4 and box[1] < old[3] + 4 and box[3] > old[1] - 4 for old in occupied):
                break
        if dx or dy:
            draw.line([(x, y), (x + dx, y + dy)], fill='#FF2020', width=2)
            draw.ellipse((x - 3, y - 3, x + 3, y + 3), fill='#FF2020')
        draw.rounded_rectangle(box, radius=3, fill='#17231C', outline='white', width=1)
        draw.text((x + dx, y + dy), plot_id, font=font(18), fill='white', anchor='mm')
        occupied.append(box)
        metadata.append({'plotId': plot_id, 'anchor': [x, y], 'labelBox': box, 'leader': bool(dx or dy)})
    draw.rectangle((20, 20, 94, 122), fill='white')
    draw.text((56, 40), 'N', font=font(23), fill='black', anchor='mm')
    draw.polygon([(57, 57), (43, 106), (57, 91), (72, 106)], fill='black')
    latitude = 2 * math.atan(math.exp(cy / 6378137)) - math.pi / 2
    ground_width = span_x * math.cos(latitude)
    # A4 landscape minus two 1.8 cm margins gives a 26.1 cm printed map.
    printed_width = 0.15 if framed else 0.261
    scale_denominator = round(ground_width / printed_width)
    draw.rectangle((108, 20, 600, 95), fill='white')
    draw.text((126, 34), f'比例尺 约 1:{rounded_scale(scale_denominator):,}', font=font(29), fill='black')
    distance = 10 ** math.floor(math.log10(ground_width / 6))
    length = distance / ground_width * width
    draw.rectangle((20, height - 90, 50 + length, height - 20), fill='white')
    draw.line([(32, height - 60), (32 + length, height - 60)], fill='black', width=4)
    draw.text((32, height - 52), f'{distance:g} m', font=font(19), fill='black')
    output = Image.new('RGB', (width, height + 145), 'white')
    output.paste(bitmap, (0, 70))
    caption = ImageDraw.Draw(output)
    caption.text((22, 15), '小班空间分布图', font=font(30, True), fill='#17231C')
    caption.text((22, height + 80), 'Esri World Imagery and contributors | 红线：上传小班边界 | 编号：原始小班号', font=font(17), fill='#333333')
    caption.text((22, height + 109), f'小班数：{len(rows)}；影像拍摄日期未核验；仅作设计定位参考。', font=font(17), fill='#333333')
    (output if framed else bitmap).save(target, optimize=True)
    Path(target).with_suffix('.json').write_text(json.dumps({'basemap': SERVICE, 'bbox3857': bbox, 'labels': metadata,
        'sourcePixels': [round(crop[2] - crop[0]), round(crop[3] - crop[1])],
        'printedWidthMm': round(printed_width * 1000), 'scaleDenominator': scale_denominator,
        'displayScaleDenominator': rounded_scale(scale_denominator)}, ensure_ascii=False, indent=2), encoding='utf-8')
    return True
