import datetime
import io

from types import SimpleNamespace
from xml.sax.saxutils import escape

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as canvas_module
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    HRFlowable,
    LongTable,
    NextPageTemplate,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

INDIGO = colors.HexColor("#4f46e5")
SLATE = colors.HexColor("#334155")
SLATE_LIGHT = colors.HexColor("#94a3b8")
ROSE = colors.HexColor("#e11d48")
EMERALD = colors.HexColor("#059669")
AMBER = colors.HexColor("#d97706")
SKY = colors.HexColor("#0284c7")

STATUS_COLORS = {
    "PENDING": AMBER,
    "APPROVED": EMERALD,
    "ISSUED": INDIGO,
    "REJECTED": ROSE,
}


def _h(c):
    """'#rrggbb' string for inline <font color="…"> markup."""
    return "#" + c.hexval()[2:]


def _mk_theme(primary, deep, light, line, zebra, on_band, blurb, mark):
    return SimpleNamespace(
        primary=colors.HexColor(primary),
        deep=colors.HexColor(deep),
        light=colors.HexColor(light),
        line=colors.HexColor(line),
        zebra=colors.HexColor(zebra),
        on_band=colors.HexColor(on_band),
        blurb=blurb,
        mark=mark,
    )


# Each report family carries its own colour identity, so a reader can tell
# "the procurement report" from "the finance report" at a glance.
THEMES = {
    "requisition": _mk_theme(
        "#4f46e5", "#3730a3", "#eef2ff", "#c7d2fe", "#f6f7ff", "#c7d2fe",
        "Store Requisitions", "RQ",
    ),
    "requisitions": _mk_theme(
        "#7c3aed", "#5b21b6", "#f5f3ff", "#ddd6fe", "#faf8ff", "#ddd6fe",
        "Store Requisitions", "RQ",
    ),
    "purchases": _mk_theme(
        "#d97706", "#92400e", "#fffbeb", "#fde68a", "#fffdf4", "#fcd34d",
        "Procurement & Purchases", "PU",
    ),
    "suppliers": _mk_theme(
        "#2563eb", "#1e3a8a", "#eff6ff", "#bfdbfe", "#f6faff", "#bfdbfe",
        "Supplier Accounts", "SA",
    ),
    "movements": _mk_theme(
        "#0891b2", "#155e75", "#ecfeff", "#a5f3fc", "#f4fdff", "#a5f3fc",
        "Inventory · Stock Movements", "SM",
    ),
    "daily": _mk_theme(
        "#059669", "#065f46", "#ecfdf5", "#d1fae5", "#f6fdf9", "#a7f3d0",
        "Finance · Daily Operations", "DR",
    ),
    "items": _mk_theme(
        "#0d9488", "#115e59", "#f0fdfa", "#99f6e4", "#f4fdfb", "#99f6e4",
        "Inventory · Item Catalogue", "IT",
    ),
}

MARGIN = 16 * mm
PAGE_W, PAGE_H = A4
CONTENT_W = PAGE_W - 2 * MARGIN
SIG_AREA_H = 34 * mm
FOOTER_H = 9 * mm

# Page chrome geometry — the masthead is drawn edge-to-edge on the canvas,
# so the story itself only holds cards + tables.
INK = colors.HexColor("#0f172a")
MAST_H = 30 * mm
STRIP_H = 8 * mm
EDGE_W = 1.8 * mm
RUN_H = 12 * mm

LABEL = ParagraphStyle(
    "label", fontName="Helvetica", fontSize=6.8, textColor=SLATE_LIGHT,
    leading=9, spaceAfter=1,
)
BODY = ParagraphStyle(
    "body", fontName="Helvetica", fontSize=8.5, textColor=SLATE, leading=11.5,
)
KPI = ParagraphStyle(
    "kpi", fontName="Helvetica-Bold", fontSize=11, textColor=INK,
    leading=13,
)
FOOT = ParagraphStyle(
    "foot", fontName="Helvetica", fontSize=6.8, textColor=SLATE_LIGHT,
    leading=9,
)


def company_profile():
    """Company letterhead details — the `company` group inside the global
    POS defaults, edited from the dashboard Settings modal."""
    try:
        from branches.models import pos_defaults

        data = pos_defaults().get("company")
    except Exception:
        data = None
    return data if isinstance(data, dict) else {}


def _fmt_num(v):
    if v is None:
        return "—"
    s = f"{float(v):,.2f}"
    return s[:-3] if s.endswith(".00") else s


def _esc(v):
    """Escape user-supplied text for reportlab's Paragraph XML parser.

    Names/reasons/notes containing ``<tag`` or ``&#;``-style fragments would
    otherwise raise a paraparser ValueError and 500 the whole PDF."""
    return escape(str(v))


def _fmt_dt(v):
    return v.strftime("%d %b %Y, %H:%M") if v else "—"


def _fmt_d(v):
    if not v:
        return "—"
    if isinstance(v, str):
        try:
            v = datetime.date.fromisoformat(v)
        except ValueError:
            return v
    return v.strftime("%d %b %Y")


