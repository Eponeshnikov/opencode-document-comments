"""One local, read-only preview request. All offsets returned in page coordinates."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import shutil
import subprocess
import sys
import tempfile
import time

OFFICE = {'.doc', '.docx', '.docm', '.odt', '.rtf', '.ppt', '.pptx', '.pptm',
          '.odp', '.ppsx', '.xls', '.ods'}
SLIDES = {'.ppt', '.pptx', '.pptm', '.odp', '.ppsx'}


def convert(path, info):
    # Store only the converted preview in a private runtime directory. No source changes.
    root = Path(os.environ.get('XDG_RUNTIME_DIR') or Path.home() / '.cache') / 'oc-document-comments'
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    s = root.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
        raise ValueError('cache')
    for item in root.glob('*.pdf'):
        try:
            if time.time() - item.lstat().st_mtime > 3600:
                item.unlink(missing_ok=True)
        except FileNotFoundError:
            pass
    key = hashlib.sha256(f'{path}:{info.st_size}:{info.st_mtime_ns}:{info.st_ino}'.encode()).hexdigest()
    target = root / (key + '.pdf')
    if target.is_file():
        return target
    office = shutil.which('soffice') or shutil.which('libreoffice')
    if not office:
        raise ValueError('noOffice')
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        profile = Path(tmp) / 'profile'
        (profile / 'user').mkdir(parents=True)
        (profile / 'user/registrymodifications.xcu').write_text(
            '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
            '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
            '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>'
            '<prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>'
            '</item></oor:items>')
        subprocess.run([office, '-env:UserInstallation=' + profile.as_uri(),
                        '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', tmp, str(path)],
                       cwd=tmp, timeout=55, stdin=subprocess.DEVNULL, capture_output=True, check=True)
        result = next(Path(tmp).glob('*.pdf'), None)
        if not result:
            raise ValueError('officeError')
        result.chmod(0o600)
        result.replace(target)
    return target


def tessdata_path():
    for path in [os.getenv('TESSDATA_PREFIX'), '/usr/share/tesseract/tessdata',
                 '/usr/share/tesseract-ocr/5/tessdata', '/usr/share/tessdata']:
        if path and Path(path).is_dir():
            return path
    return None


def preview_font(mono=False):
    from PIL import ImageFont
    families = ('LiberationMono-Regular.ttf', 'DejaVuSansMono.ttf') if mono else (
        'LiberationSans-Regular.ttf', 'DejaVuSans.ttf')
    for family in families:
        try:
            return ImageFont.truetype(family, 28)
        except OSError:
            pass
    return ImageFont.load_default(size=28)


def pdf_page(path, page, label):
    import pymupdf as pdf
    with pdf.open(path) as doc:
        if doc.needs_pass:
            raise ValueError('password')
        page = min(page, len(doc) - 1)
        p = doc[page]
        w, h = p.rect.width, p.rect.height
        scale = min(2.4, 2400 / max(w, h))
        pixels = p.get_pixmap(matrix=pdf.Matrix(scale, scale), colorspace=pdf.csRGB)
        lines = []
        flags = pdf.TEXTFLAGS_RAWDICT & ~pdf.TEXT_PRESERVE_IMAGES
        blocks = p.get_text('rawdict', flags=flags)['blocks']
        ocr = False
        if not blocks:
            try:
                tp = p.get_textpage_ocr(language='rus+eng', full=True,
                                        dpi=max(36, min(200, int(3000 * 72 / max(w,h)))),
                                        tessdata=tessdata_path())
                blocks = p.get_text('rawdict', textpage=tp)['blocks']
                ocr = True
            except Exception:
                pass  # The visual preview still works without OCR language packs.
        for block in blocks:
            for line in block.get('lines', []):
                chars = [c for span in line['spans'] for c in span['chars'] if c['c']]
                if not chars:
                    continue
                boxes = [pdf.Rect(c['bbox']) * p.rotation_matrix for c in chars]
                bounds = pdf.Rect(line['bbox']) * p.rotation_matrix
                axis = int(abs(boxes[-1].y0 - boxes[0].y0) > abs(boxes[-1].x0 - boxes[0].x0))
                reverse = boxes[-1][axis] < boxes[0][axis]
                start = axis + 2 if reverse else axis
                # One edge per Unicode character plus the final trailing edge.
                edges = [round(box[start], 2) for box in boxes] + [round(boxes[-1][axis if reverse else axis+2], 2)]
                lines.append(dict(box=[round(n, 2) for n in bounds], axis=axis, edges=edges,
                                  text=''.join(c['c'] for c in chars)))
        return dict(kind='page', width=w, height=h, lines=lines, page=page, pages=len(doc), label=label, ocr=ocr,
                    image=base64.b64encode(pixels.tobytes('png')).decode())


def sheet_page(path, page, sheet):
    from openpyxl import load_workbook
    from openpyxl.utils import get_column_letter
    from PIL import Image, ImageDraw
    workbook = load_workbook(path, read_only=True, keep_links=False, data_only=False)
    try:
        sheets = [s for s in workbook.worksheets if s.sheet_state == 'visible']
        sheet = min(sheet, len(sheets) - 1)
        ws = sheets[sheet]
        if ws.max_row is None:
            ws.calculate_dimension(force=True)
        rows, cols = ws.max_row or 1, ws.max_column or 1
        # Bound both memory and the width of each tile, including sparsely populated sheets.
        across = (cols + 9) // 10
        pages = ((rows + 31) // 32) * across
        page = min(page, pages - 1)
        r0, c0 = (page // across) * 32 + 1, (page % across) * 10 + 1
        data = [[str(v) if v is not None else '' for v in row] for row in
                ws.iter_rows(min_row=r0, max_row=min(rows, r0+31), min_col=c0,
                             max_col=min(cols, c0+9), values_only=True)]
        if not data:
            data = [['']]
        font = preview_font()
        def preview(v):
            return ' '.join(v[:80].splitlines())
        widths = [min(280, max(100, int(max(font.getlength(preview(v)) for v in col)/2)+24))
                  for col in zip(*data)]
        width, height = sum(widths)+58, (len(data)+1)*33
        image = Image.new('RGB', (width*2, height*2), 'white')
        draw = ImageDraw.Draw(image)
        cells = []
        def cell(x, y, w, text, header=False):
            draw.rectangle((2*x,2*y,2*(x+w),2*(y+33)), fill='#edf1f0' if header else 'white',
                           outline='#cdd6d3', width=2)
            v = preview(text)
            while v and font.getlength(v) > 2*w-46:
                v = v[:-1]
            draw.text((2*x+16,2*y+15), v+('…' if v!=text else ''), font=font,
                      fill='#356451' if header else '#192721')
        cell(0,0,58,'',True)
        x = 58
        for j,w in enumerate(widths):
            cell(x,0,w,get_column_letter(c0+j),True)
            x += w
        for i,row in enumerate(data):
            x,y = 58,(i+1)*33
            cell(0,y,58,str(r0+i),True)
            for j,(value,w) in enumerate(zip(row,widths)):
                cell(x,y,w,value)
                cells.append(dict(box=[x,y,x+w,y+33], row=i, col=j, text=value,
                                  name=get_column_letter(c0+j)+str(r0+i)))
                x += w
        buf = io.BytesIO()
        image.save(buf, format='PNG')
        return dict(kind='sheet', width=width, height=height, lines=cells, page=page, pages=pages,
                    sheet=sheet, sheets=[s.title for s in sheets], label=ws.title,
                    image=base64.b64encode(buf.getvalue()).decode())
    finally:
        workbook.close()


def crop_preview(req):
    """Crop the already displayed bitmap without rereading a possibly changed document."""
    from PIL import Image
    import math
    import secrets
    x, y, r, b = req['region']
    if not (0 <= x < r <= 1 and 0 <= y < b <= 1):
        raise ValueError('region')
    with Image.open(io.BytesIO(base64.b64decode(req['image'], validate=True)), formats=['PNG']) as src:
        w, h = src.size
        bounds = (math.floor(x*w), math.floor(y*h), math.ceil(r*w), math.ceil(b*h))
        image = src.crop(bounds).convert('RGB')
        image.info.clear()
        if req.get('describe'):
            image.thumbnail((160,160))
            if min(low for low, high in image.getextrema()) >= 246:
                return dict(description='white')
            colors = sorted(image.getcolors(25600),reverse=True)
            dominant = next((rgb for count,rgb in colors if min(rgb)<230 and
                             count > image.width*image.height*0.03),None)
            return dict(description='graphic',color=('#%02X%02X%02X' % dominant) if dominant else '')
        image.thumbnail((1600, 1600))
        out = io.BytesIO()
        image.save(out, format='PNG')
    return dict(id=secrets.token_urlsafe(12), image=base64.b64encode(out.getvalue()).decode())


def text_page(text, page):
    """Optional fixed-width page view for mouse hover and rectangular selection."""
    from PIL import Image, ImageDraw
    per_page, columns = 42, 84
    rows = []
    count = 0
    for number, line in enumerate(text.split('\n'), 1):
        line = line.expandtabs(4)
        n = max(1, (len(line)+columns-1)//columns)
        for i in range(max(0, page*per_page-count), min(n, (page+1)*per_page-count)):
            rows.append((number, line[i*columns:(i+1)*columns], i == 0))
        count += n
    pages = (count+per_page-1)//per_page
    if page >= pages:
        return text_page(text, pages-1)
    font = preview_font(mono=True)
    step = font.getlength('A') / 2
    width, height = 816, 882
    bitmap = Image.new('RGB', (width*2,height*2), 'white')
    draw = ImageDraw.Draw(bitmap)
    lines = []
    for i, (number, value, first) in enumerate(rows):
        y = 20 + i*20
        if first:
            draw.text((132, y*2), str(number), font=font, anchor='ra', fill='#797f8a')
        if not value.strip():
            continue
        draw.text((156, y*2), value, font=font, fill='#242834')
        edges = [round(78+step*j,2) for j in range(len(value)+1)]
        lines.append(dict(box=[78,y,edges[-1],y+19], edges=edges, text=value, axis=0, number=number))
    out = io.BytesIO()
    bitmap.save(out, format='PNG')
    return dict(kind='page', textPage=True, lines=lines, width=width, height=height, page=page,
                pages=pages, image=base64.b64encode(out.getvalue()).decode())


def system_language():
    for key in ('LC_ALL', 'LANGUAGE', 'LC_MESSAGES', 'LANG'):
        value = os.environ.get(key, '').split(':')[0].lower()
        if value and value.split('.')[0] not in {'c','posix'}:
            return 'ru' if value.startswith('ru') else 'en'
    return 'en'


def read(req):
    path = Path(req['path']).resolve(strict=False)
    if req.get('root') and not path.is_relative_to(Path(req['root']).resolve(strict=True)):
        raise ValueError('outside')
    info = path.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > 128*1024*1024:
        raise ValueError('sizeLimit')
    page, sheet = max(0, int(req.get('page',0))), max(0, int(req.get('sheet',0)))
    ext = path.suffix.lower()
    if req.get('check'):
        return dict(ok=True)
    if ext in {'.xlsx','.xlsm'}:
        result = sheet_page(path, page, sheet)
        result['revision'] = f'{info.st_mtime_ns}:{info.st_size}'
        return result
    if ext in OFFICE or ext == '.pdf':
        import pymupdf  # Check the PDF reader before launching the converter.
        source = convert(path, info) if ext in OFFICE else path
        result = pdf_page(source, page, 'Слайд' if ext in SLIDES else 'Стр.')
        result['slide'] = ext in SLIDES
        result['revision'] = f'{info.st_mtime_ns}:{info.st_size}'
        return result
    if info.st_size > 3*1024*1024:
        raise ValueError('textLimit')
    raw = path.read_bytes()
    if raw.startswith((b'\xff\xfe',b'\xfe\xff')):
        text = raw.decode('utf-16')
    elif b'\x00' in raw:
        raise ValueError('binary')
    else:
        try:
            text = raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            text = raw.decode('cp1251')
    if req.get('visual'):
        result = text_page(text.replace('\r\n','\n').replace('\r','\n'),page)
        result['revision'] = f'{info.st_mtime_ns}:{info.st_size}'
        return result
    return dict(kind='text', text=text.replace('\r\n','\n').replace('\r','\n'))


if __name__ == '__main__':
    if sys.argv[1:] == ['--locale']:
        print(system_language())
        sys.exit(0)
    try:
        req = json.load(sys.stdin)
        result = crop_preview(req) if sys.argv[1:] == ['--crop'] else read(req)
    except ImportError:
        result = dict(error='readers')
    except FileNotFoundError:
        result = dict(error='missing')
    except ValueError as exc:
        result = dict(error=str(exc) if str(exc) in {'cache','noOffice','officeError','password','outside','sizeLimit','textLimit','binary'} else 'readError')
    except subprocess.TimeoutExpired:
        result = dict(error='officeTimeout')
    except Exception:
        result = dict(error='readError')
    print(json.dumps(result, ensure_ascii=False, separators=(',',':')))
