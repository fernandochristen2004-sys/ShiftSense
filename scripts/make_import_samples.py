"""Make the sample schedules the demo offers for "From a photo or PDF".

    python scripts/make_import_samples.py

Writes web/public/samples/typed-schedule.png, handwritten-schedule.jpg and
schedule.pdf. All three hold the same week, written for the demo bistro's staff
(see services/demo.py), so a visitor sees every outcome of an import:

- most people placed in their shifts;
- Kofi and the role "dish" are new, so they're offered as new staff and role;
- Ben is written on Monday, when he isn't available, so his seat stays empty
  with the reason.

The names are made up, so sending these to a free-tier AI shares nothing real.
Needs Pillow and reportlab (dev tools only; the app doesn't use them).
"""

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet

OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "samples"

# (day, time, shift, role, people)
WEEK = [
    ("Mon", "11-3", "Lunch", "Cook", "Priya, Ben"),
    ("Mon", "11-3", "Lunch", "Server", "Farhan"),
    ("Mon", "11-3", "Lunch", "Host", "Gaya"),
    ("Mon", "5-11", "Dinner", "Cook", "Hiro"),
    ("Mon", "5-11", "Dinner", "Server", "Lina, Malik"),
    ("Mon", "5-11", "Dinner", "Bar", "Omar"),
    ("Tue", "11-3", "Lunch", "Cook", "Kasun"),
    ("Tue", "11-3", "Lunch", "Server", "Priya"),
    ("Tue", "11-3", "Lunch", "Host", "Chamari"),
    ("Tue", "5-11", "Dinner", "Cook", "Isuru, Ben"),
    ("Tue", "5-11", "Dinner", "Server", "Gaya"),
    ("Tue", "5-11", "Dinner", "Bar", "Omar"),
    ("Tue", "5-11", "Dinner", "Dish", "Kofi"),
    ("Fri", "10pm-2am", "Late", "Bar", "Jade"),
    ("Fri", "10pm-2am", "Late", "Server", "Farhan"),
]
TITLE = "The Demo Bistro: staff rota"


def font(names: list[str], size: int) -> ImageFont.FreeTypeFont:
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


SANS = ["DejaVuSans.ttf", "Arial.ttf", "FreeSans.ttf"]
SANS_BOLD = ["DejaVuSans-Bold.ttf", "Arial Bold.ttf", "FreeSansBold.ttf"]
HAND = ["DejaVuSans-Oblique.ttf", "FreeSansOblique.ttf", "DejaVuSans.ttf"]


def typed() -> None:
    """A clean printed sheet, like an export from a spreadsheet."""
    cols = ["Day", "Time", "Shift", "Role", "Staff"]
    widths = [110, 170, 140, 140, 300]
    row_h, top = 46, 120
    image = Image.new("RGB", (sum(widths) + 80, top + row_h * (len(WEEK) + 1) + 60), "white")
    draw = ImageDraw.Draw(image)
    draw.text((40, 40), TITLE, fill="#111", font=font(SANS_BOLD, 34))

    x0, y = 40, top
    draw.rectangle([x0, y, x0 + sum(widths), y + row_h], fill="#e8eef6")
    x = x0
    for col, width in zip(cols, widths):
        draw.text((x + 12, y + 11), col, fill="#111", font=font(SANS_BOLD, 22))
        x += width
    previous_day = None
    for day, time, shift, role, people in WEEK:
        y += row_h
        if day != previous_day:
            draw.line([x0, y, x0 + sum(widths), y], fill="#999", width=2)
        else:
            draw.line([x0, y, x0 + sum(widths), y], fill="#ddd", width=1)
        x = x0
        for value, width in zip(
            [day if day != previous_day else "", time, shift, role, people], widths
        ):
            draw.text((x + 12, y + 11), value, fill="#222", font=font(SANS, 22))
            x += width
        previous_day = day
    draw.rectangle([x0, top, x0 + sum(widths), y + row_h], outline="#999", width=2)
    image.save(OUT / "typed-schedule.png", optimize=True)


def handwritten() -> None:
    """Pencil on lined paper, photographed a little crooked."""
    random.seed(7)
    width, line_gap = 1300, 62
    lines = [TITLE.replace("The Demo Bistro: staff rota", "ROTA - week 2")]
    for day in ("Mon", "Tue", "Fri"):
        rows = [r for r in WEEK if r[0] == day]
        groups: dict[tuple[str, str], list[str]] = {}
        for _, time, shift, role, people in rows:
            groups.setdefault((time, shift), []).append(f"{role.lower()}: {people}")
        for (time, shift), parts in groups.items():
            lines.append(f"{day.upper()}  {time}  {shift}")
            lines.append("     " + "   ".join(parts[:2]))
            if len(parts) > 2:
                lines.append("     " + "   ".join(parts[2:]))
    height = 160 + line_gap * len(lines)
    paper = Image.new("RGB", (width, height), "#fbf8ef")
    draw = ImageDraw.Draw(paper)
    for y in range(120, height, line_gap):
        draw.line([0, y, width, y], fill="#b9d3ea", width=2)
    draw.line([90, 0, 90, height], fill="#e9a3a3", width=2)

    ink = (55, 58, 70)
    y = 120 - 44
    for i, text in enumerate(lines):
        x = 110 + random.randint(-4, 6)
        size = 40 if i == 0 else 34
        for ch in text:
            glyph_font = font(HAND, size + random.randint(-2, 3))
            glyph = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
            ImageDraw.Draw(glyph).text((size // 2, size // 3), ch, fill=ink + (235,), font=glyph_font)
            glyph = glyph.rotate(random.uniform(-7, 7), resample=Image.BICUBIC)
            dy = int(3 * math.sin(x / 55)) + random.randint(-2, 2)
            paper.paste(glyph, (x - size // 2, y + dy - size // 3), glyph)
            x += int(glyph_font.getlength(ch) * random.uniform(0.92, 1.08)) + 1
        y += line_gap

    photo = paper.rotate(-2.2, resample=Image.BICUBIC, expand=True, fillcolor="#6b5d4f")
    photo = photo.filter(ImageFilter.GaussianBlur(0.6))
    photo.convert("RGB").save(OUT / "handwritten-schedule.jpg", quality=82)


def pdf() -> None:
    """A two-column printable rota, as text (not a picture) in the PDF."""
    doc = SimpleDocTemplate(str(OUT / "schedule.pdf"), pagesize=landscape(A4), title=TITLE)
    styles = getSampleStyleSheet()
    rows = [["Day", "Shift", "Time", "Role", "Staff"]]
    for day, time, shift, role, people in WEEK:
        rows.append([day, shift, time, role, people])
    table = Table(rows, colWidths=[60, 80, 90, 80, 220])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f2937")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#9ca3af")),
        ("FONTSIZE", (0, 0), (-1, -1), 11),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f3f4f6")]),
    ]))
    doc.build([
        Paragraph(TITLE, styles["Title"]),
        Paragraph("Times are 12-hour: 11-3 is 11 am to 3 pm.", styles["Normal"]),
        Spacer(1, 12),
        table,
    ])


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    typed()
    handwritten()
    pdf()
    for path in sorted(OUT.iterdir()):
        print(f"{path.name}: {path.stat().st_size // 1024} KB")