def _story(req):
    story = []
    theme = THEMES["requisition"]

    # ---- Stat cards ----
    meta = [
        ("DATE GENERATED", _fmt_dt(req.created_at)),
        ("DATE TO BE SUPPLIED", _fmt_d(req.supply_date)),
        ("DEPARTMENT", req.department or "—"),
        (
            "REQUESTED BY",
            f"{req.requested_by.full_name} · {req.requested_by.login_code}"
            if req.requested_by
            else "—",
        ),
    ]
    story.append(_meta_strip(meta, theme))
    story.append(Spacer(1, 6 * mm))

    # ---- Items table ----
    rows = [["S/NO", "ITEM DESCRIPTION", "UOM", "QTY", "BUYING PRICE", "AMOUNT"]]
    total = 0.0
    lines = list(req.lines.all())
    for i, line in enumerate(lines, 1):
        custom = line.item_id is None
        name = line.custom_name if custom else line.item.name
        uom = line.unit_of_measure or (
            line.item.unit_of_measure if line.item else "—"
        )
        lt = (
            float(line.qty) * float(line.buying_price)
            if line.buying_price is not None
            else None
        )
        if lt is not None:
            total += lt
        label = (
            f'{_esc(name)}<font color="#d97706" size="7">  · CUSTOM</font>'
            if custom
            else _esc(name)
        )
        rows.append(
            [
                str(i),
                Paragraph(label, BODY),
                uom,
                _fmt_num(line.qty),
                _fmt_num(line.buying_price),
                _fmt_num(lt),
            ]
        )
    rows.append(
        ["", "", "", "", "GRAND TOTAL", _fmt_num(total)]
    )

    tbl = Table(
        rows,
        colWidths=[
            CONTENT_W * 0.06,
            CONTENT_W * 0.47,
            CONTENT_W * 0.09,
            CONTENT_W * 0.10,
            CONTENT_W * 0.14,
            CONTENT_W * 0.14,
        ],
        repeatRows=1,
    )
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), theme.deep),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 7.5),
        ("FONTNAME", (0, 1), (-1, -2), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8.5),
        ("TEXTCOLOR", (0, 1), (-1, -2), SLATE),
        ("ALIGN", (2, 0), (2, -1), "CENTER"),
        ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
        ("ALIGN", (0, 0), (0, -1), "CENTER"),
        ("BACKGROUND", (0, -1), (-1, -1), theme.light),
        ("FONTNAME", (4, -1), (-1, -1), "Helvetica-Bold"),
        ("TEXTCOLOR", (4, -1), (-1, -1), theme.deep),
        ("FONTSIZE", (4, -1), (-1, -1), 9),
        ("LINEABOVE", (0, -1), (-1, -1), 0.9, theme.primary),
        ("LINEBELOW", (0, 0), (-1, 0), 1.1, theme.primary),
        ("LINEBELOW", (0, 1), (-1, -2), 0.4, theme.line),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, 0), 6),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
        ("TOPPADDING", (0, 1), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 1), (-1, -1), 5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    for r in range(1, len(rows) - 1):
        if r % 2 == 0:
            style.append(("BACKGROUND", (0, r), (-1, r), theme.zebra))
    tbl.setStyle(TableStyle(style))
    story.append(tbl)
    story.append(Spacer(1, 1.5 * mm))
    story.append(
        Paragraph(
            "*  Item not registered in the store system (custom requisition "
            "line).",
            FOOT,
        )
    )
    story.append(Spacer(1, 5 * mm))

    if req.notes:
        notes_tbl = Table(
            [
                [Paragraph("NOTES", LABEL)],
                [Paragraph(_esc(req.notes), BODY)],
            ],
            colWidths=[CONTENT_W],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fffbeb")),
                    ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#fde68a")),
                    ("LINEBEFORE", (0, 0), (0, -1), 2.5, AMBER),
                    ("LEFTPADDING", (0, 0), (-1, -1), 9),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                ]
            ),
        )
        story.append(notes_tbl)

    # Reserve the signature area so content never overlaps it; signatures are
    # drawn at the bottom of the last page by the page callback.
    story.append(Spacer(1, SIG_AREA_H + 4 * mm))
    return story


class _CountingCanvas(canvas_module.Canvas):
    """Pass 1: just records the total number of pages."""

    pages = 0

    def showPage(self):
        type(self).pages = self._pageNumber
        super().showPage()


def _draw_footer(c, theme, left_text, right_text, center=None):
    c.saveState()
    c.setStrokeColor(theme.line)
    c.setLineWidth(0.5)
    c.line(MARGIN, FOOTER_H + 4 * mm, PAGE_W - MARGIN, FOOTER_H + 4 * mm)
    c.setFillColor(theme.primary)
    c.rect(
        MARGIN, FOOTER_H - 0.1 * mm, 2.1 * mm, 2.1 * mm, stroke=0, fill=1
    )
    c.setFont("Helvetica", 6.5)
    c.setFillColor(SLATE_LIGHT)
    c.drawString(MARGIN + 3.6 * mm, FOOTER_H, left_text)
    c.drawRightString(PAGE_W - MARGIN, FOOTER_H, right_text)
    if center:
        c.setFont("Helvetica-Bold", 6.5)
        c.setFillColor(theme.deep)
        c.drawCentredString(PAGE_W / 2, FOOTER_H, center)
    c.restoreState()


def _draw_edge(c, theme):
    """Coloured page-edge 'spine' — the report's identity strip."""
    c.saveState()
    c.setFillColor(theme.primary)
    c.rect(0, 0, EDGE_W, PAGE_H, stroke=0, fill=1)
    c.restoreState()


def _draw_masthead(c, theme, heading, right=None, company=None):
    """Full-bleed dark masthead: monogram tile, big title, tinted subtitle,
    accent strip along the base and a white tag/status pill on the right.
    A light company letterhead strip sits directly underneath."""
    band_y = PAGE_H - MAST_H
    mid = band_y + MAST_H / 2
    c.saveState()
    c.setFillColor(INK)
    c.rect(0, band_y, PAGE_W, MAST_H, stroke=0, fill=1)
    c.setFillColor(theme.primary)
    c.rect(0, band_y - 1.6 * mm, PAGE_W, 1.6 * mm, stroke=0, fill=1)

    ts = 9.5 * mm
    tx, ty = MARGIN, mid - ts / 2
    c.roundRect(tx, ty, ts, ts, 2 * mm, stroke=0, fill=1)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 9)
    c.drawCentredString(tx + ts / 2, ty + ts / 2 - 3.1, theme.mark)

    x = tx + ts + 4.5 * mm
    c.setFont("Helvetica-Bold", 16.5)
    c.drawString(x, mid + 0.8 * mm, heading)
    c.setFont("Helvetica", 7)
    c.setFillColor(theme.on_band)
    c.drawString(x, mid - 3.6 * mm, f"MY-ACCOUNTANT · {theme.blurb}")

    rx = PAGE_W - MARGIN
    if right and right.get("big"):
        c.setFillColor(colors.white)
        c.setFont("Helvetica-Bold", 14)
        c.drawRightString(rx, mid + 2.4 * mm, right["big"])
        pill_y = mid - 4.8 * mm
    else:
        pill_y = mid - 3.4 * mm
    tag = (right or {}).get("pill") or (right or {}).get("tag") or "REPORT"
    tag_color = (right or {}).get("pill_color") or theme.deep
    pw, ph = 26 * mm, 6.8 * mm
    c.setFillColor(colors.white)
    c.roundRect(rx - pw, pill_y, pw, ph, 3 * mm, stroke=0, fill=1)
    c.setFillColor(tag_color)
    c.setFont("Helvetica-Bold", 8)
    c.drawCentredString(rx - pw / 2, pill_y + ph / 2 - 2.8, str(tag))

    # ---- Company letterhead strip ----
    company = company or {}
    strip_top = band_y - 1.6 * mm
    strip_bot = strip_top - STRIP_H
    c.setFillColor(theme.light)
    c.rect(0, strip_bot, PAGE_W, STRIP_H, stroke=0, fill=1)
    c.setStrokeColor(theme.line)
    c.setLineWidth(0.5)
    c.line(0, strip_bot, PAGE_W, strip_bot)

    name = (company.get("name") or "").strip() or "MY-ACCOUNTANT"
    sub = " · ".join(
        (company.get(k) or "").strip()
        for k in ("tagline", "address")
        if (company.get(k) or "").strip()
    )
    c.setFillColor(theme.deep)
    c.setFont("Helvetica-Bold", 8.5)
    c.drawString(MARGIN, strip_bot + 4.7 * mm, name.upper())
    if sub:
        c.setFillColor(SLATE)
        c.setFont("Helvetica", 6.3)
        c.drawString(MARGIN, strip_bot + 1.5 * mm, sub)
    bits = [
        (company.get("phone") or "").strip(),
        (company.get("email") or "").strip(),
        (
            f"PIN {(company.get('kra_pin') or '').strip()}"
            if (company.get("kra_pin") or "").strip()
            else ""
        ),
        (company.get("website") or "").strip(),
    ]
    bits = [b for b in bits if b]
    if bits:
        c.setFillColor(SLATE)
        c.setFont("Helvetica", 6.3)
        half = (len(bits) + 1) // 2
        c.drawRightString(
            PAGE_W - MARGIN, strip_bot + 4.7 * mm, " · ".join(bits[:half])
        )
        if bits[half:]:
            c.drawRightString(
                PAGE_W - MARGIN,
                strip_bot + 1.5 * mm,
                " · ".join(bits[half:]),
            )
    c.restoreState()


