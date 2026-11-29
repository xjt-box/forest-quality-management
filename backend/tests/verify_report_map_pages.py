"""Verify the actual exported pages, parcel associations and data table contents."""
import json
import math
import re
import sys
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, ImageDraw, ImageFont, ImageStat
from pypdf import PdfReader

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'backend/scripts'))
from satellite_map import rounded_scale
sys.path.insert(0, str(root / 'backend' / '.python-packages'))
from shapely.geometry import Point, shape

export = Path(sys.argv[1])
pdf_path = export / '经营方案与作业设计报告.pdf'
markdown = (export / '经营方案与作业设计.md').read_text(encoding='utf-8')
plates = [json.loads(line[len(r'\mapplate{'):-1]) for line in markdown.splitlines() if line.startswith(r'\mapplate{')]
assert len(plates) == 21, len(plates)
reader = PdfReader(pdf_path)
pages = [''.join((page.extract_text() or '').split()) for page in reader.pages]
blank = [index + 1 for index, page in enumerate(reader.pages)
         if (not pages[index] or re.fullmatch(r'(?:\d+|[IVXLCDM]+)', pages[index])) and not list(page.images)]
assert not blank, f'Blank pages: {blank}'
positions = []
for plate in plates:
    title = ''.join(plate['title'].split())
    # A TOC entry also contains the title; take its final, actual page occurrence.
    matches = [index for index, text in enumerate(pages) if title in text]
    assert matches, title
    index = matches[-1]
    assert reader.pages[index].mediabox.width > reader.pages[index].mediabox.height
    assert list(reader.pages[index].images), f'No map on {title}'
    for header in plate.get('headers', []):
        assert ''.join(header.split()) in pages[index], f'Missing header {header}: {title}'
    for value in plate.get('row', []):
        if str(value).strip():
            assert ''.join(str(value).split()) in pages[index], f'Missing data {value}: {title}'
    positions.append(index)
assert len(set(positions)) == 21, positions
assert positions == list(range(positions[0], positions[0] + 21)), positions
features = json.loads(next((root / 'local-data/uploads/FQ-20261021-001').glob('*.geojson')).read_text(encoding='utf-8'))['features']
by_id = {feature['properties']['XIAO_BAN']: feature for feature in features}
layout_meta = json.loads((export / plates[0]['image']).with_suffix('.json').read_text(encoding='utf-8'))
assert layout_meta['parcelCount'] == len(plates) - 1
assert set(layout_meta['parcelIds']) == {plate['row'][4] for plate in plates[1:]}
assert layout_meta['countyScale'] > 0
assert layout_meta['displayScaleDenominator'] == rounded_scale(layout_meta['countyScale'])
assert layout_meta['layoutStyle'] == 'single-administrative-map'
assert layout_meta['parcelSymbol'] == 'point-only'
assert all('label' not in item for item in layout_meta['labels'])
assert len(layout_meta['labels']) == len(plates) - 1
for label in layout_meta['labels']:
    px, py = label['anchor']
    cx, cy = layout_meta['mapCenter']
    ox, oy = layout_meta['pixelCenter']
    scale = layout_meta['pixelsPerMercatorMetre']
    mx, my = cx + (px - ox) / scale, cy - (py - oy) / scale
    point = Point(math.degrees(mx / 6378137), math.degrees(2 * math.atan(math.exp(my / 6378137)) - math.pi / 2))
    assert shape(by_id[label['plotId']]['geometry']).buffer(1e-10).covers(point), f'Wrong county-map position: {label}'
for plate in plates[1:]:
    meta = json.loads((export / plate['image']).with_suffix('.json').read_text(encoding='utf-8'))
    label = meta['labels'][0]
    bbox = meta['bbox3857']
    assert meta['sourcePixels'][0] >= 1199, f'Excessive imagery magnification: {plate["title"]}'
    assert meta['sourcePixels'][1] >= 499, f'Excessive imagery magnification: {plate["title"]}'
    expected_scale = (bbox[2] - bbox[0]) / math.cosh((bbox[1] + bbox[3]) / 2 / 6378137) / 0.261
    assert meta['printedWidthMm'] == 261
    assert abs(meta['scaleDenominator'] - expected_scale) < 2
    assert meta['displayScaleDenominator'] == rounded_scale(meta['scaleDenominator'])
    with Image.open(export / plate['image']) as image:
        stats = ImageStat.Stat(image.convert('RGB'))
        assert max(stats.mean) - min(stats.mean) > 2, f'Gray/no-data imagery: {plate["title"]}'
    x, y = label['anchor']
    mx = bbox[0] + x / 2400 * (bbox[2] - bbox[0])
    my = bbox[3] - y / 1000 * (bbox[3] - bbox[1])
    point = Point(math.degrees(mx / 6378137), math.degrees(2 * math.atan(math.exp(my / 6378137)) - math.pi / 2))
    assert shape(by_id[label['plotId']]['geometry']).covers(point), f'Label outside parcel {label}'
preview = root / 'local-data/report-map-roundscale-20261023/pages'
preview.mkdir(parents=True, exist_ok=True)
document = pdfium.PdfDocument(str(pdf_path))
thumbnails = []
for index in range(len(document)):
    bitmap = document[index].render(scale=1.2).to_pil().convert('RGB')
    bitmap.save(preview / f'page-{index + 1:03d}.png')
    if index in positions:
        bitmap.thumbnail((400, 300))
        thumbnails.append((index, bitmap.copy()))
contact = Image.new('RGB', (1200, math.ceil(len(thumbnails) / 3) * 325), '#dddddd')
draw = ImageDraw.Draw(contact)
for index, (page, bitmap) in enumerate(thumbnails):
    x, y = index % 3 * 400, index // 3 * 325
    contact.paste(bitmap, (x, y))
    draw.text((x + 10, y + 300), f'Page {page + 1}', fill='black', font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf', 16))
contact.save(preview / 'appendix-contact.png')
result = {'pages': len(reader.pages), 'appendixPages': [index + 1 for index in positions], 'blankPages': blank,
          'parcelCount': len(plates) - 1, 'headersPerParcel': len(plates[1]['headers']), 'insideAnchors': 20}
(preview.parent / 'verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(result))
