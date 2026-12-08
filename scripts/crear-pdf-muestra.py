# Genera public/muestra.pdf: un libro de prueba en inglés (80 páginas, índice con
# capítulos y secciones, dos páginas apaisadas) sin librerías externas.
# Uso: python scripts/crear-pdf-muestra.py
import os
import textwrap

PARAS = [
    "Interest rates are the price of time. When a central bank raises its policy rate, it changes the "
    "trade-off between spending today and saving for tomorrow, and that ripple travels through mortgages, "
    "corporate bonds and the valuation of every asset that pays its owner in the future.",
    "Inflation erodes the purchasing power of money quietly. A rise of two per cent a year looks harmless, "
    "yet over a working life it halves what a fixed salary can buy. That is why investors look at real "
    "returns rather than nominal ones.",
    "Diversification is often described as the only free lunch in finance. By holding assets whose prices "
    "do not move in lockstep, an investor can reduce the volatility of a portfolio without giving up much "
    "of its expected return.",
    "Markets are forward-looking machines. Prices move on surprises, not on news that everyone already "
    "expected, which is why a company can report record profits and still see its shares fall.",
    "The rule of thumb says that bonds zig when equities zag. In practice the correlation between the two "
    "changes with the inflation regime, and the comfortable assumptions of one decade can break in the next.",
    "Behavioural economists have shown that people feel losses roughly twice as strongly as gains of the same "
    "size. Loss aversion explains why so many investors sell winners too early and hold losers too long.",
]

CHAPTERS = [
    "The Price of Time", "Inflation and Real Returns", "Risk and Diversification",
    "How Markets Think", "Bonds in a Changing World", "The Investor's Mind",
    "Costs, Taxes and Frictions", "Building a Plan",
]

PAGES = 80
PORTRAIT = (595, 842)
LANDSCAPE = (842, 595)


def esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def page_stream(n: int, size):
    w, h = size
    chapter = min(len(CHAPTERS) - 1, n // 10)
    lines = []
    y = h - 72
    if n % 10 == 0:
        lines.append(("F2", 22, 72, y, f"Chapter {chapter + 1}. {CHAPTERS[chapter]}"))
        y -= 44
    elif n % 10 == 5:
        lines.append(("F2", 14, 72, y, f"Section {chapter + 1}.2  Going deeper"))
        y -= 30
    width_chars = int((w - 144) / 5.6)
    k = n
    while y > 100:
        para = PARAS[k % len(PARAS)]
        k += 1
        for ln in textwrap.wrap(para, width_chars):
            if y < 100:
                break
            lines.append(("F1", 11, 72, y, ln))
            y -= 16
        y -= 10
    lines.append(("F1", 9, w / 2 - 6, 40, str(n + 1)))
    out = []
    for font, size_, x, yy, txt in lines:
        out.append(f"BT /{font} {size_} Tf {x:.1f} {yy:.1f} Td ({esc(txt)}) Tj ET")
    return "\n".join(out).encode("latin-1")


def build(path: str):
    objs: list[bytes] = []

    def add(b: bytes) -> int:
        objs.append(b)
        return len(objs)

    catalog = add(b"")  # se rellena al final
    pages_id = add(b"")
    f1 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>")
    f2 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    page_ids = []
    for n in range(PAGES):
        size = LANDSCAPE if n in (44, 45) else PORTRAIT
        data = page_stream(n, size)
        content = add(b"<< /Length %d >>\nstream\n" % len(data) + data + b"\nendstream")
        pid = add(
            (
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {size[0]} {size[1]}] "
                f"/Resources << /Font << /F1 {f1} 0 R /F2 {f2} 0 R >> >> /Contents {content} 0 R >>"
            ).encode()
        )
        page_ids.append(pid)

    # Índice: un capítulo cada 10 páginas con una sección en la página 5 de cada uno.
    outlines_id = add(b"")
    chapter_ids = []
    for c, title in enumerate(CHAPTERS):
        chapter_ids.append(add(b""))
    section_ids = [add(b"") for _ in CHAPTERS]
    for c, title in enumerate(CHAPTERS):
        prev = f"/Prev {chapter_ids[c - 1]} 0 R " if c > 0 else ""
        nxt = f"/Next {chapter_ids[c + 1]} 0 R " if c < len(CHAPTERS) - 1 else ""
        objs[chapter_ids[c] - 1] = (
            f"<< /Title ({esc(f'{c + 1}. {title}')}) /Parent {outlines_id} 0 R {prev}{nxt}"
            f"/First {section_ids[c]} 0 R /Last {section_ids[c]} 0 R /Count 1 "
            f"/Dest [{page_ids[c * 10]} 0 R /XYZ 0 842 null] >>"
        ).encode()
        objs[section_ids[c] - 1] = (
            f"<< /Title ({esc(f'{c + 1}.2 Going deeper')}) /Parent {chapter_ids[c]} 0 R "
            f"/Dest [{page_ids[c * 10 + 5]} 0 R /XYZ 0 842 null] >>"
        ).encode()
    objs[outlines_id - 1] = (
        f"<< /Type /Outlines /First {chapter_ids[0]} 0 R /Last {chapter_ids[-1]} 0 R /Count {len(CHAPTERS)} >>"
    ).encode()

    kids = " ".join(f"{p} 0 R" for p in page_ids)
    objs[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {PAGES} >>".encode()
    objs[catalog - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R /Outlines {outlines_id} 0 R /PageMode /UseOutlines >>".encode()
    info = add(b"<< /Title (Money, Time and Risk - libro de muestra) /Producer (lector-pdf) >>")

    out = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root {catalog} 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(out)
    print(f"Creado {path} ({len(out) // 1024} KB, {PAGES} páginas)")


if __name__ == "__main__":
    build(os.path.join(os.path.dirname(__file__), "..", "public", "muestra.pdf"))