def _draw_running_header(c, theme, heading):
    c.saveState()
    c.setFont("Helvetica-Bold", 8)
    c.setFillColor(INK)
    c.drawString(MARGIN, PAGE_H - 9 * mm, heading)
    c.setFont("Helvetica", 7)
    c.setFillColor(SLATE_LIGHT)
    c.drawRightString(
        PAGE_W - MARGIN,
        PAGE_H - 9 * mm,
        f"MY-ACCOUNTANT · {theme.blurb}",
    )
    c.setStrokeColor(theme.line)
    c.setLineWidth(0.6)
    c.line(
        MARGIN, PAGE_H - 11.5 * mm, PAGE_W - MARGIN, PAGE_H - 11.5 * mm
    )
    c.restoreState()


def _frames_and_chrome(theme, heading, right=None):
    """First-page frame clears the masthead + letterhead strip; later
    pages clear the slim running header. Page callbacks draw the chrome."""
    company = company_profile()
    company_name = (company.get("name") or "").strip().upper() or None
    bottom = MARGIN + FOOTER_H
    f_first = Frame(
        MARGIN, bottom, CONTENT_W,
        PAGE_H - (MAST_H + STRIP_H + 8 * mm) - bottom,
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
    )
    f_later = Frame(
        MARGIN, bottom, CONTENT_W,
        PAGE_H - (RUN_H + 5 * mm) - bottom,
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
    )

    def on_first(c, _doc):
        _draw_masthead(c, theme, heading, right, company)
        _draw_edge(c, theme)
        _draw_footer(
            c, theme, f"MY-ACCOUNTANT · {theme.blurb}",
            f"Page {c.getPageNumber()}", center=company_name,
        )

    def on_later(c, _doc):
        _draw_running_header(c, theme, heading)
        _draw_edge(c, theme)
        _draw_footer(
            c, theme, f"MY-ACCOUNTANT · {theme.blurb}",
            f"Page {c.getPageNumber()}", center=company_name,
        )

    return f_first, f_later, on_first, on_later


def _themed_doc(buf, doc_title, theme, heading, right=None, chrome=True):
    f_first, f_later, on_first, on_later = _frames_and_chrome(
        theme, heading, right
    )
    doc = BaseDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=MARGIN,
        bottomMargin=MARGIN,
        title=doc_title,
        author="MY-ACCOUNTANT Store Management",
        subject=doc_title,
    )
    noop = lambda *_a, **_k: None
    doc.addPageTemplates(
        [
            PageTemplate(
                id="first", frames=[f_first],
                onPage=on_first if chrome else noop,
            ),
            PageTemplate(
                id="later", frames=[f_later],
                onPage=on_later if chrome else noop,
            ),
        ]
    )
    return doc


def _signature_canvas_maker(total_pages, theme, right):
    company = company_profile()
    company_name = (company.get("name") or "").strip().upper() or None

    class SignedCanvas(canvas_module.Canvas):
        def __init__(self, *args, req=None, **kwargs):
            super().__init__(*args, **kwargs)
            self._req = req

        def showPage(self):
            self._decorate()
            super().showPage()

        def _decorate(self):
            page = self._pageNumber
            if page == 1:
                _draw_masthead(
                    self, theme, "STORE REQUISITION", right, company
                )
            else:
                _draw_running_header(self, theme, "STORE REQUISITION")
            _draw_edge(self, theme)
            _draw_footer(
                self,
                theme,
                "MY-ACCOUNTANT · Store Requisitions · "
                "signatures recorded as 6-digit staff codes",
                f"Page {page} of {total_pages}",
                center=company_name,
            )
            if page == total_pages:
                self._draw_signatures()

        def _draw_signatures(self):
            c = self
            req = self._req
            y0 = FOOTER_H + 8 * mm  # bottom of the signature area
            col_w = CONTENT_W / 3.0

            c.saveState()
            c.setFillColor(theme.primary)
            c.rect(
                MARGIN,
                y0 + SIG_AREA_H - 6.9 * mm,
                2.1 * mm,
                2.1 * mm,
                stroke=0,
                fill=1,
            )
            c.setFont("Helvetica-Bold", 7)
            c.setFillColor(theme.deep)
            c.drawString(
                MARGIN + 3.6 * mm,
                y0 + SIG_AREA_H - 6.2 * mm,
                "AUTHORISED SIGNATURES",
            )
            c.setStrokeColor(theme.line)
            c.setLineWidth(0.5)
            c.line(
                MARGIN + 42 * mm,
                y0 + SIG_AREA_H - 5.6 * mm,
                PAGE_W - MARGIN,
                y0 + SIG_AREA_H - 5.6 * mm,
            )

            slots = [
                (
                    "REQUESTED / GENERATED BY",
                    req.requested_by,
                    req.created_at,
                ),
                ("APPROVED BY", req.approved_by, req.approved_at),
                ("ISSUED BY", req.issued_by, req.issued_at),
            ]
            line_y = y0 + 8 * mm
            for i, (label, user, when) in enumerate(slots):
                x = MARGIN + i * col_w + 4 * mm
                w = col_w - 10 * mm
                c.setFont("Helvetica", 6.3)
                c.setFillColor(SLATE_LIGHT)
                c.drawString(x, y0 + SIG_AREA_H - 12 * mm, label)
                if user:
                    c.setStrokeColor(SLATE)
                    c.setLineWidth(0.9)
                    c.line(x, line_y, x + w, line_y)
                    c.setFont("Helvetica-Bold", 9)
                    c.setFillColor(SLATE)
                    c.drawString(x, line_y - 4.5 * mm, user.full_name or "—")
                    c.setFont("Helvetica", 6.8)
                    c.setFillColor(SLATE_LIGHT)
                    c.drawString(
                        x,
                        line_y - 9 * mm,
                        f"CODE {user.login_code}   ·   {_fmt_dt(when)}",
                    )
                else:
                    c.setStrokeColor(SLATE_LIGHT)
                    c.setLineWidth(0.6)
                    c.setDash(2, 2)
                    c.line(x, line_y, x + w, line_y)
                    c.setDash()
                    c.setFont("Helvetica", 7)
                    c.setFillColor(SLATE_LIGHT)
                    c.drawString(x, line_y - 4.5 * mm, "Pending signature")
            c.restoreState()

    return SignedCanvas


