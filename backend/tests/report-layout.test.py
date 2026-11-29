"""Regression checks for report headers and numbering across orientation changes."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from docx import Document
from docx.oxml.ns import qn


class ReportLayoutTest(unittest.TestCase):
    def test_thesis_layout_and_continuous_landscape_numbering(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'report.md'
            output = Path(directory) / 'report.docx'
            source.write_text(
                '\\begin{center}\n{\\Huge\\bfseries 测试项目作业设计报告}\n'
                '\\end{center}\n\\vfill\n\\newpage\n\\fronttitle{编制人员}\n项目负责：测试人员\n'
                '\\newpage\n\\tableofcontents\n\\newpage\n## 1 总论\n### 1.1 项目概况\n'
                '本项目按照实际小班面积计价。\n\n## 附表 1 工程量\n'
                '\n表 8-1 费用项工程量及概算明细表\n\n'
                '| 小班号 | 面积 | 株数 | 蓄积 | 人工 | 材料 | 机械 | 金额 |\n'
                '| --- | --- | --- | --- | --- | --- | --- | --- |\n'
                '| 00001 | 60.572105 | 100 | 20 | 30 | 40 | 50 | 242046.13 |\n'
                '\n### 汇总说明\n本表数据用于排版验证。\n', encoding='utf-8')
            subprocess.run([sys.executable, str(Path(__file__).parents[1] / 'scripts/build_report_docx.py'),
                            str(source), str(output)], check=True)
            doc = Document(output)
            self.assertGreaterEqual(len(doc.sections), 5)
            for section in doc.sections:
                self.assertFalse(any(p.text.strip() for p in section.header.paragraphs))
                self.assertFalse(section.header._element.findall('.//' + qn('w:pBdr')))
            numbering = [s._sectPr.find(qn('w:pgNumType')) for s in doc.sections]
            restarts = [n for n in numbering if n is not None and n.get(qn('w:start')) == '1']
            self.assertEqual([n.get(qn('w:fmt')) for n in restarts], ['upperRoman', 'decimal'])
            self.assertEqual(doc.styles['Normal'].paragraph_format.first_line_indent.pt, 24)
            self.assertIsNone(doc.styles['Title']._element.find('w:pPr/w:pBdr', doc.styles['Title']._element.nsmap))
            self.assertTrue(any('242046.13' in c.text for t in doc.tables for row in t.rows for c in row.cells))
            for table in doc.tables:
                self.assertIsNotNone(table.rows[0]._tr.find('w:trPr/w:tblHeader', table.rows[0]._tr.nsmap))
                self.assertTrue(all(p.paragraph_format.keep_with_next for c in table.rows[0].cells for p in c.paragraphs))
                self.assertTrue(all(not p.paragraph_format.keep_with_next for c in table.rows[1].cells for p in c.paragraphs))
            caption = next(p for p in doc.paragraphs if p.text == '表 8-1 费用项工程量及概算明细表')
            self.assertTrue(caption.paragraph_format.keep_with_next)
            self.assertEqual(caption.alignment, 1)
            self.assertEqual(caption._p.getnext().tag, qn('w:tbl'))


if __name__ == '__main__':
    unittest.main()
