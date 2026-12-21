"""Small, real PDF / PowerPoint / Word files for the library tests (T01)."""

import io
import zipfile

_A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
_M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def make_pdf(pages: list[str], size: tuple[int, int] = (595, 842)) -> bytes:
    """One text block per page; lines split on newlines. An empty string is a blank page."""
    objects: list[bytes] = [b"", b""]  # 1 catalog, 2 page tree (filled in below)
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    kids = []
    for text in pages:
        lines = []
        for line in text.split("\n"):
            safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            lines.append(f"({safe}) Tj T*")
        stream = f"BT /F1 12 Tf 14 TL 40 700 Td {' '.join(lines)} ET".encode("latin-1")
        if not text:
            stream = b""
        objects.append(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream))
        content = len(objects)
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {size[0]} {size[1]}] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content} 0 R >>".encode()
        )
        kids.append(f"{len(objects)} 0 R")
    objects[0] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>".encode()
    out = io.BytesIO(b"%PDF-1.4\n")
    out.seek(0, io.SEEK_END)
    offsets = []
    for i, body in enumerate(objects, start=1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n%s\nendobj\n" % (i, body))
    xref = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    for offset in offsets:
        out.write(b"%010d 00000 n \n" % offset)
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\n" % (len(objects) + 1))
    out.write(b"startxref\n%d\n%%%%EOF\n" % xref)
    return out.getvalue()


def encrypted_pdf(pages: list[str], password: str) -> bytes:
    from pypdf import PdfReader, PdfWriter

    writer = PdfWriter()
    writer.append(PdfReader(io.BytesIO(make_pdf(pages))))
    writer.encrypt(password, algorithm="RC4-128")
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def make_zip(parts: dict[str, str | bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, body in parts.items():
            archive.writestr(name, body)
    return out.getvalue()


def _paragraphs(lines: list[str]) -> str:
    return "".join(f"<a:p><a:r><a:t>{line}</a:t></a:r></a:p>" for line in lines)


def make_pptx(slides: list[list[str]], notes: dict[int, str] | None = None) -> bytes:
    """Slides are listed in presentation order but stored under reversed file names."""
    count = len(slides)
    parts: dict[str, str] = {}
    ids = "".join(f'<p:sldId id="{256 + i}" r:id="rId{i}"/>' for i in range(1, count + 1))
    parts["ppt/presentation.xml"] = (
        f"<p:presentation {_P} {_R}><p:sldIdLst>{ids}</p:sldIdLst></p:presentation>"
    )
    rels = ""
    for i, lines in enumerate(slides, start=1):
        name = f"slide{count + 1 - i}.xml"
        rels += f'<Relationship Id="rId{i}" Type="{_REL}/slide" Target="slides/{name}"/>'
        parts[f"ppt/slides/{name}"] = (
            f"<p:sld {_P} {_A}><p:sp><p:txBody>{_paragraphs(lines)}</p:txBody></p:sp></p:sld>"
        )
        if notes and i in notes:
            parts[f"ppt/slides/_rels/{name}.rels"] = _relationships(
                f'<Relationship Id="rId1" Type="{_REL}/notesSlide" '
                f'Target="../notesSlides/notes{i}.xml"/>'
            )
            parts[f"ppt/notesSlides/notes{i}.xml"] = (
                f"<p:notes {_P} {_A}>{_paragraphs([notes[i]])}"
                '<a:p><a:fld type="slidenum"><a:t>99</a:t></a:fld></a:p></p:notes>'
            )
    parts["ppt/_rels/presentation.xml.rels"] = _relationships(rels)
    return make_zip(parts)


def _relationships(body: str) -> str:
    ns = "http://schemas.openxmlformats.org/package/2006/relationships"
    return f'<Relationships xmlns="{ns}">{body}</Relationships>'


def docx_paragraph(text: str, style: str | None = None) -> str:
    props = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f"<w:p>{props}<w:r><w:t>{text}</w:t></w:r></w:p>"


def make_docx(body: str) -> bytes:
    return make_zip(
        {"word/document.xml": f"<w:document {_W} {_M}><w:body>{body}</w:body></w:document>"}
    )