def _meta_strip(pairs, theme):
    """One rounded stat card per (label, value) pair."""
    cards = [
        Table(
            [
                [
                    Paragraph(
                        f'<font color="{_h(theme.deep)}">{_esc(k)}</font>',
                        LABEL,
                    )
                ],
                [Paragraph(_esc(v), KPI)],
            ],
            colWidths=["*"],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), theme.light),
                    ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                    ("LEFTPADDING", (0, 0), (-1, -1), 9),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                    ("TOPPADDING", (0, 0), (-1, 0), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, 0), 1),
                    ("TOPPADDING", (0, 1), (-1, 1), 0.5),
                    ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
                    ("LINEBEFORE", (0, 0), (0, -1), 2.4, theme.primary),
                ]
            ),
        )
        for k, v in pairs
    ]
    return Table(
        [cards],
        colWidths=["*"] * len(cards),
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-2, -1), 6),
                ("RIGHTPADDING", (-1, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        ),
    )


_HEAD_ALIGN = {"LEFT": 0, "CENTER": 1, "RIGHT": 2}


def _head_para(text, align):
    return Paragraph(
        _esc(text),
        ParagraphStyle(
            "hcell",
            fontName="Helvetica-Bold",
            fontSize=7.5,
            textColor=colors.white,
            leading=9,
            alignment=_HEAD_ALIGN.get(align, 0),
        ),
    )


