import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile
from xml.etree import ElementTree as ET

spec = importlib.util.spec_from_file_location('page_refs', Path(__file__).parents[1] / 'scripts/cache_report_page_refs.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
W = module.W


def document(values):
    root = ET.Element(W + 'document')
    body = ET.SubElement(root, W + 'body')
    for key, value in values:
        p = ET.SubElement(body, W + 'p')
        instruction = f' PAGEREF {key} \\h '
        for kind, text in [('begin', None), ('instruction', instruction),
                           ('separate', None), ('result', value), ('end', None)]:
            r = ET.SubElement(p, W + 'r')
            if kind in ('begin', 'separate', 'end'):
                ET.SubElement(r, W + 'fldChar', {W + 'fldCharType': kind})
            else:
                ET.SubElement(r, W + ('instrText' if kind == 'instruction' else 't')).text = text
    return ET.tostring(root)


class PageRefTests(unittest.TestCase):
    def test_roman_front_matter_survives_export_without_recalculation(self):
        with tempfile.TemporaryDirectory() as folder:
            source, evaluated = [Path(folder) / f'{name}.docx' for name in ('source', 'evaluated')]
            root = ET.fromstring(document([('front', '0')]))
            p = root.find('.//' + W + 'p')
            run = ET.Element(W + 'r')
            for old_run in list(p):
                for child in list(old_run):
                    if child.tag == W + 'instrText':
                        child.text += r' \* ROMAN'
                    run.append(child)
                p.remove(old_run)
            p.append(run)
            for path, xml in [(source, ET.tostring(root)), (evaluated, document([('front', '2')]))]:
                with zipfile.ZipFile(path, 'w') as package:
                    package.writestr('word/document.xml', xml)
            module.cache_page_refs(source, evaluated)
            with zipfile.ZipFile(source) as package:
                root = ET.fromstring(package.read('word/document.xml'))
                self.assertEqual(''.join(root.itertext()), 'II')
                self.assertEqual(list(module.page_refs(root)), [])

    def test_evaluated_values_preserve_other_parts_and_fields(self):
        with tempfile.TemporaryDirectory() as folder:
            source, evaluated = [Path(folder) / f'{name}.docx' for name in ('source', 'evaluated')]
            for path, values in [(source, [('front', '0'), ('chapter', '0')]),
                                 (evaluated, [('front', 'II'), ('chapter', '12')])]:
                with zipfile.ZipFile(path, 'w') as package:
                    package.writestr('word/document.xml', document(values))
                    package.writestr('word/styles.xml', b'original styles')
            module.cache_page_refs(source, evaluated)
            with zipfile.ZipFile(source) as package:
                refs = dict((k, ''.join(n.text or '' for n in nodes)) for k, nodes in module.page_refs(ET.fromstring(package.read('word/document.xml'))))
                self.assertEqual(refs, {'front': 'II', 'chapter': '12'})
                self.assertEqual(package.read('word/styles.xml'), b'original styles')

    def test_zero_or_missing_page_number_blocks_delivery(self):
        for evaluated_values in [[('chapter', '0')], [('chapter', 'Error!')], []]:
            with self.subTest(values=evaluated_values), tempfile.TemporaryDirectory() as folder:
                source, evaluated = [Path(folder) / f'{name}.docx' for name in ('source', 'evaluated')]
                for path, values in [(source, [('chapter', '0')]), (evaluated, evaluated_values)]:
                    with zipfile.ZipFile(path, 'w') as package:
                        package.writestr('word/document.xml', document(values))
                original = source.read_bytes()
                with self.assertRaises(ValueError):
                    module.cache_page_refs(source, evaluated)
                self.assertEqual(source.read_bytes(), original)


if __name__ == '__main__':
    unittest.main()
