import os
from unittest.mock import patch
import tempfile
from pathlib import Path
import unittest

import render


class RenderTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_system_language(self):
        for env, expected in [
            ({'LANG':'ru_RU.UTF-8'}, 'ru'),
            ({'LANGUAGE':'ru:en','LANG':'en_US.UTF-8'}, 'ru'),
            ({'LC_ALL':'en_US.UTF-8','LANGUAGE':'ru'}, 'en'),
            ({'LANG':'de_DE'}, 'en'),
            ({}, 'en'),
        ]:
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(render.system_language(), expected)

    def test_bundled_sources(self):
        import bundle
        self.assertEqual((bundle.root / 'gui/helpers.js').read_text(encoding="utf-8"), bundle.bundle())

    def test_text(self):
        for encoding in ['utf-8-sig', 'utf-16', 'cp1251']:
            path = self.root / 'Проверка без расширения'
            original = 'Один\r\nДва'.encode(encoding)
            path.write_bytes(original)
            self.assertEqual(render.read(dict(path=path))['text'], 'Один\nДва')
            self.assertEqual(path.read_bytes(), original)

    def test_symlink(self):
        folder = self.root / 'folder'
        folder.mkdir()
        (self.root/'outside').touch()
        (folder/'link').symlink_to(self.root/'outside')
        with self.assertRaises(ValueError):
            render.read(dict(root=folder,path=folder/'link'))

    def test_pdf(self):
        import pymupdf as pdf
        path = self.root/'test.pdf'
        with pdf.open() as doc:
            for angle in [0,90,180,270]:
                page=doc.new_page()
                page.insert_text((50,80),'Test')
                page.set_rotation(angle)
            doc.save(path)
        for i in range(4):
            value=render.read(dict(path=path,page=i))
            line=value['lines'][0]
            self.assertEqual(line['axis'],i%2)
            self.assertEqual(len(line['edges']),5)
            self.assertEqual(line['text'],'Test')
            self.assertEqual(value['pages'],4)

    def test_region(self):
        import base64, io
        from PIL import Image
        img=Image.new("RGB",(200,100),"white")
        img.paste((31,120,255),(50,20,150,80))
        buf=io.BytesIO()
        img.save(buf,format="PNG")
        source=dict(image=base64.b64encode(buf.getvalue()).decode(),region=[0.25,0.2,0.75,0.8])
        result=render.crop_preview(source)
        self.assertRegex(result["id"],r"^[A-Za-z0-9_-]{16}$")
        with Image.open(io.BytesIO(base64.b64decode(result["image"]))) as crop:
            self.assertEqual(crop.size,(100,60))
            self.assertEqual(crop.getpixel((0,0)),(31,120,255))
        self.assertEqual(render.crop_preview(dict(source,describe=True)),dict(description="graphic",color="#1F78FF"))
        self.assertEqual(render.crop_preview(dict(source,describe=True,region=[0,0,.1,.1])),dict(description="white"))
        with self.assertRaises(ValueError):
            render.crop_preview(dict(source,region=[0,0,2,2]))

    def test_visual_text(self):
        page=render.text_page("Текст\n"*45,1)
        self.assertEqual(page["lines"][0]["number"],43)
        self.assertEqual(page["lines"][0]["text"],"Текст")
        self.assertEqual(page["pages"],2)

    def test_table(self):
        import openpyxl
        path = self.root/'table.xlsx'
        book=openpyxl.Workbook()
        book.active['A1']='Проект'
        book.active['K33']='=A1'
        book.create_sheet('Второй')['A1']='Ответ'
        book.save(path)
        value=render.read(dict(path=path,page=3))
        self.assertEqual(value['lines'][0]['name'],'K33')
        self.assertEqual(value['lines'][0]['text'],'=A1')
        self.assertEqual(render.read(dict(path=path,sheet=1))['label'],'Второй')


if __name__ == '__main__':
    unittest.main()