def _report_table(headers, rows, widths, aligns, footers, theme):
    # Paragraph headers so long labels wrap inside narrow columns instead
    # of bleeding into the next column.
    headers = [
        h if isinstance(h, Paragraph) else _head_para(h, aligns[i])
        for i, h in enumerate(headers)
    ]
    data = [headers, *rows, *[cells for cells, _ in footers]]
    tbl = LongTable(
        data,
        colWidths=[CONTENT_W * w for w in widths],
        repeatRows=1,
    )
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), theme.deep),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 7.5),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8),
        ("TEXTCOLOR", (0, 1), (-1, -1), SLATE),
        ("LINEBELOW", (0, 0), (-1, 0), 1.1, theme.primary),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, 0), 6),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
        ("TOPPADDING", (0, 1), (-1, -1), 4.5),
        ("BOTTOMPADDING", (0, 1), (-1, -1), 4.5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    for i, align in enumerate(aligns):
        style.append(("ALIGN", (i, 0), (i, -1), align))
    for r in range(1, len(rows) + 1):
        if r % 2 == 0:
            style.append(("BACKGROUND", (0, r), (-1, r), theme.zebra))
        style.append(("LINEBELOW", (0, r), (-1, r), 0.4, theme.line))
    for i, (_cells, span_to) in enumerate(footers):
        r = len(rows) + 1 + i
        style += [
            ("BACKGROUND", (0, r), (-1, r), theme.light),
            ("FONTNAME", (0, r), (-1, r), "Helvetica-Bold"),
            ("TEXTCOLOR", (0, r), (-1, r), theme.deep),
            ("LINEABOVE", (0, r), (-1, r), 0.9, theme.primary),
        ]
        if span_to:
            style.append(("SPAN", (0, r), (span_to, r)))
            style.append(("ALIGN", (0, r), (span_to, r), "RIGHT"))
    tbl.setStyle(TableStyle(style))
    return tbl


def _generate_report(doc_title, heading, meta, headers, rows, widths, aligns,
                     footers, theme):
    story = [
        _meta_strip(meta, theme),
        Spacer(1, 6 * mm),
        _report_table(headers, rows, widths, aligns, footers, theme),
    ]
    buf = io.BytesIO()
    _themed_doc(buf, doc_title, theme, heading).build(
        [NextPageTemplate("later"), *story]
    )
    buf.seek(0)
    return buf


def _fmt_dtm(v):
    return v.strftime("%d %b %y, %H:%M") if v else "—"


def _status_para(status):
    return Paragraph(
        f'<font color="{_h(STATUS_COLORS.get(status, SLATE))}">'
        f"<b>{_esc(status)}</b></font>",
        BODY,
    )


def _paid_para(paid):
    if paid is None:
        return "—"
    if paid:
        return Paragraph(
            f'<font color="{_h(EMERALD)}"><b>PAID</b></font>', BODY
        )
    return Paragraph(
        f'<font color="{_h(ROSE)}"><b>UNPAID</b></font>', BODY
    )


def build_requisitions_report_pdf(requisitions, start=None, end=None):
    rows = []
    total = 0.0
    pending = 0
    for req in requisitions:
        lines = list(req.lines.all())
        amount = sum(
            float(l.qty) * float(l.buying_price)
            for l in lines
            if l.buying_price is not None
        )
        total += amount
        if req.status == "PENDING":
            pending += 1
        rows.append(
            [
                f"REQ-{req.pk:04d}",
                Paragraph(_esc(req.department or "—"), BODY),
                _status_para(req.status),
                str(len(lines)),
                _fmt_num(amount),
                req.requested_by.full_name if req.requested_by else "—",
                _fmt_dtm(req.created_at),
                _fmt_d(req.supply_date),
            ]
        )
    return _generate_report(
        "Requisitions Report",
        "STORE REQUISITIONS REPORT",
        [
            ("GENERATED", _fmt_dtm(timezone.localtime())),
            ("PERIOD", _period_label(start, end)),
            ("REQUISITIONS", str(len(requisitions))),
            ("PENDING", str(pending)),
            ("TOTAL VALUE", _fmt_num(total)),
        ],
        [
            "REQ NO",
            "DEPARTMENT",
            "STATUS",
            "ITEMS",
            "AMOUNT",
            "REQUESTED BY",
            "GENERATED",
            "SUPPLY DATE",
        ],
        rows,
        [0.11, 0.14, 0.12, 0.07, 0.11, 0.16, 0.15, 0.14],
        ["LEFT", "LEFT", "CENTER", "CENTER", "RIGHT", "LEFT", "LEFT", "LEFT"],
        [(["GRAND TOTAL", "", "", "", _fmt_num(total), "", "", ""], 3)],
        THEMES["requisitions"],
    )


def build_purchase_report_pdf(movements, start=None, end=None):
    rows = []
    total = 0.0
    total_qty = 0.0
    unpaid_value = 0.0
    for m in movements:
        amount = (
            float(m.qty) * float(m.buying_price)
            if m.buying_price is not None
            else None
        )
        if amount:
            total += amount
            if m.paid is False:
                unpaid_value += amount
        total_qty += float(m.qty)
        rows.append(
            [
                _fmt_dtm(m.created_at),
                Paragraph(_esc(m.item.name), BODY),
                m.item.unit_of_measure,
                _fmt_num(m.qty),
                _fmt_num(m.buying_price),
                _fmt_num(amount),
                Paragraph(_esc(m.supplier.name if m.supplier else "—"), BODY),
                _paid_para(m.paid),
                m.created_by.full_name if m.created_by else "—",
            ]
        )
    return _generate_report(
        "Purchase Report",
        "STORE PURCHASE REPORT",
        [
            ("GENERATED", _fmt_dtm(timezone.localtime())),
            ("PERIOD", _period_label(start, end)),
            ("PURCHASES", str(len(movements))),
            ("TOTAL QTY", _fmt_num(total_qty)),
            ("TOTAL SPENT", _fmt_num(total)),
            ("UNPAID", _fmt_num(unpaid_value)),
        ],
        [
            "DATE",
            "ITEM",
            "UOM",
            "QTY",
            "UNIT PRICE",
            "AMOUNT",
            "SUPPLIER",
            "STATUS",
            "RECORDED BY",
        ],
        rows,
        [0.13, 0.18, 0.07, 0.07, 0.09, 0.10, 0.14, 0.10, 0.12],
        [
            "LEFT",
            "LEFT",
            "CENTER",
            "RIGHT",
            "RIGHT",
            "RIGHT",
            "LEFT",
            "CENTER",
            "LEFT",
        ],
        [(["GRAND TOTAL", "", "", "", "", _fmt_num(total), "", "", ""], 4)],
        THEMES["purchases"],
    )


def _paid_pct_para(deliveries, paid_count):
    if not deliveries:
        return "—"
    pct = round(paid_count / deliveries * 100)
    tone = EMERALD if pct >= 80 else (AMBER if pct >= 40 else ROSE)
    return Paragraph(
        f'<font color="{_h(tone)}"><b>{pct}%</b></font>', BODY
    )


def build_suppliers_report_pdf(suppliers, section=None, start=None, end=None):
    rows = []
    total_value = 0.0
    total_balance = 0.0
    total_deliveries = 0
    for s in suppliers:
        deliveries = s["deliveries"]
        value = float(s["value"] or 0)
        balance = float(s["balance"] or 0)
        total_deliveries += deliveries
        total_value += value
        total_balance += balance
        rows.append(
            [
                Paragraph(_esc(s["supplier__name"]), BODY),
                Paragraph(_esc(s["supplier__contact"] or "—"), BODY),
                str(deliveries),
                str(s["items"]),
                _fmt_num(value),
                _paid_pct_para(deliveries, s["paid_count"]),
                _fmt_num(balance),
                _fmt_d(s["last"]),
            ]
        )
    heading = "SUPPLIER ACCOUNTS REPORT"
    if section:
        heading += f" — {section.upper()} ITEMS"
    return _generate_report(
        "Suppliers Report",
        heading,
        [
            ("GENERATED", _fmt_dtm(timezone.localtime())),
            ("PERIOD", _period_label(start, end)),
            ("SUPPLIERS", str(len(suppliers))),
            ("DELIVERIES", str(total_deliveries)),
            ("TOTAL VALUE", _fmt_num(total_value)),
            ("OUTSTANDING", _fmt_num(total_balance)),
        ],
        [
            "SUPPLIER",
            "CONTACT",
            "DELIVERIES",
            "ITEMS",
            "TOTAL VALUE",
            "PAID",
            "BALANCE",
            "LAST SUPPLY",
        ],
        rows,
        [0.19, 0.16, 0.08, 0.07, 0.12, 0.08, 0.12, 0.18],
        [
            "LEFT",
            "LEFT",
            "RIGHT",
            "RIGHT",
            "RIGHT",
            "CENTER",
            "RIGHT",
            "LEFT",
        ],
        [
            (
                [
                    "GRAND TOTAL",
                    "",
                    "",
                    "",
                    _fmt_num(total_value),
                    "",
                    _fmt_num(total_balance),
                    "",
                ],
                3,
            )
        ],
        THEMES["suppliers"],
    )


def _period_label(start, end):
    if start and end:
        return (
            _fmt_d(start)
            if start == end
            else f"{_fmt_d(start)} – {_fmt_d(end)}"
        )
    if start:
        return f"FROM {_fmt_d(start)}"
    if end:
        return f"UNTIL {_fmt_d(end)}"
    return "ALL TIME"


def build_movement_report_pdf(movements, mv_type=None, start=None, end=None):
    kind_meta = {
        "STOCK_IN": ("STOCK IN", EMERALD),
        "STOCK_OUT": ("STOCK OUT", ROSE),
        "SALE": ("SALE", SKY),
        "RETURN": ("RETURN", SLATE),
        "TRADE_OUT": ("TRADE OUT", AMBER),
        "TRANSFER": ("TRANSFER", INDIGO),
        "PRODUCED": ("PRODUCED", INDIGO),
    }
    rows = []
    total_in = 0.0
    total_out = 0.0
    for m in movements:
        label, color = kind_meta.get(m.type, (m.type, SLATE))
        is_in = m.kind == "STOCK_IN"
        if is_in:
            total_in += float(m.qty)
        else:
            total_out += float(m.qty)
        if m.kind == "STOCK_IN":
            details = m.supplier.name if m.supplier else "—"
            if m.paid is False:
                details += " · UNPAID"
        elif m.kind == "STOCK_OUT":
            details = m.reason or "—"
            if m.money_returned and m.returned_amount:
                details += f" · REFUNDED {_fmt_num(m.returned_amount)}"
        elif m.kind == "TRADE_OUT":
            details = m.get_trade_reason_display() or "—"
            if m.trade_party:
                details += f" · {m.trade_party.name}"
        else:
            details = "—"
        rows.append(
            [
                _fmt_dtm(m.created_at),
                Paragraph(
                    f'<font color="{_h(color)}">'
                    f"<b>{_esc(label)}</b></font>",
                    BODY,
                ),
                Paragraph(_esc(m.item.name), BODY),
                m.item.unit_of_measure,
                _fmt_num(m.qty) if is_in else "",
                "" if is_in else _fmt_num(m.qty),
                Paragraph(_esc(details), BODY),
                m.created_by.full_name if m.created_by else "—",
            ]
        )
    meta = [
        ("GENERATED", _fmt_dtm(timezone.localtime())),
        ("PERIOD", _period_label(start, end)),
    ]
    if mv_type:
        meta.append(
            (
                "TYPE",
                kind_meta.get(mv_type.upper(), (mv_type.upper(), SLATE))[0],
            )
        )
    meta += [
        ("ENTRIES", str(len(movements))),
        ("TOTAL IN", _fmt_num(total_in)),
        ("TOTAL OUT", _fmt_num(total_out)),
        ("NET FLOW", _fmt_num(total_in - total_out)),
    ]
    return _generate_report(
        "Stock Movement Report",
        "STOCK MOVEMENT REPORT",
        meta,
        ["DATE", "TYPE", "ITEM", "UOM", "IN", "OUT", "DETAILS", "BY"],
        rows,
        [0.13, 0.13, 0.19, 0.08, 0.08, 0.08, 0.19, 0.12],
        [
            "LEFT",
            "LEFT",
            "LEFT",
            "CENTER",
            "RIGHT",
            "RIGHT",
            "LEFT",
            "LEFT",
        ],
        [
            (
                [
                    "TOTALS",
                    "",
                    "",
                    "",
                    _fmt_num(total_in),
                    _fmt_num(total_out),
                    "",
                    "",
                ],
                3,
            )
        ],
        THEMES["movements"],
    )


def build_requisition_pdf(req):
    theme = THEMES["requisition"]
    right = {
        "big": f"REQ-{req.pk:04d}",
        "pill": req.status,
        "pill_color": STATUS_COLORS.get(req.status, SLATE),
    }
    # Pass 1 — count pages (build() consumes the story, so each pass gets
    # a freshly generated one)
    _CountingCanvas.pages = 0
    probe = io.BytesIO()
    _themed_doc(
        probe, "requisition", theme, "STORE REQUISITION", right,
        chrome=False,
    ).build(
        [NextPageTemplate("later"), *_story(req)],
        canvasmaker=_CountingCanvas,
    )
    total_pages = max(_CountingCanvas.pages, 1)

    # Pass 2 — real build, signatures + chrome drawn by the canvas
    buf = io.BytesIO()
    SignedCanvas = _signature_canvas_maker(total_pages, theme, right)

    def maker(*args, **kwargs):
        return SignedCanvas(*args, req=req, **kwargs)

    doc = _themed_doc(
        buf,
        f"Store Requisition REQ-{req.pk:04d}",
        theme,
        "STORE REQUISITION",
        right,
        chrome=False,
    )
    doc.build(
        [NextPageTemplate("later"), *_story(req)], canvasmaker=maker
    )
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# Daily report (money flow + itemized activity for one day)
# ---------------------------------------------------------------------------

_DAILY_FLOW_ROWS = [
    ("opening_float", "Opening float", 1),
    ("sales", "Sales collected", 1),
    ("credits", "Credit payments collected", 1),
    ("prepayments", "Customer prepayments collected", 1),
    ("returns", "Returns paid", -1),
    ("expenses", "Expenses paid", -1),
    ("banking", "Banking (Owner drawing)", -1),
]

_SECTION_TOTAL = ParagraphStyle(
    "sec_total", fontName="Helvetica-Bold", fontSize=10.5,
    textColor=SLATE, leading=13, alignment=2,
)


def _to_dt(v):
    """Accept a datetime/date or an ISO-8601 serializer string."""
    if isinstance(v, datetime.datetime):
        return v
    if isinstance(v, datetime.date):
        return datetime.datetime.combine(v, datetime.time())
    if isinstance(v, str):
        try:
            return datetime.datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError:
            try:
                return datetime.datetime.combine(
                    datetime.date.fromisoformat(v), datetime.time()
                )
            except ValueError:
                return None
    return None


def _fmt_time(v):
    dt = _to_dt(v)
    return dt.strftime("%H:%M") if dt else "—"


def _fmt_dval(v):
    dt = _to_dt(v)
    return dt.strftime("%d %b %Y") if dt else (v or "—")


def _fmt_floats(floats, mode_labels):
    parts = [
        f"{mode_labels.get(m, m)} {_fmt_num(v)}"
        for m, v in (floats or {}).items()
        if float(v or 0)
    ]
    return " · ".join(parts) or "—"


def _num(v):
    return float(v or 0)


def _section_heading(title, count, total, theme):
    label = _esc(title)
    if count is not None:
        label += f'  <font size="8" color="#94a3b8">· {count}</font>'
    right = _fmt_num(total) if total is not None else ""
    tbl = Table(
        [
            [
                "",
                Paragraph(
                    label,
                    ParagraphStyle(
                        "sec_title",
                        fontName="Helvetica-Bold",
                        fontSize=10.5,
                        textColor=theme.deep,
                        leading=13,
                    ),
                ),
                Paragraph(right, _SECTION_TOTAL),
            ]
        ],
        colWidths=[2.2 * mm, CONTENT_W * 0.7 - 2.2 * mm, CONTENT_W * 0.3],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, 0), theme.primary),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("LEFTPADDING", (1, 0), (1, 0), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LINEBELOW", (0, 0), (-1, -1), 0.5, theme.line),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        ),
    )
    tbl.keepWithNext = True
    return tbl


