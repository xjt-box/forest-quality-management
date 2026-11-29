"""Cache a reviewed administrative boundary source with its provenance."""
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

root = Path(sys.argv[1])
source = 'https://raw.githubusercontent.com/rooma1989/china_geo_data/main/' + urllib.parse.quote('江西省/南昌市/geo_安义县.json')
request = urllib.request.Request(source, headers={'User-Agent': 'ForestQualityReport/1.0'})
with urllib.request.urlopen(request, timeout=30) as response:
    data = json.load(response)
features = data if isinstance(data, list) else data.get('features', [data])
assert features and all(feature.get('geometry') for feature in features)
output = root / 'resources' / 'admin-boundaries'
output.mkdir(parents=True, exist_ok=True)
document = {'type': 'FeatureCollection', 'features': features,
            'metadata': {'countyCode': '360123', 'countyName': '安义县', 'source': source,
                         'sourceProject': 'https://github.com/rooma1989/china_geo_data',
                         'retrievedAt': '2026-10-23', 'usage': '公开乡镇边界示意；非勘界成果，行政区划调整以主管部门资料为准。'}}
(output / '360123.json').write_text(json.dumps(document, ensure_ascii=False), encoding='utf-8')
print('FEATURES', len(features))
for feature in features:
    print(feature.get('properties'))
