"""Copy evaluated PAGEREF caches into the original DOCX without restyling it."""
import re
import io
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def roman(number):
    result = ''
    for amount, label in [(1000, 'M'), (900, 'CM'), (500, 'D'), (400, 'CD'),
                          (100, 'C'), (90, 'XC'), (50, 'L'), (40, 'XL'),
                          (10, 'X'), (9, 'IX'), (5, 'V'), (4, 'IV'), (1, 'I')]:
        count, number = divmod(number, amount)
        result += label * count
    return result


def page_refs(root):
    stack = []
    for node in root.iter():
        if node.tag == W + 'fldChar':
            kind = node.get(W + 'fldCharType')
            if kind == 'begin':
                stack.append({'instruction': '', 'texts': [], 'result': False})
            elif kind == 'separate' and stack:
                stack[-1]['result'] = True
            elif kind == 'end' and stack:
                field = stack.pop()
                match = re.search(r'\bPAGEREF\s+(\S+)', field['instruction'])
                if match:
                    yield match[1], field['texts']
        elif node.tag == W + 'instrText' and stack:
            stack[-1]['instruction'] += node.text or ''
        elif node.tag == W + 't' and stack and stack[-1]['result']:
            stack[-1]['texts'].append(node)


def cache_page_refs(original, evaluated):
    with zipfile.ZipFile(evaluated) as package:
        values = {key: ''.join(n.text or '' for n in nodes).strip()
                  for key, nodes in page_refs(ET.fromstring(package.read('word/document.xml')))}
    with zipfile.ZipFile(original) as package:
        xml = package.read('word/document.xml')
        # Preserve the original prefixes, including those named by mc:Ignorable.
        namespaces = dict(value for _, value in ET.iterparse(io.BytesIO(xml), events=['start-ns']))
        for prefix, uri in namespaces.items():
            if not re.fullmatch(r'ns\d+', prefix):
                ET.register_namespace(prefix, uri)
        root = ET.fromstring(xml)
        used_names = [name for node in root.iter() for name in [node.tag, *node.attrib]]
        for prefix, uri in namespaces.items():
            if prefix and not any(name.startswith('{' + uri + '}') for name in used_names):
                root.set('xmlns:' + prefix, uri)
        fields = list(page_refs(root))
        roman_keys = set()
        roman_runs = []
        parents = {child: parent for parent in root.iter() for child in parent}
        for node in root.iter():
            if node.tag == W + 'instrText' and re.search(r'\\\*\s+ROMAN', node.text or ''):
                match = re.search(r'\bPAGEREF\s+(\S+)', node.text or '')
                if match:
                    roman_keys.add(match[1])
                    roman_runs.append(parents[node])
        for key, nodes in fields:
            value = values.get(key, '')
            if not re.fullmatch(r'[1-9]\d*|[IVXLCDM]+', value) or not nodes:
                raise ValueError(f'目录页码未完成排版计算：{key}={value!r}')
            if key in roman_keys and value.isdecimal():
                value = roman(int(value))
            nodes[0].text = value
            for node in nodes[1:]:
                node.text = ''
        # Writer ignores PAGEREF's ROMAN switch and lock flag. The generator
        # places this front-matter field in one run; commit its evaluated label
        # as text so PDF and Word use the same Roman page number.
        for run in roman_runs:
            for node in list(run):
                if node.tag not in (W + 'rPr', W + 't'):
                    run.remove(node)
        output = Path(original).with_suffix('.cached.docx')
        with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as target:
            for item in package.infolist():
                target.writestr(item, ET.tostring(root, encoding='utf-8', xml_declaration=True)
                                if item.filename == 'word/document.xml' else package.read(item.filename))
    output.replace(original)
    print(f'已保存 {len(fields)} 个目录项的实际页码')


if __name__ == '__main__':
    cache_page_refs(sys.argv[1], sys.argv[2])