def _empty_note(title):
    return Paragraph(
        f"Nothing recorded under {_esc(title.lower())} this day.", FOOT
    )


def _payment_rows(items, mode_labels):
    rows = []
    for p in items:
        channel = mode_labels.get(p["mode"], p["mode"])
        if p.get("mpesa_code"):
            channel += f" · {p['mpesa_code']}"
        receipt = _esc(p["receipt_no"])
        if p.get("sale_cancelled"):
            receipt += ' <font color="#e11d48" size="6.5">· CANCELLED</font>'
        rows.append(
            [
                Paragraph(receipt, BODY),
                Paragraph(_esc(p.get("client_name") or "—"), BODY),
                Paragraph(_esc(channel), BODY),
                _fmt_dval(p.get("receipt_date")),
                _fmt_time(p.get("created_at")),
                _fmt_num(p.get("amount")),
            ]
        )
    return rows


_PAYMENT_TABLE = (
    ["RECEIPT", "CLIENT", "CHANNEL", "RECEIPT DATE", "PAID AT", "AMOUNT"],
    [0.13, 0.22, 0.25, 0.13, 0.09, 0.18],
    ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
)


def build_daily_report_pdf(report, branch_name=None):
    from branches.models import SalePayment

    theme = THEMES["daily"]
    modes = report["modes"]
    mode_labels = {m.value: m.label for m in SalePayment.Mode}
    rows = report["rows"]

    money_in = sum(
        _num(rows.get(k, {}).get(m))
        for k in ("sales", "credits", "prepayments")
        for m in modes
    )
    money_out = sum(
        _num(rows.get(k, {}).get(m))
        for k in ("returns", "expenses", "banking")
        for m in modes
    )

    story = [
        _meta_strip(
            [
                ("DATE", _fmt_d(report["date"])),
                ("BRANCH", branch_name or "All branches"),
                ("GENERATED", _fmt_dtm(timezone.localtime())),
                ("MONEY IN", _fmt_num(money_in)),
                ("MONEY OUT", _fmt_num(money_out)),
                (
                    "EXPECTED IN TILL",
                    _fmt_num(sum(_num(v) for v in rows["expected"].values())),
                ),
            ],
            theme,
        ),
        Spacer(1, 6 * mm),
    ]

    # ---- Money flow matrix (flows x payment channels) ----
    n = len(modes)
    flow_widths = [0.13] + [0.66 / n] * n + [0.12, 0.09]
    flow_headers = (
        ["FLOW"]
        + [mode_labels.get(m, m).upper() for m in modes]
        + ["PENDING RECEIPTS", "CREDITS"]
    )
    flow_rows = []
    for key, label, sign in _DAILY_FLOW_ROWS:
        row = [Paragraph(_esc(label), BODY)]
        for m in modes:
            v = _num(rows.get(key, {}).get(m))
            row.append(("−" if sign < 0 else "") + _fmt_num(v) if v else "—")
        row.append(
            _fmt_num(report["pending_receipts"]) if key == "sales" else "—"
        )
        row.append(
            _fmt_num(report["credit_balance"]) if key == "credits" else "—"
        )
        flow_rows.append(row)
    story.append(_section_heading("Money flow", None, None, theme))
    story.append(
        _report_table(
            flow_headers,
            flow_rows,
            flow_widths,
            ["LEFT"] + ["RIGHT"] * (n + 2),
            [
                (
                    ["EXPECTED IN TILL"]
                    + [_fmt_num(rows["expected"].get(m)) for m in modes]
                    + ["", ""],
                    0,
                )
            ],
            theme,
        )
    )
    story.append(Spacer(1, 5 * mm))

    def section(title, count, total, headers, data_rows, widths, aligns,
                footers=()):
        story.append(_section_heading(title, count, total, theme))
        if data_rows:
            story.append(
                _report_table(
                    headers, data_rows, widths, aligns, footers, theme
                )
            )
        else:
            story.append(_empty_note(title))
        story.append(Spacer(1, 5 * mm))

    # ---- Items sold ----
    items = report["items_sold"]
    items_total = sum(_num(i["amount"]) for i in items)
    section(
        "Items sold",
        len(items),
        items_total,
        ["ITEM", "UOM", "QTY SOLD", "AMOUNT"],
        [
            [
                Paragraph(_esc(i["item_name"]), BODY),
                i["unit_of_measure"],
                _fmt_num(i["sold_qty"]),
                _fmt_num(i["amount"]),
            ]
            for i in items
        ],
        [0.55, 0.12, 0.15, 0.18],
        ["LEFT", "CENTER", "RIGHT", "RIGHT"],
        [(["TOTAL", "", "", _fmt_num(items_total)], 2)],
    )

    # ---- Payments received (sales & credit collections) ----
    headers, widths, aligns = _PAYMENT_TABLE
    section(
        "Sales collected",
        len(report["sale_payments"]),
        sum(_num(rows["sales"].get(m)) for m in modes),
        headers,
        _payment_rows(report["sale_payments"], mode_labels),
        widths,
        aligns,
    )
    section(
        "Pending receipts",
        len(report["pending_sale_receipts"]),
        report["pending_receipts"],
        ["RECEIPT", "CLIENT", "SERVED BY", "TIME", "TOTAL", "PAID",
         "BALANCE"],
        [
            [
                Paragraph(_esc(s["receipt_no"]), BODY),
                Paragraph(_esc(s.get("client_name") or "—"), BODY),
                Paragraph(_esc(s.get("served_by_name") or "—"), BODY),
                _fmt_time(s.get("created_at")),
                _fmt_num(s.get("total")),
                _fmt_num(s.get("amount_paid")),
                _fmt_num(s.get("balance")),
            ]
            for s in report["pending_sale_receipts"]
        ],
        [0.15, 0.21, 0.18, 0.08, 0.13, 0.12, 0.13],
        ["LEFT", "LEFT", "LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT"],
    )
    section(
        "Credit payments collected",
        len(report["credit_payments"]),
        sum(_num(rows["credits"].get(m)) for m in modes),
        headers,
        _payment_rows(report["credit_payments"], mode_labels),
        widths,
        aligns,
    )

    status_labels = {
        "PENDING": ("Pending", AMBER),
        "PARTIAL": ("Partial", SKY),
        "CONFIRMED": ("Cleared", EMERALD),
    }

    def credit_status(value):
        lbl_color = status_labels.get(value)
        if not lbl_color:
            return "—"
        return Paragraph(
            f'<font color="{_h(lbl_color[1])}"><b>{lbl_color[0]}</b></font>',
            BODY,
        )

    section(
        "Credits issued this day",
        len(report["credit_receipts"]),
        report["credit_balance"],
        ["RECEIPT", "CLIENT", "STATUS", "TIME", "TOTAL", "COLLECTED",
         "BALANCE"],
        [
            [
                Paragraph(_esc(s["receipt_no"]), BODY),
                Paragraph(_esc(s.get("client_name") or "—"), BODY),
                credit_status(s.get("payment_status")),
                _fmt_time(s.get("created_at")),
                _fmt_num(s.get("total")),
                _fmt_num(s.get("amount_paid")),
                _fmt_num(s.get("balance")),
            ]
            for s in report["credit_receipts"]
        ],
        [0.15, 0.21, 0.11, 0.08, 0.15, 0.15, 0.15],
        ["LEFT", "LEFT", "LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT"],
    )

    section(
        "Returns paid (cancelled receipts)",
        len(report["returns"]),
        sum(_num(s["amount_paid"]) for s in report["returns"]),
        ["RECEIPT", "TYPE", "CLIENT", "CANCELLED BY", "AT", "RETURNED"],
        [
            [
                Paragraph(_esc(s["receipt_no"]), BODY),
                s.get("kind") or "—",
                Paragraph(_esc(s.get("client_name") or "—"), BODY),
                Paragraph(_esc(s.get("cancelled_by_name") or "—"), BODY),
                _fmt_time(s.get("cancelled_at")),
                _fmt_num(s.get("amount_paid")),
            ]
            for s in report["returns"]
        ],
        [0.15, 0.13, 0.24, 0.20, 0.10, 0.18],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
    )

    section(
        "Customer prepayments",
        len(report["prepayments"]),
        sum(_num(rows["prepayments"].get(m)) for m in modes),
        ["CLIENT", "PHONE", "BRANCH", "CHANNEL", "NOTE", "TIME", "AMOUNT"],
        [
            [
                Paragraph(_esc(p.get("client_name") or "—"), BODY),
                p.get("client_phone") or "—",
                p.get("branch_name") or "—",
                mode_labels.get(p["mode"], p["mode"]),
                Paragraph(_esc(p.get("note") or "—"), FOOT),
                _fmt_time(p.get("created_at")),
                _fmt_num(p.get("amount")),
            ]
            for p in report["prepayments"]
        ],
        [0.15, 0.11, 0.13, 0.13, 0.21, 0.08, 0.19],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
    )

    section(
        "Expenses paid",
        len(report["expenses"]),
        sum(_num(rows["expenses"].get(m)) for m in modes),
        ["SUPPLIER", "BRANCH", "DESCRIPTION", "CHANNEL", "BY", "TIME",
         "AMOUNT"],
        [
            [
                Paragraph(_esc(e.get("supplier_name") or "—"), BODY),
                e.get("branch_name") or "—",
                Paragraph(_esc(e.get("description") or "—"), FOOT),
                mode_labels.get(e["mode"], e["mode"]),
                e.get("created_by_name") or "—",
                _fmt_time(e.get("created_at")),
                _fmt_num(e.get("amount")),
            ]
            for e in report["expenses"]
        ],
        [0.16, 0.12, 0.22, 0.12, 0.13, 0.08, 0.17],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
    )

    section(
        "Banking & owner drawings",
        len(report["drawings"]),
        sum(_num(rows["banking"].get(m)) for m in modes),
        ["TYPE", "BRANCH", "CHANNEL", "NOTE", "TIME", "AMOUNT", "TXN COST",
         "TOTAL OUT"],
        [
            [
                "Owner drawing" if d.get("kind") == "OWNER_DRAWING"
                else "Banking",
                d.get("branch_name") or "—",
                " · ".join(
                    mode_labels.get(m, m)
                    for m in (d.get("splits") or {d["mode"]: None})
                ),
                Paragraph(_esc(d.get("note") or "—"), FOOT),
                _fmt_time(d.get("created_at")),
                _fmt_num(d.get("amount")),
                _fmt_num(d.get("transaction_cost"))
                if _num(d.get("transaction_cost"))
                else "—",
                _fmt_num(d.get("total_deducted")),
            ]
            for d in report["drawings"]
        ],
        [0.12, 0.12, 0.12, 0.20, 0.08, 0.12, 0.10, 0.14],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT"],
    )

    section(
        "Till sessions opened",
        len(report["till_sessions"]),
        None,
        ["BRANCH", "STATUS", "FLOAT CHANNELS", "OPENED BY", "OPENED AT",
         "FLOAT"],
        [
            [
                s.get("branch_name") or "GENERAL",
                Paragraph(
                    f'<font color="{_h(EMERALD if s.get("is_open") else SLATE_LIGHT)}">'
                    f'<b>{"OPEN" if s.get("is_open") else "CLOSED"}</b>'
                    "</font>",
                    BODY,
                ),
                Paragraph(
                    _esc(_fmt_floats(s.get("floats"), mode_labels)), FOOT
                ),
                s.get("opened_by_name") or "—",
                _fmt_time(s.get("opened_at")),
                _fmt_num(s.get("opening_float")),
            ]
            for s in report["till_sessions"]
        ],
        [0.16, 0.10, 0.32, 0.15, 0.10, 0.17],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
    )

    employees = report["employees"]
    emp_total = sum(_num(e["sales_total"]) for e in employees)
    section(
        "Employee sales performance",
        len(employees),
        emp_total,
        ["EMPLOYEE", "RECEIPTS", "ITEMS SOLD", "SALES VALUE"],
        [
            [
                Paragraph(_esc(e["name"]), BODY),
                str(e["receipts"]),
                _fmt_num(e["items_qty"]),
                _fmt_num(e["sales_total"]),
            ]
            for e in employees
        ],
        [0.46, 0.16, 0.18, 0.20],
        ["LEFT", "RIGHT", "RIGHT", "RIGHT"],
        [(["TOTAL", "", "", _fmt_num(emp_total)], 2)],
    )

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Daily Report {report['date']}",
        theme,
        "DAILY REPORT",
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# Item catalogue report (registered items, grouped by category)
# ---------------------------------------------------------------------------


