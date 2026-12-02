"""Text extraction from library documents (T01). Pure functions: no database, no network, no AI.

Every unit of text keeps its place in the file so answers can cite it later (T02):
- PDF: page number; PowerPoint: slide number (speaker notes included, marked "Notes:");
- Word, Markdown, plain text: section number and heading. These formats have no fixed pages, so
  no page number is invented.

Files are untrusted. PowerPoint/Word files are ZIP archives of XML: entry count and uncompressed
size are bounded, document type declarations are rejected, and nothing is written to disk.
Scanned PDFs have no text layer: they fail with `no_text_found` (OCR is out of scope).
"""

import re
import unicodedata
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree

MAX_UNITS = 1_000
MAX_CHARS = 2_000_000
MIN_TEXT_CHARS = 15
MAX_HEADING_CHARS = 300
PASSAGE_CHARS = 1_200

MAX_ZIP_ENTRIES = 5_000
MAX_XML_BYTES = 20 * 1024 * 1024
MAX_XML_TOTAL_BYTES = 80 * 1024 * 1024

_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
_MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"

PPTX_MAIN = "ppt/presentation.xml"
DOCX_MAIN = "word/document.xml"


class DocumentTextError(Exception):
    """Extraction failed for a reason the teacher can act on. Safe to show."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Unit:
    number: int  # 1-based page / slide / section
    text: str
    heading: str | None = None


@dataclass(frozen=True)
class Passage:
    number: int
    heading: str | None
    text: str


@dataclass
class Extracted:
    units: list[Unit] = field(default_factory=list)
    unit_count: int = 0  # includes pages without text
    landscape: bool = False  # every PDF page is wider than tall (exported slides)

    @property
    def text(self) -> str:
        return "\n".join(u.text for u in self.units)


def _unreadable(kind: str) -> DocumentTextError:
    return DocumentTextError(
        "unreadable_file", f"This {kind} file is damaged or not in the expected format."
    )


# --- Cleaning and splitting ------------------------------------------------------------------

# Ligatures only: full NFKC would turn "x²" into "x2" and change the maths.
_LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl"}


def clean(text: str) -> str:
    text = unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\r", "\n"))
    for src, dst in _LIGATURES.items():
        text = text.replace(src, dst)
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cs"))
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def split_passages(units: list[Unit], size: int = PASSAGE_CHARS) -> list[Passage]:
    """Split long units at line, sentence or word boundaries. Nothing is dropped or reordered."""
    out: list[Passage] = []
    for unit in units:
        rest = unit.text
        while len(rest) > size:
            window = rest[:size]
            cut = max(window.rfind("\n"), window.rfind(". ") + 1)
            if cut < size // 2:
                cut = window.rfind(" ")
            if cut <= 0:
                cut = size
            out.append(Passage(unit.number, unit.heading, rest[:cut].strip()))
            rest = rest[cut:].strip()
        if rest:
            out.append(Passage(unit.number, unit.heading, rest))
    return [p for p in out if p.text]


# --- PDF -------------------------------------------------------------------------------------


def _extract_pdf(path: Path) -> Extracted:
    from pypdf import PdfReader

    try:
        with path.open("rb") as source:
            reader = PdfReader(source)
            if reader.is_encrypted and not _unlock(reader):
                raise DocumentTextError(
                    "password_protected",
                    "This PDF is password-protected. Upload a copy without a password.",
                )
            count = len(reader.pages)
            _check_units(count)
            result = Extracted(unit_count=count, landscape=count > 0)
            total = 0
            for number, page in enumerate(reader.pages, start=1):
                box = page.mediabox
                wide, tall = float(box.width), float(box.height)
                if (page.rotation or 0) % 180:
                    wide, tall = tall, wide
                result.landscape = result.landscape and wide > tall
                text = clean(page.extract_text() or "")
                total = _check_chars(total + len(text))
                if text:
                    result.units.append(Unit(number, text))
            return result
    except DocumentTextError:
        raise
    except Exception as exc:  # pypdf raises many types for malformed files
        raise _unreadable("PDF") from exc


def _unlock(reader) -> bool:
    """Open PDFs that only restrict editing (empty password). Never guesses passwords."""
    try:
        return bool(reader.decrypt(""))
    except Exception:  # unsupported encryption
        return False


# --- Office files (ZIP + XML) ------------------------------------------------------------------


class _Package:
    """Bounded, read-only access to the XML parts of an Office file."""

    def __init__(self, archive: zipfile.ZipFile, kind: str) -> None:
        self.archive, self.kind = archive, kind
        self.names = set(archive.namelist())
        self.read_bytes = 0
        if len(self.names) > MAX_ZIP_ENTRIES:
            raise DocumentTextError("file_too_complex", f"This {kind} file has too many parts.")

    def xml(self, name: str) -> ElementTree.Element | None:
        if name not in self.names:
            return None
        with self.archive.open(name) as part:
            data = part.read(MAX_XML_BYTES + 1)  # bounded even if the header lies about the size
        self.read_bytes += len(data)
        if len(data) > MAX_XML_BYTES or self.read_bytes > MAX_XML_TOTAL_BYTES:
            raise DocumentTextError(
                "file_too_complex", f"This {self.kind} file is too large to read safely."
            )
        plain = data.replace(b"\x00", b"")  # also catches UTF-16 encoded parts
        if b"<!DOCTYPE" in plain or b"<!ENTITY" in plain:
            raise _unreadable(self.kind)
        return ElementTree.fromstring(data)

    def relations(self, name: str) -> dict[str, tuple[str, str]]:
        """Relationship id -> (type suffix, target part) of an XML part."""
        folder, _, base = name.rpartition("/")
        root = self.xml(f"{folder}/_rels/{base}.rels")
        out: dict[str, tuple[str, str]] = {}
        for rel in root if root is not None else ():
            if rel.tag == f"{_REL}Relationship" and rel.get("TargetMode") != "External":
                target = _resolve(folder, rel.get("Target") or "")
                out[rel.get("Id") or ""] = ((rel.get("Type") or "").rsplit("/", 1)[-1], target)
        return out


def _resolve(folder: str, target: str) -> str:
    """Part name inside the archive. Only used for lookups, never as a filesystem path."""
    parts = [] if target.startswith("/") else folder.split("/")
    for piece in target.split("/"):
        if piece == "..":
            parts = parts[:-1]
        elif piece not in ("", "."):
            parts.append(piece)
    return "/".join(parts)


def _texts(node: ElementTree.Element, paragraph_tag: str) -> Iterator[str]:
    """Text of one paragraph, in order, without nested paragraphs, fields or fallback copies."""
    for child in node:
        if child.tag in (paragraph_tag, f"{_MC}Fallback", f"{_A}fld"):
            continue
        if child.tag in (f"{_A}t", f"{_W}t", f"{_M}t"):
            yield child.text or ""
        elif child.tag == f"{_W}tab":
            yield " "
        elif child.tag in (f"{_A}br", f"{_W}br", f"{_W}cr"):
            yield "\n"
        else:
            yield from _texts(child, paragraph_tag)


def _paragraphs(root: ElementTree.Element, tag: str) -> Iterator[ElementTree.Element]:
    """Paragraphs in document order, skipping fallback copies of the same content."""
    for child in root:
        if child.tag == f"{_MC}Fallback":
            continue
        if child.tag == tag:
            yield child
        yield from _paragraphs(child, tag)


def _slide_text(root: ElementTree.Element | None) -> list[str]:
    if root is None:
        return []
    lines = (clean("".join(_texts(p, f"{_A}p"))) for p in _paragraphs(root, f"{_A}p"))
    return [line for line in lines if line]


def _extract_pptx(package: _Package) -> Extracted:
    main = package.xml(PPTX_MAIN)
    if main is None:
        raise _unreadable("PowerPoint")
    relations = package.relations(PPTX_MAIN)
    slides = [
        relations[rid][1]
        for s in main.iter(f"{_P}sldId")
        if (rid := s.get(f"{_R}id") or "") in relations
    ]
    _check_units(len(slides))
    result = Extracted(unit_count=len(slides))
    total = 0
    for number, name in enumerate(slides, start=1):
        lines = _slide_text(package.xml(name))
        heading = lines[0].split("\n")[0][:MAX_HEADING_CHARS] if lines else None
        for kind, target in package.relations(name).values():
            if kind == "notesSlide":
                notes = _slide_text(package.xml(target))
                if notes:
                    lines += ["Notes: " + "\n".join(notes)]
        text = "\n".join(lines)
        total = _check_chars(total + len(text))
        if text:
            result.units.append(Unit(number, text, heading))
    return result


def _extract_docx(package: _Package) -> Extracted:
    main = package.xml(DOCX_MAIN)
    if main is None:
        raise _unreadable("Word")
    lines: list[tuple[str, bool]] = []
    for p in _paragraphs(main, f"{_W}p"):
        text = clean("".join(_texts(p, f"{_W}p")))
        style = p.find(f"{_W}pPr/{_W}pStyle")
        name = (style.get(f"{_W}val") or "").lower() if style is not None else ""
        if text:
            lines.append((text, name.startswith(("heading", "title"))))
    return _sections(lines)


# --- Text and Markdown -------------------------------------------------------------------------


def decode_text(data: bytes) -> str:
    """UTF-8 (or UTF-16 with a byte-order mark), then Windows-1252. Binary data is rejected."""
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError as exc:
            raise _unreadable("text") from exc
    if b"\x00" in data:
        raise _unreadable("text")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _extract_text(path: Path, markdown: bool) -> Extracted:
    body = clean(decode_text(path.read_bytes()))
    _check_chars(len(body))
    if not markdown:
        # Plain text has no headings, so each passage-sized block is a numbered section.
        blocks = split_passages([Unit(1, body)])
        _check_units(len(blocks))
        return Extracted([Unit(i, p.text) for i, p in enumerate(blocks, 1)], len(blocks))
    lines: list[tuple[str, bool]] = []
    fenced = False
    for line in body.split("\n"):
        if line.startswith("```"):
            fenced = not fenced
        match = None if fenced else re.match(r"#{1,6} +(.+?)(?: +#+)?$", line)
        lines.append((match.group(1), True) if match else (line, False))
    return _sections(lines)


def _sections(lines: list[tuple[str, bool]]) -> Extracted:
    """Group lines into sections that start at each heading."""
    units: list[Unit] = []
    heading: str | None = None
    body: list[str] = []

    def flush() -> None:
        text = clean("\n".join([heading, *body] if heading else body))
        if text:
            units.append(
                Unit(len(units) + 1, text, heading[:MAX_HEADING_CHARS] if heading else None)
            )

    total = 0
    for text, is_heading in lines:
        total = _check_chars(total + len(text))
        if is_heading:
            flush()
            heading, body = text.split("\n")[0], []
        else:
            body.append(text)
    flush()
    _check_units(len(units))
    return Extracted(units, len(units))


# --- Entry point -------------------------------------------------------------------------------


def _check_units(count: int) -> None:
    if count > MAX_UNITS:
        raise DocumentTextError(
            "document_too_long",
            f"This document has {count} pages or sections; the limit is {MAX_UNITS}. "
            "Upload it in smaller parts.",
        )


def _check_chars(count: int) -> int:
    if count > MAX_CHARS:
        raise DocumentTextError(
            "document_too_long",
            "This document has too much text to process. Upload it in smaller parts.",
        )
    return count


def office_part(path_or_file, name: str) -> bool:
    """True when the file is a ZIP archive that contains the given part."""
    try:
        with zipfile.ZipFile(path_or_file) as archive:
            return name in archive.namelist()
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError):
        return False


def extract(path: Path, fmt: str) -> Extracted:
    """Extract located text, or raise DocumentTextError."""
    if fmt == "pdf":
        result = _extract_pdf(path)
    elif fmt in ("pptx", "docx"):
        kind = "PowerPoint" if fmt == "pptx" else "Word"
        try:
            with zipfile.ZipFile(path) as archive:
                package = _Package(archive, kind)
                result = _extract_pptx(package) if fmt == "pptx" else _extract_docx(package)
        except DocumentTextError:
            raise
        except Exception as exc:  # damaged archive, bad XML, encrypted entry, deep nesting
            raise _unreadable(kind) from exc
    else:
        result = _extract_text(path, markdown=fmt == "md")
    if sum(len(u.text) for u in result.units) < MIN_TEXT_CHARS:
        hint = (
            " It may be a scan or contain only images; text in images can't be read yet."
            if fmt in ("pdf", "pptx", "docx")
            else ""
        )
        raise DocumentTextError("no_text_found", f"No readable text was found in this file.{hint}")
    return result
