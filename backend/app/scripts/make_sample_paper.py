"""Build the original sample PDF paper used by the past-paper studio seed (E01, FYP-28).

    python -m app.scripts.make_sample_paper

Writes backend/seed/papers/sle-practice-set-a.pdf. The questions are the team's own original
questions (the seeded q_sle_001-003), not copied from any exam board paper. The PDF is written
by hand (no extra dependency) and is deterministic, so re-running it gives identical bytes.
The question regions in backend/seed/papers.json match the layout below.
"""

from pathlib import Path

from app.core.config import BACKEND_DIR

OUTPUT = BACKEND_DIR / "seed" / "papers" / "sle-practice-set-a.pdf"
PAGE_W, PAGE_H = 595, 842  # A4 in points
LEFT = 64


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


class Page:
    def __init__(self) -> None:
        self.ops: list[str] = []

    def text(self, x: float, y: float, value: str, size: int = 11, bold: bool = False) -> None:
        font = "F2" if bold else "F1"
        self.ops.append(f"BT /{font} {size} Tf {x:.1f} {y:.1f} Td ({_escape(value)}) Tj ET")

    def line(self, x1: float, y1: float, x2: float, y2: float, width: float = 0.6) -> None:
        self.ops.append(f"{width} w {x1:.1f} {y1:.1f} m {x2:.1f} {y2:.1f} l S")

    def footer(self, number: int, total: int) -> None:
        self.line(LEFT, 60, PAGE_W - LEFT, 60, 0.4)
        self.text(
            LEFT,
            44,
            "Original practice paper - AI Education Ecosystem. Not an exam board paper.",
            8,
        )
        self.text(PAGE_W - LEFT - 60, 44, f"Page {number} of {total}", 8)

    def stream(self) -> bytes:
        return "\n".join(self.ops).encode("latin-1")


def _question(page: Page, top: float, number: str, lines: list[str], marks: int) -> None:
    """A question block: number, text, working space and answer lines (top is a PDF y)."""
    page.text(LEFT, top, number, 12, bold=True)
    y = top
    for text in lines:
        page.text(LEFT + 28, y, text, 11)
        y -= 17
    page.text(PAGE_W - LEFT - 24, top, f"[{marks}]", 11, bold=True)
    y -= 150  # working space
    page.text(LEFT + 260, y, "x = ......................", 11)
    page.text(LEFT + 260, y - 24, "y = ......................", 11)


def build_pages() -> list[Page]:
    total = 3
    cover = Page()
    cover.text(LEFT, 770, "AI EDUCATION ECOSYSTEM - ORIGINAL PRACTICE PAPER", 9, bold=True)
    cover.text(LEFT, 730, "Simultaneous Linear Equations", 22, bold=True)
    cover.text(LEFT, 704, "Practice Set A", 16)
    cover.text(LEFT, 676, "Aligned to Cambridge IGCSE Mathematics (0580): solving simultaneous", 10)
    cover.text(
        LEFT, 662, "linear equations. Written by the project team; not a Cambridge paper.", 10
    )
    cover.line(LEFT, 640, PAGE_W - LEFT, 640)
    cover.text(LEFT, 612, "INSTRUCTIONS", 11, bold=True)
    instructions = [
        "Answer all questions.",
        "Show all your working; marks are given for correct method.",
        "Give exact answers.",
        "You may not use a calculator.",
    ]
    for i, item in enumerate(instructions):
        cover.text(LEFT + 12, 590 - i * 20, f"-  {item}", 11)
    cover.text(LEFT, 490, "INFORMATION", 11, bold=True)
    cover.text(LEFT + 12, 468, "-  The total mark for this paper is 10.", 11)
    cover.text(LEFT + 12, 448, "-  Suggested time: 20 minutes.", 11)
    cover.text(
        LEFT + 12, 428, "-  The number of marks for each question is shown in brackets [ ].", 11
    )
    cover.footer(1, total)

    two = Page()
    _question(two, 770, "1", ["Solve the simultaneous equations", "2x + y = 7", "x - y = 2"], 3)
    two.line(LEFT, 470, PAGE_W - LEFT, 470, 0.3)
    _question(two, 440, "2", ["Solve the simultaneous equations", "3x + 2y = 12", "x + 2y = 8"], 3)
    two.footer(2, total)

    three = Page()
    _question(
        three, 770, "3", ["Solve the simultaneous equations", "2x + 3y = 13", "3x - y = 3"], 4
    )
    three.footer(3, total)
    return [cover, two, three]


def build_pdf(pages: list[Page]) -> bytes:
    objects: list[bytes] = []

    def add(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog = add(b"")  # placeholder, filled once the page tree id is known
    tree = add(b"")
    regular = add(
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    )
    bold = add(
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    )
    kids: list[int] = []
    for page in pages:
        content = page.stream()
        stream_id = add(b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream")
        kids.append(
            add(
                b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %d %d] /Contents %d 0 R "
                b"/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> >>"
                % (tree, PAGE_W, PAGE_H, stream_id, regular, bold)
            )
        )
    objects[catalog - 1] = b"<< /Type /Catalog /Pages %d 0 R >>" % tree
    kid_refs = b" ".join(b"%d 0 R" % k for k in kids)
    objects[tree - 1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (kid_refs, len(kids))

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        catalog,
        xref,
    )
    return bytes(out)


def main(output: Path = OUTPUT) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(build_pdf(build_pages()))
    print(f"Wrote {output}")


if __name__ == "__main__":
    main()