def _item_cell(item):
    """Name in bold + description / combo recipe as small sub-lines."""
    label = f"<b>{_esc(item.name)}</b>"
    parts = []
    if item.description:
        parts.append(
            f'<font size="7" color="{_h(SLATE_LIGHT)}">'
            f"{_esc(item.description)}</font>"
        )
    comps = [
        f"{_fmt_num(c.portions)} x {c.item.name}"
        for c in item.components.all()
    ]
    if comps:
        parts.append(
            f'<font size="7" color="{_h(INDIGO)}">'
            + " + ".join(_esc(c) for c in comps)
            + "</font>"
        )
    if parts:
        label += "<br/>" + "<br/>".join(parts)
    return Paragraph(label, BODY)


def _tracking_para(item):
    label = "TRACKED" if item.track_stock else "TRACKING OFF"
    color = EMERALD if item.track_stock else SLATE_LIGHT
    extras = []
    if item.track_serials:
        extras.append("SERIAL NUMBERS")
    if item.low_stock_alert and item.low_stock_level is not None:
        low = item.track_stock and (item.stock_qty or 0) <= (
            item.low_stock_level
        )
        extras.append(
            f'<font color="{_h(AMBER if low else SLATE_LIGHT)}">'
            f'{"LOW — " if low else ""}ALERT AT {_fmt_num(item.low_stock_level)}'
            "</font>"
        )
    sub = (
        f'<br/><font size="6.5">' + " · ".join(extras) + "</font>"
        if extras
        else ""
    )
    return Paragraph(
        f'<font color="{_h(color)}"><b>{label}</b></font>{sub}', BODY
    )


def _item_status_para(item):
    if item.is_suspended:
        return Paragraph(
            f'<font color="{_h(ROSE)}"><b>SUSPENDED</b></font>', BODY
        )
    return Paragraph(
        f'<font color="{_h(EMERALD)}"><b>ACTIVE</b></font>', BODY
    )


def build_items_report_pdf(items, section=None, query=None):
    theme = THEMES["items"]
    active = sum(1 for i in items if not i.is_suspended)
    tracked = sum(1 for i in items if i.track_stock)

    meta = [
        ("GENERATED", _fmt_dtm(timezone.localtime())),
        ("SECTION", section.title() if section else "ALL"),
        ("ITEMS", str(len(items))),
        ("ACTIVE", str(active)),
        ("SUSPENDED", str(len(items) - active)),
        ("STOCK-TRACKED", str(tracked)),
    ]
    if query:
        meta.append(("FILTER", f'"{query}"'))
    story = [_meta_strip(meta, theme), Spacer(1, 6 * mm)]

    headers = ["ITEM", "UOM", "MIN PRICE", "STOCK", "TRACKING", "STATUS"]
    widths = [0.40, 0.09, 0.11, 0.10, 0.15, 0.15]
    aligns = ["LEFT", "CENTER", "RIGHT", "RIGHT", "CENTER", "CENTER"]

    # Group by category like the management page; when both sections are
    # included, keep same-named categories apart per section.
    groups = {}
    for item in sorted(
        items,
        key=lambda i: (
            (i.category.name if i.category else "UNCATEGORIZED").lower(),
            i.section,
            i.name.lower(),
        ),
    ):
        cat = item.category.name if item.category else "UNCATEGORIZED"
        key = cat if section else (cat, item.section)
        groups.setdefault(key, []).append(item)

    for key, group in groups.items():
        heading = key if section else f"{key[0]} · {key[1].title()}"
        story.append(
            _section_heading(
                heading,
                f"{len(group)} item{'s' if len(group) != 1 else ''}",
                None,
                theme,
            )
        )
        story.append(
            _report_table(
                headers,
                [
                    [
                        _item_cell(item),
                        item.unit_of_measure or "—",
                        _fmt_num(item.min_selling_price)
                        if item.for_sale
                        else "—",
                        _fmt_num(item.stock_qty),
                        _tracking_para(item),
                        _item_status_para(item),
                    ]
                    for item in group
                ],
                widths,
                aligns,
                [],
                theme,
            )
        )
        story.append(Spacer(1, 5 * mm))

    if not groups:
        story.append(_empty_note("registered items"))

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"{section.title() + ' ' if section else ''}Items Report",
        theme,
        f"{section} ITEMS REPORT" if section else "STORE ITEMS REPORT",
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf
