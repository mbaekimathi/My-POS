import datetime
import io
from decimal import Decimal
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
    CondPageBreak,
    Frame,
    HRFlowable,
    KeepTogether,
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
    "production": _mk_theme(
        "#ea580c", "#9a3412", "#fff7ed", "#fed7aa", "#fffaf3", "#fdba74",
        "Production · Requirements", "PR",
    ),
    "kra": _mk_theme(
        "#b91c1c", "#7f1d1d", "#fef2f2", "#fecaca", "#fffafa", "#fca5a5",
        "Tax · Books of Account", "KA",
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
C_MAST_H = 15 * mm  # compact header: plain letterhead band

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
    s = f"{float(v):,.6f}".rstrip("0")
    if s.endswith("."):
        return s[:-1]
    if len(s.rpartition(".")[2]) == 1:
        s += "0"
    return s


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


def _stock_cell(stock, qty):
    """IN STOCK column cell — plain count when the store can cover the line,
    a rose 'SHORT' flag when it can't."""
    if stock is None:
        return "—"
    stock = float(stock)
    if stock >= float(qty):
        return Paragraph(
            f"{_fmt_num(stock)}"
            f'<br/><font size="6" color="{_h(EMERALD)}">AVAILABLE</font>',
            ParagraphStyle("stock_ok", parent=BODY, alignment=2, leading=9),
        )
    return Paragraph(
        f'<font color="{_h(ROSE)}"><b>{_fmt_num(stock)}</b>'
        f'<br/><font size="6">SHORT {_fmt_num(float(qty) - stock)}</font></font>',
        ParagraphStyle("stock_short", parent=BODY, alignment=2, leading=9),
    )


def _story(req, show_money=None):
    story = []
    theme = THEMES["requisition"]
    # Production requisitions carry no money — item/qty columns only.
    if show_money is None:
        show_money = not getattr(req, "is_production", False)

    # ---- Stat cards ----
    meta = [
        ("DATE GENERATED", _fmt_dt(req.created_at)),
        ("DATE TO BE SUPPLIED", _fmt_d(req.supply_date)),
        ("DEPARTMENT", req.department or "—"),
        (
            "REQUESTED BY",
            req.requested_by.full_name if req.requested_by else "—",
        ),
    ]
    story.append(_meta_strip(meta, theme))
    story.append(Spacer(1, 4 * mm))

    # ---- Build line rows first — the heading needs the totals ----
    lines = list(req.lines.all())
    total = 0.0
    total_units = 0.0
    has_custom = False
    short_idx = set()
    short_lines = []
    qty_req = ParagraphStyle(
        "qty_req", parent=BODY, fontName="Helvetica-Bold",
        textColor=theme.deep, alignment=2,
    )
    amt_b = ParagraphStyle(
        "amt", parent=BODY, fontName="Helvetica-Bold",
        textColor=INK, alignment=2,
    )
    body = []
    for i, line in enumerate(lines, 1):
        custom = line.item_id is None
        has_custom = has_custom or custom
        name = line.custom_name if custom else line.item.name
        uom = line.unit_of_measure or (
            line.item.unit_of_measure if line.item else "—"
        )
        stock = line.item.stock_qty if line.item_id else None
        if stock is not None and float(stock) < float(line.qty):
            short_idx.add(i)
            short_lines.append((name, uom, float(line.qty), float(stock)))
        lt = (
            float(line.qty) * float(line.buying_price)
            if line.buying_price is not None
            else None
        )
        if lt is not None:
            total += lt
        total_units += float(line.qty or 0)
        label = (
            f'{_esc(name)}<font color="#d97706" size="7">  · CUSTOM</font>'
            if custom
            else _esc(name)
        )
        row = [
            str(i),
            Paragraph(label, BODY),
            uom,
            _stock_cell(stock, line.qty),
            Paragraph(_fmt_num(line.qty), qty_req),
        ]
        if show_money:
            row += [
                _fmt_num(line.buying_price),
                Paragraph(_fmt_num(lt), amt_b),
            ]
        body.append(row)

    # ---- Items table — in-table title row + grouped header ----
    group_lbl = ParagraphStyle(
        "grp", fontName="Helvetica-Bold", fontSize=6.4,
        textColor=colors.white, leading=8, alignment=1,
    )
    title_lbl = ParagraphStyle(
        "tbl_title", fontName="Helvetica-Bold", fontSize=10.5,
        textColor=theme.deep, leading=13,
    )
    n_cols = 7 if show_money else 5
    rows = [
        [
            Paragraph(
                f"Requested items"
                f'  <font size="8" color="#94a3b8">'
                f"· {len(lines)} lines</font>",
                title_lbl,
            ),
            *([""] * (n_cols - (2 if show_money else 1))),
            *(
                [Paragraph(_fmt_num(total), _SECTION_TOTAL)]
                if show_money
                else []
            ),
        ],
        [
            "",
            Paragraph("ITEM", group_lbl),
            "",
            Paragraph("STOCK POSITION", group_lbl),
            *(
                ["", Paragraph("COSTING", group_lbl), ""]
                if show_money
                else [""]
            ),
        ],
        [
            _head_para("#", "CENTER", theme.deep),
            _head_para("ITEM DESCRIPTION", "LEFT", theme.deep),
            _head_para("UOM", "CENTER", theme.deep),
            _head_para("CURRENT STOCK", "RIGHT", theme.deep),
            _head_para("REQUESTED", "RIGHT", theme.deep),
            *(
                [
                    _head_para("UNIT PRICE", "RIGHT", theme.deep),
                    _head_para("AMOUNT", "RIGHT", theme.deep),
                ]
                if show_money
                else []
            ),
        ],
        *body,
    ]
    tbl = Table(
        rows,
        colWidths=[
            CONTENT_W * w
            for w in (
                [0.05, 0.34, 0.07, 0.14, 0.13, 0.11, 0.16]
                if show_money
                else [0.05, 0.50, 0.10, 0.15, 0.20]
            )
        ],
        repeatRows=3,
    )
    style = [
        ("SPAN", (0, 0), (4, 0)),
        ("SPAN", (0, 1), (0, 2)),
        ("SPAN", (1, 1), (2, 1)),
        ("SPAN", (3, 1), (4, 1)),
        ("LINEBELOW", (0, 0), (-1, 0), 0.4, theme.line),
        ("BACKGROUND", (0, 1), (-1, 1), theme.deep),
        ("BACKGROUND", (0, 2), (-1, 2), theme.light),
        ("LINEBEFORE", (3, 1), (3, 1), 0.4, theme.on_band),
        ("LINEBELOW", (0, 2), (-1, 2), 1.1, theme.primary),
        ("FONTNAME", (0, 3), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 3), (-1, -1), 8.5),
        ("TEXTCOLOR", (0, 3), (-1, -1), SLATE),
        ("ALIGN", (2, 2), (2, -1), "CENTER"),
        ("ALIGN", (3, 2), (-1, -1), "RIGHT"),
        ("ALIGN", (0, 2), (0, -1), "CENTER"),
        ("LINEAFTER", (2, 2), (2, -1), 0.4, theme.line),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, 0), 2),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("TOPPADDING", (0, 1), (-1, 1), 4.5),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 2.5),
        ("TOPPADDING", (0, 2), (-1, 2), 3),
        ("BOTTOMPADDING", (0, 2), (-1, 2), 5),
        ("TOPPADDING", (0, 3), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 3), (-1, -1), 5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    if show_money:
        style += [
            ("SPAN", (5, 0), (6, 0)),
            ("SPAN", (5, 1), (6, 1)),
            ("LINEBEFORE", (5, 1), (5, 1), 0.4, theme.on_band),
            ("LINEAFTER", (4, 2), (4, -1), 0.4, theme.line),
        ]
    for r in range(3, len(rows)):
        i = r - 2  # 1-based line index
        if i in short_idx:
            style.append(
                (
                    "BACKGROUND",
                    (0, r),
                    (-1, r),
                    colors.HexColor("#fff1f2"),
                )
            )
            style.append(("LINEBEFORE", (0, r), (0, r), 2, ROSE))
        elif i % 2 == 0:
            style.append(("BACKGROUND", (0, r), (-1, r), theme.zebra))
        style.append(("LINEBELOW", (0, r), (-1, r), 0.4, theme.line))
    tbl.setStyle(TableStyle(style))
    story.append(tbl)

    notes = ["Stock on hand as at document generation."]
    if has_custom:
        notes.insert(
            0,
            "*  Item not registered in the store system (custom requisition "
            "line).",
        )
    story.append(Spacer(1, 1.5 * mm))
    story.append(Paragraph("  ·  ".join(notes), FOOT))
    story.append(Spacer(1, 4 * mm))

    # ---- Summary strip (full width) ----
    def _sum_cell(label, value, value_color=INK):
        return Paragraph(
            f'<font size="6.8" color="{_h(SLATE_LIGHT)}">{label}</font>'
            f'<br/><font size="11" color="{_h(value_color)}">'
            f"<b>{_esc(value)}</b></font>",
            ParagraphStyle("sum", parent=BODY, leading=13.5),
        )

    sum_cells = [
        _sum_cell("REQUESTED LINES", str(len(lines))),
        _sum_cell("TOTAL UNITS", _fmt_num(total_units)),
        _sum_cell(
            "LINES SHORT OF STOCK",
            str(len(short_lines)),
            ROSE if short_lines else SLATE_LIGHT,
        ),
    ]
    if show_money:
        sum_cells.append(
            _sum_cell(
                '<font color="#c7d2fe">ESTIMATED VALUE</font>',
                _fmt_num(total),
                colors.white,
            )
        )
    n_sum = len(sum_cells)
    story.append(
        Table(
            [sum_cells],
            colWidths=[CONTENT_W / n_sum] * n_sum,
            style=TableStyle(
                [
                    ("BOX", (0, 0), (-1, -1), 0.6, theme.line),
                    *(
                        [("BACKGROUND", (n_sum - 1, 0), (n_sum - 1, 0), theme.deep)]
                        if show_money
                        else []
                    ),
                    ("LINEAFTER", (0, 0), (n_sum - 2, 0), 0.4, theme.line),
                    ("LEFTPADDING", (0, 0), (-1, -1), 9),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                    ("TOPPADDING", (0, 0), (-1, -1), 5.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5.5),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ]
            ),
        )
    )
    story.append(Spacer(1, 4 * mm))

    # ---- Stock shortfall callout ----
    if short_lines:
        short_rows = [
            [Paragraph("STOCK SHORTFALL — CANNOT FULFIL IN FULL", LABEL)],
        ]
        for name, uom, qty, stock in short_lines:
            short_rows.append(
                [
                    Paragraph(
                        f"<b>{_esc(name)}</b> — requested {_fmt_num(qty)} "
                        f"{_esc(uom)}, in stock {_fmt_num(stock)} "
                        f"(short {_fmt_num(qty - stock)})",
                        BODY,
                    )
                ]
            )
        story.append(
            Table(
                short_rows,
                colWidths=[CONTENT_W],
                style=TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1),
                         colors.HexColor("#fff1f2")),
                        ("BOX", (0, 0), (-1, -1), 0.6,
                         colors.HexColor("#fecdd3")),
                        ("LINEBEFORE", (0, 0), (0, -1), 2.5, ROSE),
                        ("LEFTPADDING", (0, 0), (-1, -1), 9),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                        ("TOPPADDING", (0, 0), (-1, 0), 6),
                        ("TOPPADDING", (0, 1), (-1, -1), 2),
                        ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 1), (-1, -2), 2),
                        ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                    ]
                ),
            )
        )
        story.append(Spacer(1, 4 * mm))
    else:
        story.append(Spacer(1, 1 * mm))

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


def _draw_masthead(c, theme, heading, right=None, company=None,
                   company_top=False):
    """Full-bleed dark masthead: monogram tile, big title, tinted subtitle,
    accent strip along the base and a white tag/status pill on the right.
    A light company letterhead strip sits directly underneath.
    `company_top` instead prints the letterhead as the band's first row —
    company name left, contacts right — and keeps only the tagline/address
    in the pale strip."""
    company = company or {}
    band_y = PAGE_H - MAST_H
    mid = band_y + MAST_H / 2
    rx = PAGE_W - MARGIN
    c.saveState()
    c.setFillColor(INK)
    c.rect(0, band_y, PAGE_W, MAST_H, stroke=0, fill=1)
    c.setFillColor(theme.primary)
    c.rect(0, band_y - 1.6 * mm, PAGE_W, 1.6 * mm, stroke=0, fill=1)

    name = (company.get("name") or "").strip() or "MY-ACCOUNTANT"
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

    tmid = mid
    if company_top:
        # Letterhead row across the top of the dark band.
        top_y = band_y + MAST_H - 6.4 * mm
        c.setFillColor(colors.white)
        c.setFont("Helvetica-Bold", 9)
        c.drawString(MARGIN, top_y, name.upper())
        if bits:
            c.setFillColor(theme.on_band)
            c.setFont("Helvetica", 6.2)
            c.drawRightString(rx, top_y, " · ".join(bits))
        c.setStrokeColor(colors.white)
        c.setLineWidth(0.3)
        c.setStrokeAlpha(0.25)
        c.line(MARGIN, top_y - 2.6 * mm, rx, top_y - 2.6 * mm)
        c.setStrokeAlpha(1)
        tmid = mid - 3.6 * mm

    ts = 9.5 * mm if not company_top else 8.2 * mm
    tx, ty = MARGIN, tmid - ts / 2
    c.setFillColor(theme.primary)
    c.roundRect(tx, ty, ts, ts, 2 * mm, stroke=0, fill=1)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 9)
    c.drawCentredString(tx + ts / 2, ty + ts / 2 - 3.1, theme.mark)

    x = tx + ts + 4.5 * mm
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 16.5 if not company_top else 14.5)
    c.drawString(x, tmid + 0.8 * mm, heading)
    c.setFont("Helvetica", 7)
    c.setFillColor(theme.on_band)
    c.drawString(
        x,
        tmid - 3.4 * mm,
        theme.blurb if company_top else f"MY-ACCOUNTANT · {theme.blurb}",
    )

    if right and right.get("big"):
        c.setFillColor(colors.white)
        c.setFont("Helvetica-Bold", 14)
        c.drawRightString(rx, tmid + 2.4 * mm, right["big"])
        pill_y = tmid - 4.8 * mm
    else:
        pill_y = tmid - 3.4 * mm
    tag = (right or {}).get("pill") or (right or {}).get("tag") or "REPORT"
    tag_color = (right or {}).get("pill_color") or theme.deep
    pw, ph = 26 * mm, 6.8 * mm
    c.setFillColor(colors.white)
    c.roundRect(rx - pw, pill_y, pw, ph, 3 * mm, stroke=0, fill=1)
    c.setFillColor(tag_color)
    c.setFont("Helvetica-Bold", 8)
    c.drawCentredString(rx - pw / 2, pill_y + ph / 2 - 2.8, str(tag))

    # ---- Company letterhead strip ----
    strip_top = band_y - 1.6 * mm
    strip_bot = strip_top - STRIP_H
    c.setFillColor(theme.light)
    c.rect(0, strip_bot, PAGE_W, STRIP_H, stroke=0, fill=1)
    c.setStrokeColor(theme.line)
    c.setLineWidth(0.5)
    c.line(0, strip_bot, PAGE_W, strip_bot)

    sub = " · ".join(
        (company.get(k) or "").strip()
        for k in ("tagline", "address")
        if (company.get(k) or "").strip()
    )
    if company_top:
        # Identity + contacts moved into the band — the strip keeps just
        # the tagline/address, centred.
        if sub:
            c.setFillColor(SLATE)
            c.setFont("Helvetica", 6.4)
            c.drawCentredString(PAGE_W / 2, strip_bot + 2.6 * mm, sub)
    else:
        c.setFillColor(theme.deep)
        c.setFont("Helvetica-Bold", 8.5)
        c.drawString(MARGIN, strip_bot + 4.7 * mm, name.upper())
        if sub:
            c.setFillColor(SLATE)
            c.setFont("Helvetica", 6.3)
            c.drawString(MARGIN, strip_bot + 1.5 * mm, sub)
        if bits:
            c.setFillColor(SLATE)
            c.setFont("Helvetica", 6.3)
            half = (len(bits) + 1) // 2
            c.drawRightString(
                PAGE_W - MARGIN,
                strip_bot + 4.7 * mm,
                " · ".join(bits[:half]),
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


def _draw_masthead_compact(c, theme, heading, company=None):
    """Plain letterhead header: title + report family left, company
    letterhead right, one ink rule underneath. No bars, tiles or fills —
    minimal ink and minimal page space."""
    y0 = PAGE_H - C_MAST_H
    mid = y0 + C_MAST_H / 2
    c.saveState()

    x = MARGIN
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 13.5)
    c.drawString(x, mid + 0.6 * mm, heading)
    c.setFont("Helvetica", 6.6)
    c.setFillColor(SLATE_LIGHT)
    c.drawString(x, mid - 3.4 * mm, f"MY-ACCOUNTANT · {theme.blurb}")

    # Company letterhead, right-aligned — replaces the classic strip.
    company = company or {}
    rx = PAGE_W - MARGIN
    name = (company.get("name") or "").strip() or "MY-ACCOUNTANT"
    c.setFillColor(theme.deep)
    c.setFont("Helvetica-Bold", 8.5)
    c.drawRightString(rx, mid + 2.4 * mm, name.upper())
    c.setFillColor(SLATE)
    c.setFont("Helvetica", 6.2)
    addr = " · ".join(
        (company.get(k) or "").strip()
        for k in ("tagline", "address")
        if (company.get(k) or "").strip()
    )
    if addr:
        c.drawRightString(rx, mid - 0.6 * mm, addr)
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
        c.drawRightString(rx, mid - 3.8 * mm, " · ".join(bits))

    c.setStrokeColor(INK)
    c.setLineWidth(0.9)
    c.line(0, y0, PAGE_W, y0)
    c.restoreState()


def _frames_and_chrome(theme, heading, right=None, compact=False,
                       foot=None):
    """First-page frame clears the masthead + letterhead strip; later
    pages clear the slim running header. Page callbacks draw the chrome.
    `compact` swaps the dark masthead for the slim letterhead header;
    `foot` overrides the footer's left caption."""
    company = company_profile()
    company_name = (company.get("name") or "").strip().upper() or None
    foot_txt = foot or f"MY-ACCOUNTANT · {theme.blurb}"
    bottom = MARGIN + FOOTER_H
    f_first = Frame(
        MARGIN, bottom, CONTENT_W,
        PAGE_H
        - (
            (C_MAST_H + 4 * mm)
            if compact
            else (MAST_H + STRIP_H + 8 * mm)
        )
        - bottom,
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
    )
    f_later = Frame(
        MARGIN, bottom, CONTENT_W,
        PAGE_H - (RUN_H + 5 * mm) - bottom,
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
    )

    def on_first(c, _doc):
        if compact:
            _draw_masthead_compact(c, theme, heading, company)
        else:
            _draw_masthead(c, theme, heading, right, company)
            _draw_edge(c, theme)
        _draw_footer(
            c, theme, foot_txt,
            f"Page {c.getPageNumber()}", center=company_name,
        )

    def on_later(c, _doc):
        _draw_running_header(c, theme, heading)
        if not compact:
            _draw_edge(c, theme)
        _draw_footer(
            c, theme, foot_txt,
            f"Page {c.getPageNumber()}", center=company_name,
        )

    return f_first, f_later, on_first, on_later


def _themed_doc(buf, doc_title, theme, heading, right=None, chrome=True,
                compact=False, foot=None):
    f_first, f_later, on_first, on_later = _frames_and_chrome(
        theme, heading, right, compact, foot=foot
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
                    self, theme, "STORE REQUISITION", right, company,
                    company_top=True,
                )
            else:
                _draw_running_header(self, theme, "STORE REQUISITION")
            _draw_edge(self, theme)
            if page == 1:
                self._draw_status_stamp()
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

        def _draw_status_stamp(self):
            """Round 'wet ink' status seal — top-right of page 1,
            straddling the letterhead edge like a hand-applied stamp."""
            c = self
            req = self._req
            status = req.status
            if not status:
                return
            color = STATUS_COLORS.get(status, SLATE)
            r = 15 * mm
            cx = PAGE_W - MARGIN - r - 5 * mm
            cy = PAGE_H - MAST_H - STRIP_H - 4 * mm
            c.saveState()
            c.translate(cx, cy)
            c.rotate(-14)
            c.setStrokeColor(color)
            c.setLineWidth(1.6)
            c.circle(0, 0, r, stroke=1, fill=0)
            c.setFillColor(color)
            c.setFillAlpha(0.05)
            c.circle(0, 0, r - 2.4 * mm, stroke=0, fill=1)
            c.setFillAlpha(1)
            c.setLineWidth(0.5)
            c.circle(0, 0, r - 2.4 * mm, stroke=1, fill=0)
            c.setFillColor(color)
            fs = 11.0
            while (
                c.stringWidth(status, "Helvetica-Bold", fs)
                > 2 * r - 8 * mm
                and fs > 6
            ):
                fs -= 0.5
            c.setFont("Helvetica-Bold", 4.8)
            c.drawCentredString(0, 4.6 * mm, "MY-ACCOUNTANT")
            c.setFont("Helvetica-Bold", fs)
            c.drawCentredString(0, -1.4 * mm, status)
            when = {
                "APPROVED": req.approved_at,
                "REJECTED": req.approved_at,
            }.get(status) or req.created_at
            c.setFont("Helvetica", 4.8)
            c.drawCentredString(
                0, -5.8 * mm, f"\u2022 {_fmt_d(when).upper()} \u2022"
            )
            c.restoreState()

        def _draw_signatures(self):
            c = self
            req = self._req
            y0 = FOOTER_H + 8 * mm  # bottom of the signature area

            c.saveState()
            # Panel backdrop — a quiet tinted card so the sign-off area
            # reads as a distinct block at the foot of the document.
            c.setFillColor(theme.zebra)
            c.setStrokeColor(theme.line)
            c.setLineWidth(0.6)
            c.roundRect(
                MARGIN, y0, CONTENT_W, SIG_AREA_H, 2.5 * mm,
                stroke=1, fill=1,
            )
            c.setFillColor(theme.primary)
            c.rect(
                MARGIN + 4 * mm,
                y0 + SIG_AREA_H - 6.9 * mm,
                2.1 * mm,
                2.1 * mm,
                stroke=0,
                fill=1,
            )
            c.setFont("Helvetica-Bold", 7)
            c.setFillColor(theme.deep)
            c.drawString(
                MARGIN + 7.6 * mm,
                y0 + SIG_AREA_H - 6.2 * mm,
                "AUTHORISED SIGNATURES",
            )
            c.setStrokeColor(theme.line)
            c.setLineWidth(0.5)
            c.line(
                MARGIN + 46 * mm,
                y0 + SIG_AREA_H - 5.6 * mm,
                PAGE_W - MARGIN - 4 * mm,
                y0 + SIG_AREA_H - 5.6 * mm,
            )

            def stamp(cx, cy, w, h, color, label, name, sub, rot):
                """Rubber-stamp mark — double border, tinted ink, slight
                tilt for a hand-stamped feel."""
                c.saveState()
                c.translate(cx, cy)
                c.rotate(rot)
                c.setStrokeColor(color)
                c.setLineWidth(1.4)
                c.roundRect(
                    -w / 2, -h / 2, w, h, 1.6 * mm, stroke=1, fill=0
                )
                c.setLineWidth(0.45)
                c.roundRect(
                    -w / 2 + 1.4 * mm,
                    -h / 2 + 1.4 * mm,
                    w - 2.8 * mm,
                    h - 2.8 * mm,
                    1.1 * mm,
                    stroke=1,
                    fill=0,
                )
                c.setFillColor(color)
                c.setFont("Helvetica-Bold", 6.2)
                c.drawCentredString(0, h / 2 - 5.8 * mm, label)
                c.setLineWidth(0.5)
                c.line(
                    -w / 2 + 5 * mm,
                    h / 2 - 7.4 * mm,
                    w / 2 - 5 * mm,
                    h / 2 - 7.4 * mm,
                )
                text = (name or "—").upper()
                fs = 9.0
                while (
                    c.stringWidth(text, "Helvetica-Bold", fs) > w - 9 * mm
                    and fs > 5.5
                ):
                    fs -= 0.5
                c.setFont("Helvetica-Bold", fs)
                c.drawCentredString(0, -1.4 * mm, text)
                c.setFont("Helvetica", 5.8)
                c.drawCentredString(0, -5.6 * mm, sub)
                c.restoreState()

            def pending_stamp(cx, cy, w, h, label):
                c.saveState()
                c.translate(cx, cy)
                c.setStrokeColor(SLATE_LIGHT)
                c.setLineWidth(0.8)
                c.setDash(2.5, 2.5)
                c.roundRect(
                    -w / 2, -h / 2, w, h, 1.6 * mm, stroke=1, fill=0
                )
                c.setDash()
                c.setFillColor(SLATE_LIGHT)
                c.setFont("Helvetica-Bold", 6.2)
                c.drawCentredString(0, h / 2 - 5.8 * mm, label)
                c.setLineWidth(0.4)
                c.line(
                    -w / 2 + 5 * mm,
                    h / 2 - 7.4 * mm,
                    w / 2 - 5 * mm,
                    h / 2 - 7.4 * mm,
                )
                c.setFont("Helvetica", 6.5)
                c.drawCentredString(0, -1.6 * mm, "PENDING SIGNATURE")
                c.restoreState()

            cy = y0 + 13.4 * mm
            stamp_h = 20 * mm
            req_cx = MARGIN + 33 * mm
            if req.requested_by:
                stamp(
                    req_cx,
                    cy,
                    58 * mm,
                    stamp_h,
                    theme.primary,
                    "REQUESTED BY",
                    req.requested_by.full_name,
                    _fmt_dt(req.created_at),
                    -1.1,
                )
            else:
                pending_stamp(
                    req_cx, cy, 58 * mm, stamp_h, "REQUESTED BY"
                )
            app_cx = PAGE_W - MARGIN - 58 * mm / 2 - 3 * mm
            if req.approved_by:
                stamp(
                    app_cx,
                    cy,
                    58 * mm,
                    stamp_h,
                    EMERALD,
                    "APPROVED BY",
                    req.approved_by.full_name,
                    _fmt_dt(req.approved_at),
                    0.7,
                )
            else:
                pending_stamp(
                    app_cx, cy, 58 * mm, stamp_h, "APPROVED BY"
                )
            c.restoreState()

    return SignedCanvas


def _meta_strip(pairs, theme, compact=False):
    """Report header stats. Compact mode is a single dotted stat line —
    "LABEL value" pairs over one hairline; the default is one rounded
    stat card per pair."""
    if compact:
        sep = f'<font color="{_h(SLATE_LIGHT)}">  ·  </font>'
        return Table(
            [
                [
                    Paragraph(
                        sep.join(
                            f'<font size="6.4" color="{_h(SLATE_LIGHT)}">'
                            f"{_esc(k)}</font>&nbsp;<b>{_esc(v)}</b>"
                            for k, v in pairs
                        ),
                        BODY,
                    )
                ]
            ],
            colWidths=[CONTENT_W],
            style=TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 2.4),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.5, theme.line),
                ]
            ),
        )
    style = [
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, 0), 6),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 1),
        ("TOPPADDING", (0, 1), (-1, 1), 0.5),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
        ("BACKGROUND", (0, 0), (-1, -1), theme.light),
        ("ROUNDEDCORNERS", [4, 4, 4, 4]),
        ("LINEBEFORE", (0, 0), (0, -1), 2.4, theme.primary),
    ]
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
            style=TableStyle(style),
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


def _head_para(text, align, color=colors.white):
    return Paragraph(
        _esc(text),
        ParagraphStyle(
            "hcell",
            fontName="Helvetica-Bold",
            fontSize=7.5,
            textColor=color,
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
                     footers, theme, groups=None):
    story = [
        _meta_strip(meta, theme),
        Spacer(1, 6 * mm),
    ]
    if groups is not None:
        # Day-categorised layout — one heading + table per day instead of
        # a single flat table; `footers` still render at the very end as
        # the grand-total band under a repeated header row.
        for i, g in enumerate(groups):
            if i:
                story.append(Spacer(1, 5 * mm))
            story.append(
                _section_heading(
                    g["title"],
                    g.get("count"),
                    g.get("total"),
                    theme,
                    desc=g.get("desc"),
                )
            )
            story.append(Spacer(1, 1.5 * mm))
            story.append(
                _report_table(
                    headers, g["rows"], widths, aligns, [], theme
                )
            )
        if footers:
            story.append(Spacer(1, 5 * mm))
            story.append(
                _report_table(headers, [], widths, aligns, footers, theme)
            )
    else:
        story.append(
            _report_table(headers, rows, widths, aligns, footers, theme)
        )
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
    total = 0.0
    total_qty = 0.0
    unpaid_value = 0.0
    day_map = {}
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
        day = timezone.localtime(m.created_at).date()
        g = day_map.setdefault(day, {"rows": [], "total": 0.0})
        g["rows"].append(
            [
                timezone.localtime(m.created_at).strftime("%H:%M"),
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
        g["total"] += amount or 0.0
    groups = [
        {
            "title": day.strftime("%a, %d %b %Y"),
            "count": f"{len(g['rows'])} purchase"
            + ("s" if len(g["rows"]) != 1 else ""),
            "total": g["total"],
            "rows": g["rows"],
        }
        for day, g in day_map.items()
    ]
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
            "TIME",
            "ITEM",
            "UOM",
            "QTY",
            "UNIT PRICE",
            "AMOUNT",
            "SUPPLIER",
            "STATUS",
            "RECORDED BY",
        ],
        None,
        [0.09, 0.21, 0.07, 0.07, 0.09, 0.10, 0.14, 0.10, 0.13],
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
        groups=groups,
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
        "TRADE_IN": ("TRADE IN", EMERALD),
        "TRANSFER": ("TRANSFER", INDIGO),
        "PRODUCED": ("PRODUCED", INDIGO),
    }
    total_in = 0.0
    total_out = 0.0
    day_map = {}
    for m in movements:
        label, color = kind_meta.get(m.type, (m.type, SLATE))
        is_in = m.kind in ("STOCK_IN", "TRADE_IN")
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
        elif m.kind == "TRADE_IN":
            details = m.get_trade_reason_display() or "—"
            if m.reason:
                details += f" · {m.reason}"
        else:
            details = "—"
        day = timezone.localtime(m.created_at).date()
        g = day_map.setdefault(day, {"rows": [], "in": 0.0, "out": 0.0})
        g["in" if is_in else "out"] += float(m.qty)
        g["rows"].append(
            [
                timezone.localtime(m.created_at).strftime("%H:%M"),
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
    groups = [
        {
            "title": day.strftime("%a, %d %b %Y"),
            "count": f"{len(g['rows'])} entries",
            "desc": f"IN {_fmt_num(g['in'])} · OUT {_fmt_num(g['out'])}",
            "rows": g["rows"],
        }
        for day, g in day_map.items()
    ]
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
        ["TIME", "TYPE", "ITEM", "UOM", "IN", "OUT", "DETAILS", "BY"],
        None,
        [0.09, 0.13, 0.22, 0.08, 0.08, 0.08, 0.20, 0.12],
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
        groups=groups,
    )


def build_requisition_pdf(req, production=False):
    theme = THEMES["requisition"]
    # Flagged production requisitions never print money; a production-page
    # caller can also force the qty-only layout for older unflagged rows.
    is_prod = bool(getattr(req, "is_production", False) or production)
    show_money = not is_prod
    heading = "PRODUCTION REQUISITION" if is_prod else "STORE REQUISITION"
    doc_title = (
        f"{'Production' if is_prod else 'Store'} Requisition "
        f"REQ-{req.pk:04d}"
    )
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
        probe, "requisition", theme, heading, right,
        chrome=False,
    ).build(
        [NextPageTemplate("later"), *_story(req, show_money)],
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
        doc_title,
        theme,
        heading,
        right,
        chrome=False,
    )
    doc.build(
        [NextPageTemplate("later"), *_story(req, show_money)],
        canvasmaker=maker,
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
_SECTION_TOTAL_C = ParagraphStyle(
    "sec_total_c", fontName="Helvetica-Bold", fontSize=9.5,
    textColor=INK, leading=11.5, alignment=2,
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


_SEC_TITLE_C = ParagraphStyle(
    "sec_title_c", fontName="Helvetica-Bold", fontSize=8.8,
    textColor=INK, leading=10.6,
)


def _section_heading(title, count, total, theme, compact=False,
                     desc=None):
    if compact:
        # One line — bold title, grey "count · desc" tail, total right,
        # a hairline under the lot. No accent bar, no second caption row.
        label = f"<b>{_esc(title)}</b>"
        tail = " · ".join(
            t
            for t in (None if count is None else str(count), desc)
            if t
        )
        if tail:
            label += (
                f'  <font size="6.6" color="{_h(SLATE_LIGHT)}">'
                f"{_esc(tail)}</font>"
            )
        tbl = Table(
            [
                [
                    Paragraph(label, _SEC_TITLE_C),
                    Paragraph(
                        _fmt_num(total) if total is not None else "",
                        _SECTION_TOTAL_C,
                    ),
                ]
            ],
            colWidths=[CONTENT_W * 0.74, CONTENT_W * 0.26],
            style=TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 1.6),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.7, theme.line),
                    ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                ]
            ),
        )
        tbl.keepWithNext = True
        return tbl
    label = _esc(title)
    if count is not None:
        label += (
            f'  <font size="8" color="#94a3b8">· {count}</font>'
        )
    right = _fmt_num(total) if total is not None else ""
    rows = [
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
    ]
    if desc:
        # "What is this section" caption under the title — the reader
        # knows what they're looking at before scanning the rows.
        rows.append(
            [
                "",
                Paragraph(
                    f'<font size="6.6" color="{_h(SLATE_LIGHT)}">'
                    f"{_esc(desc)}</font>",
                    BODY,
                ),
                "",
            ]
        )
    tbl = Table(
        rows,
        colWidths=[2.2 * mm, CONTENT_W * 0.7 - 2.2 * mm, CONTENT_W * 0.3],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, 0), theme.primary),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("LEFTPADDING", (1, 0), (1, 0), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 4),
                ("LINEBELOW", (0, -1), (-1, -1), 0.5, theme.line),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        ),
    )
    tbl.keepWithNext = True
    return tbl


def _part_label(text, theme):
    """Part divider — a small caps label over a single rule, naming the
    group of sections that follows."""
    tbl = Table(
        [
            [
                Paragraph(
                    _esc(text.upper()),
                    ParagraphStyle(
                        "part",
                        fontName="Helvetica-Bold",
                        fontSize=7.2,
                        textColor=theme.primary,
                        leading=9,
                    ),
                )
            ]
        ],
        colWidths=[CONTENT_W],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 1.4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1.2),
                ("LINEABOVE", (0, 0), (-1, 0), 0.8, theme.primary),
            ]
        ),
    )
    tbl.keepWithNext = True
    return tbl


def _empty_note(title):
    return Paragraph(
        f"Nothing recorded under {_esc(title.lower())} this day.", FOOT
    )


_LI_BODY = ParagraphStyle(
    "li_body", fontName="Helvetica", fontSize=8.3, textColor=SLATE,
    leading=10.6,
)
_LI_AMOUNT = ParagraphStyle(
    "li_amt", fontName="Helvetica-Bold", fontSize=9, textColor=INK,
    leading=10.6, alignment=2,
)


def _li_para(title_html, meta_html=None):
    """One list entry's left cell — bold title with the small grey meta
    tail on the SAME line, so most rows take a single line. A row only
    grows taller when the tail wraps (or carries its own <br/> for
    genuinely multi-line rows)."""
    html = f"<b>{title_html}</b>"
    if meta_html:
        html += (
            f'  <font size="6.6" color="{_h(SLATE_LIGHT)}">'
            f"{meta_html}</font>"
        )
    return Paragraph(html, _LI_BODY)


def _amt_para(text, color=None):
    if color:
        return Paragraph(
            f'<font color="{_h(color)}">{_esc(text)}</font>', _LI_AMOUNT
        )
    return Paragraph(_esc(text), _LI_AMOUNT)


def _list_table(items, theme, footer=None, compact=False):
    """Compact list-format table: title/meta on the left, amount on the
    right, hairline separators — no header band, no zebra. `footer` is
    an optional (left, right) highlighted total row."""
    row_pad = 1.3 if compact else 2.6
    data = [list(pair) for pair in items]
    if footer:
        left, right = footer
        if isinstance(left, str):
            left = Paragraph(f"<b>{_esc(left)}</b>", _LI_BODY)
        data.append([left, right])
    tbl = Table(data, colWidths=[CONTENT_W * 0.78, CONTENT_W * 0.22])
    style = [
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (1, 0), (1, -1), 2),
        ("TOPPADDING", (0, 0), (-1, -1), row_pad),
        ("BOTTOMPADDING", (0, 0), (-1, -1), row_pad),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    for r in range(len(items)):
        style.append(
            ("LINEBELOW", (0, r), (-1, r), 0.35, theme.line)
        )
    if footer:
        r = len(items)
        style += [
            ("BACKGROUND", (0, r), (-1, r), theme.light),
            ("LINEABOVE", (0, r), (-1, r), 0.9, theme.primary),
            ("TOPPADDING", (0, r), (-1, r), 2.2 if compact else 3.4),
            ("BOTTOMPADDING", (0, r), (-1, r), 2.2 if compact else 3.4),
        ]
    tbl.setStyle(TableStyle(style))
    return tbl


def _signoff_row():
    """PREPARED BY / VERIFIED BY / DATE signature strip — the finance
    reports share the one compact sign-off row."""
    cap = ParagraphStyle(
        "sig_cap", fontName="Helvetica-Bold", fontSize=6.5,
        textColor=INK, leading=9,
    )
    return KeepTogether(
        Table(
            [
                [
                    Paragraph("PREPARED BY", cap),
                    "",
                    Paragraph("VERIFIED BY", cap),
                    "",
                    Paragraph("DATE", cap),
                ],
                ["", "", "", "", ""],
            ],
            colWidths=[
                CONTENT_W * 0.36, CONTENT_W * 0.06,
                CONTENT_W * 0.36, CONTENT_W * 0.06,
                CONTENT_W * 0.16,
            ],
            rowHeights=[None, 5 * mm],
            style=TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                    ("LINEBELOW", (0, 1), (0, 1), 0.6, INK),
                    ("LINEBELOW", (2, 1), (2, 1), 0.6, INK),
                    ("LINEBELOW", (4, 1), (4, 1), 0.6, INK),
                    ("VALIGN", (0, 1), (-1, 1), "BOTTOM"),
                ]
            ),
        )
    )


# Monochrome palette for the daily report — plain ink on paper: black
# text, grey meta lines, hairline rules, no coloured fills or accents.
PLAIN_THEME = SimpleNamespace(
    primary=INK,
    deep=INK,
    light=colors.white,
    line=colors.HexColor("#dfe5ec"),
    zebra=colors.white,
    on_band=SLATE_LIGHT,
    blurb=THEMES["daily"].blurb,
    mark=THEMES["daily"].mark,
)


def build_daily_report_pdf(report, branch_name=None):
    """Plain list-format daily report: every section is a heading plus
    one-line entries (bold title, grey meta sub-line, right-aligned
    amount) separated by hairlines — no boxed tables, no colour."""
    from branches.models import SalePayment

    theme = PLAIN_THEME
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
    expected_total = sum(_num(v) for v in rows["expected"].values())

    story = [
        _meta_strip(
            [
                ("DATE", _fmt_d(report["date"])),
                ("BRANCH", branch_name or "All branches"),
                ("GENERATED", _fmt_dtm(timezone.localtime())),
                ("MONEY IN", _fmt_num(money_in)),
                ("MONEY OUT", _fmt_num(money_out)),
                ("EXPECTED IN TILL", _fmt_num(expected_total)),
            ],
            theme,
            compact=True,
        ),
        Spacer(1, 1.6 * mm),
    ]
    skipped = []  # section titles with no rows — summarised at the end

    def meta(*parts):
        return " · ".join(_esc(p) for p in parts if p)

    def li(title, sub, amount, color=None):
        return (_li_para(title, sub), _amt_para(amount, color))

    # ---- Money flow (one row per flow, channel split as the sub-line) ----
    flow_items = []
    for key, label, sign in _DAILY_FLOW_ROWS:
        total = sum(_num(rows.get(key, {}).get(m)) for m in modes)
        if not total:
            continue
        chans = " · ".join(
            f"{mode_labels.get(m, m)} {_fmt_num(rows[key].get(m))}"
            for m in modes
            if _num(rows[key].get(m))
        )
        flow_items.append(
            li(
                _esc(label),
                _esc(chans),
                ("−" if sign < 0 else "") + _fmt_num(total),
            )
        )
    if _num(report["pending_receipts"]):
        flow_items.append(
            li(
                "Pending receipts",
                "issued this day, not yet collected",
                _fmt_num(report["pending_receipts"]),
                SLATE,
            )
        )
    if _num(report["credit_balance"]):
        flow_items.append(
            li(
                "Credits outstanding",
                "balance still owed on credit receipts",
                _fmt_num(report["credit_balance"]),
                SLATE,
            )
        )
    # Daily target — the day's till targets, and how far the sales
    # issued under targeted tills got toward them.
    if _num(report.get("target")):
        shared_sales = sum(
            _num(e["sales_total"])
            for e in report["employees"]
            if e.get("target_share") is not None
        )
        pct = shared_sales / _num(report["target"]) * 100
        flow_items.append(
            li(
                "Daily target",
                "set on the day's till sessions",
                _fmt_num(report["target"]),
            )
        )
        flow_items.append(
            li(
                "Target attained",
                "issued sales vs the day's target",
                f"{pct:.1f}%",
                INK if pct >= 100 else SLATE,
            )
        )
    story.append(_part_label("Day at a glance", theme))
    story.append(
        _section_heading(
            "Money flow",
            None,
            None,
            theme,
            compact=True,
            desc="cash in, cash out & what's left in the till",
        )
    )
    story.append(
        _list_table(
            flow_items,
            theme,
            compact=True,
            footer=(
                _li_para(
                    "EXPECTED IN TILL",
                    _esc(
                        " · ".join(
                            f"{mode_labels.get(m, m)} "
                            f"{_fmt_num(rows['expected'].get(m))}"
                            for m in modes
                            if _num(rows["expected"].get(m))
                        )
                        or "—"
                    ),
                ),
                _amt_para(_fmt_num(expected_total), theme.deep),
            ),
        )
    )
    story.append(Spacer(1, 1.8 * mm))

    def part(text, *lists):
        # A group label only earns its place when at least one section
        # under it has rows to show.
        if not any(lists):
            return
        story.append(_part_label(text, theme))
        story.append(Spacer(1, 1 * mm))

    sec_no = [0]

    def section(title, count, total, items, footer=None, desc=None):
        # Empty sections don't earn their own heading — they fold into a
        # single "no activity" line at the end of the report.
        if not items:
            skipped.append(title.lower())
            return
        # Numbered sections — the reader can reference "section 3"
        # instead of hunting for a title.
        sec_no[0] += 1
        heading = _section_heading(
            f"{sec_no[0]}. {title}", count, total, theme,
            compact=True, desc=desc,
        )
        # Long lists split across pages anyway — let them start filling
        # the current page instead of being pushed whole to the next one.
        if len(items) > 12:
            heading.keepWithNext = False
        story.append(heading)
        story.append(
            _list_table(items, theme, compact=True, footer=footer)
        )
        story.append(Spacer(1, 1.6 * mm))

    part(
        "Till & sales",
        report["till_sessions"],
        report["items_sold"],
        report.get("combos"),
        report["employees"],
    )

    # ---- Till sessions opened (top, matching the web report) ----
    def sess_item(s):
        title = _esc(s.get("branch_name") or "GENERAL") + (
            f'  <font size="6.8" color='
            f'"{_h(INK if s.get("is_open") else SLATE_LIGHT)}">'
            f'<b>{"OPEN" if s.get("is_open") else "CLOSED"}</b></font>'
        )
        lines = [
            meta(
                f"float {_fmt_floats(s.get('floats'), mode_labels)}",
                f"by {s.get('opened_by_name') or '—'}",
                _fmt_time(s.get("opened_at"))
                + (
                    f" → {_fmt_time(s.get('closed_at'))}"
                    if s.get("closed_at")
                    else ""
                ),
                (
                    f"target {_fmt_num(s.get('target'))}"
                    if _num(s.get("target"))
                    else None
                ),
            )
        ]
        det = []
        if s.get("collected"):
            det.append(
                f"collected "
                f"{_fmt_floats(s['collected'], mode_labels)}"
            )
        expected = s.get("expected_amounts") or s.get("live_expected")
        if expected:
            det.append(
                f"expected {_fmt_floats(expected, mode_labels)}"
            )
        if det:
            lines.append(meta(*det))
        if not s.get("is_open"):
            close_parts = []
            if s.get("closing_counts"):
                close_parts.append(
                    _esc(
                        "counted "
                        + _fmt_floats(s["closing_counts"], mode_labels)
                    )
                )
            if s.get("variance") is not None:
                vv = _num(s["variance"])
                if vv:
                    close_parts.append(
                        f'<font color="{_h(INK)}"><b>variance '
                        f'{"+" if vv > 0 else "−"}'
                        f"{_fmt_num(abs(vv))}</b></font>"
                    )
                else:
                    close_parts.append("variance 0 · balanced")
            if s.get("variance_reason"):
                close_parts.append(_esc(s["variance_reason"]))
            if close_parts:
                lines.append(" · ".join(close_parts))
        return li(title, "<br/>".join(lines), _fmt_num(s.get("opening_float")))

    section(
        "Till sessions opened",
        len(report["till_sessions"]),
        None,
        [sess_item(s) for s in report["till_sessions"]],
        desc="float, collected, expected & counted per till",
    )

    # ---- Items sold ----
    items = report["items_sold"]
    combos = report.get("combos", [])
    items_total = sum(_num(i["amount"]) for i in items) + sum(
        _num(c["amount"]) for c in combos
    )
    item_list = [
        li(
            _esc(i["item_name"]),
            _esc(f"{_fmt_num(i['sold_qty'])} {i['unit_of_measure']}"),
            _fmt_num(i["amount"]),
        )
        for i in items
    ]
    # Combinations sell through their component items above — list the
    # combos themselves at the bottom, value only (no qty).
    item_list += [
        li(_esc(c["item_name"]), "combination", _fmt_num(c["amount"]))
        for c in combos
    ]
    section(
        "Items sold",
        len(items),
        items_total,
        item_list,
        footer=("TOTAL", _amt_para(_fmt_num(items_total), theme.deep)),
        desc="everything sold today, by value",
    )

    # ---- Employee sales performance ----
    employees = report["employees"]
    emp_total = sum(_num(e["sales_total"]) for e in employees)
    section(
        "Employee sales performance",
        len(employees),
        emp_total,
        [
            li(
                _esc(e["name"]),
                _esc(
                    f"{e['receipts']} receipts · "
                    f"{_fmt_num(e['items_qty'])} items"
                    + (
                        f" · share {_fmt_num(e['target_share'])} · "
                        f"{e['target_pct']}% of target"
                        if e.get("target_share") is not None
                        else ""
                    )
                ),
                _fmt_num(e["sales_total"]),
            )
            for e in employees
        ],
        footer=("TOTAL", _amt_para(_fmt_num(emp_total), theme.deep)),
        desc="what each seller issued today",
    )

    part(
        "Credits & collections",
        report["pending_sale_receipts"],
        report["credit_receipts"],
        report["credit_payments"],
        report["prepayments"],
    )

    # ---- Pending receipts ----
    section(
        "Pending receipts",
        len(report["pending_sale_receipts"]),
        report["pending_receipts"],
        [
            li(
                _esc(s["receipt_no"]),
                meta(
                    s.get("client_name"),
                    f"served by {s.get('served_by_name') or '—'}",
                    _fmt_time(s.get("created_at")),
                    f"total {_fmt_num(s.get('total'))}",
                    f"paid {_fmt_num(s.get('amount_paid'))}",
                ),
                _fmt_num(s.get("balance")),
                SLATE,
            )
            for s in report["pending_sale_receipts"]
        ],
        desc="issued today, payment still due",
    )

    # ---- Credits issued this day ----
    status_labels = {
        "PENDING": ("PENDING", SLATE),
        "PARTIAL": ("PARTIAL", SLATE),
        "CONFIRMED": ("CLEARED", SLATE),
    }
    credit_items = []
    for s in report["credit_receipts"]:
        title = _esc(s["receipt_no"])
        lbl = status_labels.get(s.get("payment_status"))
        if lbl:
            title += (
                f'  <font size="6.8" color="{_h(lbl[1])}">'
                f"<b>{lbl[0]}</b></font>"
            )
        credit_items.append(
            li(
                title,
                meta(
                    s.get("client_name"),
                    _fmt_time(s.get("created_at")),
                    f"total {_fmt_num(s.get('total'))}",
                    f"collected {_fmt_num(s.get('amount_paid'))}",
                ),
                _fmt_num(s.get("balance")),
                SLATE,
            )
        )
    section(
        "Credits issued this day",
        len(report["credit_receipts"]),
        report["credit_balance"],
        credit_items,
        desc="sold on credit, balance still outstanding",
    )

    # ---- Credit payments collected ----
    credit_pay_items = []
    for p in report["credit_payments"]:
        channel = mode_labels.get(p["mode"], p["mode"])
        if p.get("mpesa_code"):
            channel += f" · {p['mpesa_code']}"
        title = _esc(p["receipt_no"])
        if p.get("sale_cancelled"):
            title += (
                f' <font color="{_h(SLATE_LIGHT)}" size="6.5">'
                "· CANCELLED</font>"
            )
        credit_pay_items.append(
            li(
                title,
                meta(
                    p.get("client_name"),
                    channel,
                    f"receipt {_fmt_dval(p.get('receipt_date'))}",
                    f"paid {_fmt_time(p.get('created_at'))}",
                ),
                _fmt_num(p.get("amount")),
            )
        )
    section(
        "Credit payments collected",
        len(report["credit_payments"]),
        sum(_num(rows["credits"].get(m)) for m in modes),
        credit_pay_items,
        desc="payments received on credit receipts",
    )

    # ---- Customer prepayments ----
    section(
        "Customer prepayments",
        len(report["prepayments"]),
        sum(_num(rows["prepayments"].get(m)) for m in modes),
        [
            li(
                _esc(p.get("client_name") or "—"),
                meta(
                    p.get("client_phone"),
                    p.get("branch_name"),
                    mode_labels.get(p["mode"], p["mode"]),
                    p.get("note"),
                    _fmt_time(p.get("created_at")),
                ),
                _fmt_num(p.get("amount")),
            )
            for p in report["prepayments"]
        ],
        desc="advance payments for future orders",
    )

    part(
        "Paid out",
        report["returns"],
        report["expenses"],
        report["drawings"],
    )

    # ---- Returns paid ----
    section(
        "Returns paid (cancelled receipts)",
        len(report["returns"]),
        sum(_num(s["amount_paid"]) for s in report["returns"]),
        [
            li(
                _esc(s["receipt_no"])
                + f'  <font size="6.8" color="{_h(SLATE_LIGHT)}">'
                f"{_esc(s.get('kind') or '—')}</font>",
                meta(
                    s.get("client_name"),
                    f"cancelled by {s.get('cancelled_by_name') or '—'}",
                    _fmt_time(s.get("cancelled_at")),
                ),
                _fmt_num(s.get("amount_paid")),
            )
            for s in report["returns"]
        ],
        desc="refunds on cancelled receipts",
    )

    # ---- Expenses paid ----
    section(
        "Expenses paid",
        len(report["expenses"]),
        sum(_num(rows["expenses"].get(m)) for m in modes),
        [
            li(
                _esc(e.get("supplier_name") or "—"),
                meta(
                    e.get("description"),
                    e.get("branch_name"),
                    mode_labels.get(e["mode"], e["mode"]),
                    f"by {e.get('created_by_name') or '—'}",
                    _fmt_time(e.get("created_at")),
                ),
                _fmt_num(e.get("amount")),
            )
            for e in report["expenses"]
        ],
        desc="supplier & running costs from the till",
    )

    # ---- Banking & owner drawings ----
    section(
        "Banking & owner drawings",
        len(report["drawings"]),
        sum(_num(rows["banking"].get(m)) for m in modes),
        [
            li(
                "Owner drawing"
                if d.get("kind") == "OWNER_DRAWING"
                else "Banking",
                meta(
                    d.get("branch_name"),
                    " · ".join(
                        mode_labels.get(m, m)
                        for m in (d.get("splits") or {d["mode"]: None})
                    ),
                    f"to {d['received_by']}"
                    if d.get("received_by")
                    else None,
                    d.get("note"),
                    _fmt_time(d.get("created_at")),
                    f"txn cost {_fmt_num(d.get('transaction_cost'))}"
                    if _num(d.get("transaction_cost"))
                    else None,
                ),
                _fmt_num(d.get("total_deducted")),
            )
            for d in report["drawings"]
        ],
        desc="cash banked or drawn by the owner",
    )

    if skipped:
        story.append(
            Paragraph(
                f'<i><font color="{_h(SLATE_LIGHT)}">'
                "No activity recorded this day: "
                f"{_esc(' · '.join(skipped))}.</font></i>",
                FOOT,
            )
        )

    # Sign-off — a day sheet that gets printed should carry the
    # preparation/verification trail, in a single compact row.
    story.append(Spacer(1, 2 * mm))
    story.append(_signoff_row())

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Daily Report {report['date']}",
        theme,
        "DAILY REPORT",
        compact=True,
        foot=(
            f"Daily report · {_fmt_d(report['date'])} · "
            f"{branch_name or 'All branches'}"
        ),
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# Till-session report (one till's money flow + itemized activity)
# ---------------------------------------------------------------------------

# The report mirrors the printable till-session page — the same sections
# in the same order with the same table columns, so Download/Share produce
# what Print produces. Money flow renders as the page's matrix (one column
# per payment channel + still-to-collect/gifts/total) rather than the
# compact list format the daily report uses.
# [flow key, label, transaction kind] — a row bound to a kind the
# branch switched off (`cart.kinds` POS setting) drops out of the
# matrix entirely, same as the page.
_TILL_MONEY_IN = [
    ("sales", "This till's receipts", "SALE"),
    ("pending_collected", "Pending receipts paid", "SALE"),
    ("credits_collected", "Credit receipts paid", "CREDIT"),
    ("credits", "Credit payments", "CREDIT"),
    ("prepayments", "Prepayments", None),
]
# Revenue costs only — banking is a cash transfer out of the drawer
# (still company money), so it renders between Revenue and Expected.
_TILL_MONEY_OUT = [
    ("returns", "Returns paid"),
    ("expenses", "Expenses paid"),
    ("stock_purchases", "Stock purchases"),
]
# Paper side — this window's issued receipts split by status:
# Confirmed + Pending + Credits + Gifts = Total sold.
# [info key, label, paid_by_mode key, strong] — the paid part of each
# receipt set piles into its channel column; the total stays on the
# metric.
_TILL_INFO_ROWS = [
    ("confirmed_win", "Confirmed receipts", "confirmed_win", False, "SALE"),
    (
        "pending_win_total",
        "Pending receipts",
        "pending_win_paid",
        False,
        "SALE",
    ),
    ("credits_sold", "Credit receipts", "credits_win", False, "CREDIT"),
    ("gifts", "Gifts", None, False, "GIFT"),
    ("sales_all", "Total sold", "sold_win", True, None),
]
# info key -> (unpaid-sales info key, on-credit info key, show gifts) —
# the still-owed and gift slices of each paper row fill the amber/violet
# columns so every row adds up to its total.
_TILL_INFO_OWED = {
    "confirmed_win": (None, None, False),
    "pending_win_total": ("pending_win", None, False),
    "credits_sold": (None, "credits_owed_win", False),
    "gifts": (None, None, True),
    "sales_all": ("pending_win", "credits_owed_win", True),
}

VIOLET = colors.HexColor("#7c3aed")

# Print-faithful tints — the page's emerald/rose/slate/sky/amber row
# washes translated to flat paper colours.
_TILL_HEAD_BG = colors.HexColor("#f8fafc")
_TILL_HEAD_LINE = colors.HexColor("#e2e8f0")
_TILL_ROW_LINE = colors.HexColor("#f1f5f9")
_TILL_IN_BG = colors.HexColor("#f5fdf8")
_TILL_OUT_BG = colors.HexColor("#fff8f8")
_TILL_INFO_BG = colors.HexColor("#f9fafc")
_TILL_COUNT_BG = colors.HexColor("#f4fafd")
_TILL_DUE_BG = colors.HexColor("#fffdf4")
_TILL_REV_BG = colors.HexColor("#effdf4")
_BADGE_SLATE_BG = colors.HexColor("#e2e8f0")
_BADGE_SLATE_FG = colors.HexColor("#475569")
_BADGE_EMERALD_BG = colors.HexColor("#d1fae5")
_BADGE_EMERALD_FG = colors.HexColor("#047857")
_BADGE_AMBER_BG = colors.HexColor("#fef3c7")
_BADGE_AMBER_FG = colors.HexColor("#b45309")
_BADGE_ROSE_BG = colors.HexColor("#ffe4e6")
_BADGE_ROSE_FG = colors.HexColor("#be123c")
_SKY_DEEP = colors.HexColor("#075985")
_DASH_GREY = colors.HexColor("#cbd5e1")

_TT_TITLE = ParagraphStyle(
    "tt_title", fontName="Helvetica-Bold", fontSize=14,
    textColor=INK, leading=17,
)
_TT_META = ParagraphStyle(
    "tt_meta", fontName="Helvetica", fontSize=7.6,
    textColor=SLATE, leading=10.4,
)
_TT_HEAD = ParagraphStyle(
    "tt_head", fontName="Helvetica-Bold", fontSize=6.2,
    textColor=SLATE_LIGHT, leading=7.8,
)
_TT_HEAD_R = ParagraphStyle(
    "tt_head_r", parent=_TT_HEAD, alignment=2,
)
_TT_CELL = ParagraphStyle(
    "tt_cell", fontName="Helvetica", fontSize=7.2,
    textColor=SLATE, leading=9.2,
)
_TT_CELL_R = ParagraphStyle(
    "tt_cell_r", parent=_TT_CELL, alignment=2, splitLongWords=0,
)
# Matrix numbers — a touch smaller than table cells so 7-channel
# matrices still fit portrait A4.
_TT_NUM = ParagraphStyle(
    "tt_num", parent=_TT_CELL_R, fontSize=6.7, leading=8.6,
    splitLongWords=0,
)
_TT_EMPTY = ParagraphStyle(
    "tt_empty", parent=FOOT, alignment=1,
)
_TT_BAR = ParagraphStyle(
    "tt_bar", fontName="Helvetica-Bold", fontSize=13,
    textColor=INDIGO, leading=15, alignment=2,
)


def _badge(text, fg, bg):
    """Inline rounded-pill badge — the print's OPEN/CLOSED/EDITED chips."""
    return (
        f'<font size="6.4" backColor="{_h(bg)}" color="{_h(fg)}">'
        f"<b>&nbsp;&nbsp;{_esc(text)}&nbsp;&nbsp;</b></font>"
    )


def _thead(text, align):
    return Paragraph(
        _esc(text.upper()),
        _TT_HEAD_R if align == "RIGHT" else _TT_HEAD,
    )


def _dash(style=_TT_CELL_R):
    return Paragraph(
        f'<font color="{_h(_DASH_GREY)}">—</font>', style
    )


def _till_table(headers, aligns, widths, body, extra=None):
    """The print page's data tables: a light slate-50 header row of small
    caps grey labels over hairline-divided rows (no dark band, no zebra)."""
    data = [
        [_thead(h, a) for h, a in zip(headers, aligns)],
        *body,
    ]
    tbl = LongTable(
        data,
        colWidths=[CONTENT_W * w for w in widths],
        repeatRows=1,
    )
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), _TILL_HEAD_BG),
        ("LINEBELOW", (0, 0), (-1, 0), 0.6, _TILL_HEAD_LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, 0), 3),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 3),
        ("TOPPADDING", (0, 1), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 1), (-1, -1), 3),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]
    for i, a in enumerate(aligns):
        style.append(("ALIGN", (i, 0), (i, -1), a))
    for r in range(1, len(data)):
        style.append(
            ("LINEBELOW", (0, r), (-1, r), 0.35, _TILL_ROW_LINE)
        )
    if extra:
        style += extra
    tbl.setStyle(TableStyle(style))
    return tbl


# Selectable blocks of the till-session report — the report page's
# checkbox picker (TILL_REPORT_SECTIONS in frontend
# components/TillReportOptions.jsx — keep the keys in sync). `?sections=`
# on the PDF endpoint carries the ticked keys; absent renders all.
TILL_REPORT_SECTIONS = (
    "target",
    "flow",
    "pending",
    "credits",
    "gifts",
    "cancelled",
    "banking",
    "stock_purchases",
    "items",
    "collected_credits",
    "collected_pending",
    "paid_later",
    "store",
)

# Report sections bound to a transaction kind — dropped entirely when
# every kind behind them is switched off in the till's scope. Keep in
# sync with TILL_SECTION_KINDS in frontend components/TillReportOptions.jsx.
_TILL_SECTION_KINDS = {
    "pending": ("SALE",),
    "credits": ("CREDIT",),
    "gifts": ("GIFT",),
    "collected_credits": ("CREDIT",),
    "collected_pending": ("SALE",),
    "paid_later": ("SALE", "CREDIT"),
}


def build_till_session_pdf(
    report, stock_rows=None, range_label=None, sections=None
):
    """Till-session report mirroring the printable page — the same
    sections in the same order and the same table layout the browser
    prints, so Download/Share match Print. `report` is the
    GET /till/sessions/<pk>/ payload; `stock_rows` is the SHELF slice of
    stock_report_rows() (None for roles without store access, mirroring
    the page). `sections` limits the report to those keys (the picker's
    checked boxes); None renders everything."""
    from branches.models import Sale, SalePayment, section_enabled

    show = (
        set(TILL_REPORT_SECTIONS)
        if sections is None
        else set(sections) & set(TILL_REPORT_SECTIONS)
    )
    # Company feature switches — the items table's production columns
    # and the shelf store section only exist while their feature is on.
    prod_on = section_enabled("production_management")
    if not section_enabled("store_shelf"):
        show.discard("store")
    # Transaction kinds still enabled in the till's scope — the payload
    # carries them so the report can drop every row/column/section
    # bound to a switched-off kind (absent = everything shows, same as
    # before the kinds gate existed).
    kind_set = set(report.get("kinds") or Sale.Kind.values)
    show = {
        s
        for s in show
        if s not in _TILL_SECTION_KINDS
        or kind_set & set(_TILL_SECTION_KINDS[s])
    }
    theme = PLAIN_THEME
    session = report["session"]
    session_id = session.get("id")
    modes = report["modes"]
    mode_labels = {m.value: m.label for m in SalePayment.Mode}
    rows = report["rows"]
    info = report["info"] or {}
    lists = report["lists"] or {}
    counts = session.get("closing_counts") or {}
    counted_total = sum(_num(v) for v in counts.values())
    variance = session.get("variance")

    def dtm(v):
        return _fmt_dtm(_to_dt(v))

    def cp(t, style=_TT_CELL):
        """Plain cell paragraph — a grey dash when the value is empty."""
        return Paragraph(
            (
                _esc(t)
                if t
                else f'<font color="{_h(_DASH_GREY)}">—</font>'
            ),
            style,
        )

    def ncp(html, style=_TT_NUM):
        """Numeric cell — <nobr> so an amount never wraps mid-number."""
        return Paragraph(f"<nobr>{html}</nobr>", style)

    def num_cell(key, m, sign=1, bold=False):
        v = _num(rows.get(key, {}).get(m))
        if not v:
            return _dash(_TT_NUM)
        col = ROSE if sign < 0 else EMERALD
        txt = ("−" if sign < 0 else "") + _fmt_num(v)
        if bold:
            txt = f"<b>{_esc(txt)}</b>"
            return ncp(txt)
        return ncp(f'<font color="{_h(col)}">{_esc(txt)}</font>')

    def is_this_till(till):
        return bool(till) and till.get("id") == session_id

    story = []

    # ---- Session header — branch name + badges + meta line -------------
    badges = (
        _badge("OPEN", _BADGE_EMERALD_FG, _BADGE_EMERALD_BG)
        if session.get("is_open")
        else _badge("CLOSED", _BADGE_SLATE_FG, _BADGE_SLATE_BG)
    )
    if session.get("edits"):
        badges += (
            f"&nbsp;{_badge('EDITED', _BADGE_AMBER_FG, _BADGE_AMBER_BG)}"
        )
    story.append(
        Paragraph(
            f"{_esc(session.get('branch_name') or 'GENERAL')}"
            f"&nbsp;&nbsp;{badges}",
            _TT_TITLE,
        )
    )

    def metabit(label, value_html):
        return (
            f'<nobr><font size="6.2" color="{_h(SLATE_LIGHT)}">'
            f"{_esc(label)}</font>&nbsp;{value_html}</nobr>"
        )

    def who_at(dt_key, by_key):
        out = _esc(dtm(session.get(dt_key)))
        if session.get(by_key):
            out += f" · {_esc(session[by_key])}"
        return out

    bits = [metabit("OPENED", who_at("opened_at", "opened_by_name"))]
    if session.get("closed_at"):
        bits.append(
            metabit("CLOSED", who_at("closed_at", "closed_by_name"))
        )
    bits.append(
        metabit(
            "FLOAT", _esc(_fmt_floats(session.get("floats"), mode_labels))
        )
    )
    bits.append(
        metabit(
            "COVERS",
            _esc(
                f"activity since {dtm(report['window_start'])}"
                if report.get("window_start")
                else "all earlier activity"
            ),
        )
    )
    ov = report.get("opening_variance")
    if ov is not None:
        ovv = _num(ov)
        vc = EMERALD if ovv > 0 else ROSE if ovv < 0 else SLATE
        vtxt = (
            f'<font color="{_h(vc)}"><b>'
            f"{'+' if ovv > 0 else ''}{_fmt_num(ovv)}</b></font>"
        )
        if session.get("variance_reason"):
            vtxt += f" ({_esc(session['variance_reason'])})"
        bits.append(metabit("OPENING VARIANCE", vtxt))
    story.append(
        Paragraph("&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;".join(bits), _TT_META)
    )
    story.append(Spacer(1, 2.8 * mm))

    # ---- Daily target (+ employee performance) --------------------------
    if "target" in show:
        employees = lists.get("employees") or []
        target = _num(session.get("target")) or None
        sold_base = _num(info.get("sales_all"))
        story.append(
            _section_heading("Daily target", None, None, theme, compact=True)
        )
        if target is None:
            story.append(
                Paragraph("No daily target set on this till.", _TT_EMPTY)
            )
        else:
            pct = sold_base / target * 100
            pct_col = EMERALD if pct >= 100 else INDIGO
            story.append(
                Table(
                    [
                        [
                            Paragraph(
                                "Total sold "
                                f"<b>{_fmt_num(sold_base)}</b> of "
                                f"<b>{_fmt_num(target)}</b>",
                                _TT_CELL,
                            ),
                            Paragraph(
                                f'<font color="{_h(pct_col)}">'
                                f"{pct:.1f}%</font>",
                                _TT_BAR,
                            ),
                        ]
                    ],
                    colWidths=[CONTENT_W * 0.78, CONTENT_W * 0.22],
                    style=TableStyle(
                        [
                            ("LEFTPADDING", (0, 0), (-1, -1), 0),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                            ("TOPPADDING", (0, 0), (-1, -1), 1),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                            ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                        ]
                    ),
                )
            )
            frac = min(max(pct, 0.0), 100.0) / 100.0
            bar_cols = [CONTENT_W]
            bar_style = [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                (
                    "BACKGROUND",
                    (0, 0),
                    (0, 0),
                    EMERALD if pct >= 100 else INDIGO,
                ),
            ]
            if frac < 1:
                bar_cols = [CONTENT_W * frac, CONTENT_W * (1 - frac)]
                bar_style.append(
                    ("BACKGROUND", (1, 0), (1, 0), _TILL_HEAD_BG)
                )
            story.append(Spacer(1, 1.2 * mm))
            story.append(
                Table(
                    [[""] * len(bar_cols)],
                    colWidths=bar_cols,
                    rowHeights=[2.2 * mm],
                    style=TableStyle(bar_style),
                )
            )
            story.append(Spacer(1, 1 * mm))
            story.append(
                Paragraph(
                    _esc(
                        f"Target exceeded by {_fmt_num(sold_base - target)}"
                        if pct >= 100
                        else f"{_fmt_num(target - sold_base)} short of target"
                    ),
                    FOOT,
                )
            )
        if employees:
            story.append(Spacer(1, 2 * mm))
            story.append(
                Paragraph(
                    f'<font size="6.2" color="{_h(SLATE_LIGHT)}">'
                    "<b>EMPLOYEE PERFORMANCE</b></font>",
                    _TT_CELL,
                )
            )
            emp_rows = []
            for e in employees:
                em = (
                    f"{e['receipts']} receipts · issued "
                    f"{_fmt_num(e['sales_total'])}"
                )
                if e.get("target_share") is not None:
                    em += f" · share {_fmt_num(e['target_share'])}"
                share_p = target_p = ""
                if e.get("target_pct") is not None:
                    ep = _num(e["target_pct"])
                    ec = (
                        EMERALD if ep >= 100 else AMBER if ep >= 50 else ROSE
                    )
                    share_p = Paragraph(
                        f'<font color="{_h(ec)}"><b>{e["target_pct"]}%</b>'
                        f'</font><br/><font size="5.4" '
                        f'color="{_h(SLATE_LIGHT)}">OF SHARE</font>',
                        _TT_CELL_R,
                    )
                if e.get("target_pct_total") is not None:
                    target_p = Paragraph(
                        f'<font color="{_h(INDIGO)}"><b>'
                        f'{e["target_pct_total"]}%</b></font><br/>'
                        f'<font size="5.4" color="{_h(SLATE_LIGHT)}">'
                        "OF TARGET</font>",
                        _TT_CELL_R,
                    )
                emp_rows.append(
                    [_li_para(_esc(e["name"]), _esc(em)), share_p, target_p]
                )
            emp = Table(
                emp_rows,
                colWidths=[
                    CONTENT_W * 0.72,
                    CONTENT_W * 0.14,
                    CONTENT_W * 0.14,
                ],
            )
            estyle = [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 1.6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1.6),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
            for r in range(len(emp_rows) - 1):
                estyle.append(
                    ("LINEBELOW", (0, r), (-1, r), 0.35, _TILL_ROW_LINE)
                )
            emp.setStyle(TableStyle(estyle))
            story.append(emp)
        story.append(Spacer(1, 2.4 * mm))

    # ---- Money flow — the page's matrix: one column per channel plus the
    # still-to-collect / gifts / total columns ----------------------------
    if "flow" in show:
        story.append(
            _section_heading("Money flow", None, None, theme, compact=True)
        )
        n_m = len(modes)
        # The carried columns — still-to-collect slices plus gifts —
        # are each bound to a transaction kind: a kind the branch
        # switched off drops its column instead of showing zeros.
        carried = [
            c
            for c in (
                ("unpaid", "UNPAID SALES", AMBER, "SALE"),
                ("credit", "ON CREDIT", AMBER, "CREDIT"),
                ("gifts", "GIFTS", VIOLET, "GIFT"),
            )
            if c[3] in kind_set
        ]
        amber_cols = [c for c in carried if c[0] != "gifts"]
        has_gifts = any(c[0] == "gifts" for c in carried)
        n_carried = len(carried)
        ncol = n_m + 2 + n_carried  # flow + channels + carried + total
        carried_w = sum(0.065 if c[0] == "gifts" else 0.09 for c in carried)
        chan_w = (1 - 0.15 - 0.105 - carried_w) / max(n_m, 1)
        widths = (
            [0.15]
            + [chan_w] * n_m
            + [0.065 if c[0] == "gifts" else 0.09 for c in carried]
            + [0.105]
        )

        def row_total(key):
            return sum(_num(rows.get(key, {}).get(m)) for m in modes)

        # The still-to-collect and gifts columns only carry figures on
        # the paper rows — a still-owed balance isn't money that
        # moved, so no flow row fills them (the filtered window's
        # unpaid slices already show on the paper rows above).
        def carried_cells():
            return [_dash(_TT_NUM) for _ in range(n_carried)]

        matrix = []
        kinds = []  # per-row style tag, parallel to `matrix`

        def group(label):
            matrix.append(
                [
                    Paragraph(
                        f'<font size="6.2" color="{_h(SLATE_LIGHT)}">'
                        f"<b>{_esc(label)}</b></font>",
                        _TT_CELL,
                    )
                ]
                + [""] * (ncol - 1)
            )
            kinds.append("group")

        def flow_row(key, label, sign):
            total = row_total(key)
            matrix.append(
                [Paragraph(f"<b>{_esc(label)}</b>", _TT_CELL)]
                + [num_cell(key, m, sign) for m in modes]
                + carried_cells()
                + [
                    ncp(
                        f'<font color="'
                        f'{_h(ROSE if sign < 0 and total else EMERALD)}">'
                        f"<b>{'−' if sign < 0 and total else ''}"
                        f"{_fmt_num(total)}</b></font>",
                        _TT_CELL_R,
                    )
                ]
            )
            kinds.append("out" if sign < 0 else "in")

        pending_owed = _num(info.get("pending_receipts"))
        credits_owed = _num(info.get("credits_balance"))
        paid_by_mode = info.get("paid_by_mode") or {}

        def sum_row(key, label, kind="sum"):
            matrix.append(
                [Paragraph(f"<b>{_esc(label)}</b>", _TT_CELL)]
                + [
                    (
                        ncp(
                            f"<b>{_fmt_num(_num(rows.get(key, {}).get(m)))}"
                            "</b>"
                        )
                        if _num(rows.get(key, {}).get(m))
                        else _dash(_TT_NUM)
                    )
                    for m in modes
                ]
                + carried_cells()
                + [
                    ncp(
                        f"<b>{_fmt_num(row_total(key))}</b>", _TT_CELL_R
                    )
                ]
            )
            kinds.append(kind)

        def expected_cell(m):
            v = _num(rows.get("expected", {}).get(m))
            return (
                ncp(f"<b>{_fmt_num(v)}</b>")
                if v
                else _dash(_TT_NUM)
            )

        # Expected side first — this window's issued receipts split
        # Confirmed + Pending + Credits + Gifts = Total sold, then the
        # actual money movement below.
        group("Expected — receipts issued this window")
        for key, label, paid_key, strong, kind in _TILL_INFO_ROWS:
            if kind is not None and kind not in kind_set:
                continue
            cells = [
                Paragraph(
                    f"<b>{_esc(label)}</b>" if strong else _esc(label),
                    _TT_CELL,
                )
            ]
            for m in modes:
                v = (
                    _num(paid_by_mode.get(paid_key, {}).get(m))
                    if paid_key
                    else 0
                )
                cells.append(
                    ncp(_fmt_num(v), _TT_CELL_R) if v else _dash(_TT_NUM)
                )
            un_key, cr_key, show_gifts = _TILL_INFO_OWED.get(
                key, (None, None, False)
            )
            # Each carried column reads its slice of this paper row's
            # info keys (empty columns can't render — filtered above).
            owed_keys = {
                "unpaid": un_key,
                "credit": cr_key,
                "gifts": "gifts" if show_gifts else None,
            }
            for ckey, _lbl, ccol, _k in carried:
                ck = owed_keys[ckey]
                v = _num(info.get(ck)) if ck else 0
                cells.append(
                    ncp(
                        f'<font color="{_h(ccol)}"><b>{_fmt_num(v)}</b>'
                        "</font>",
                        _TT_CELL_R,
                    )
                    if v
                    else _dash(_TT_NUM)
                )
            cells.append(
                ncp(
                    f'<font color="{_h(INK if strong else SLATE_LIGHT)}">'
                    f"<b>{_fmt_num(info.get(key))}</b></font>",
                    _TT_CELL_R,
                )
            )
            matrix.append(cells)
            kinds.append("info_total" if strong else "info")

        # This till's receipts whose money only arrived after the
        # window (other days / other tills) — a memo row, like the
        # voided one: the drawer never held it.
        paid_later_total = _num(info.get("paid_later_total"))
        if paid_later_total:
            pl_modes = paid_by_mode.get("paid_later") or {}
            matrix.append(
                [
                    Paragraph(
                        _esc("Paid later (other days)"), _TT_CELL
                    )
                ]
                + [
                    (
                        ncp(
                            _fmt_num(_num(pl_modes.get(m))), _TT_CELL_R
                        )
                        if _num(pl_modes.get(m))
                        else _dash(_TT_NUM)
                    )
                    for m in modes
                ]
                + carried_cells()
                + [
                    ncp(
                        f'<font color="{_h(AMBER)}"><b>'
                        f"{_fmt_num(paid_later_total)}</b></font>",
                        _TT_CELL_R,
                    )
                ]
            )
            kinds.append("info")

        issued = _num(
            info.get("sold_to_date")
            or _num(info.get("sales_all")) - _num(info.get("gifts"))
        )
        collected_to_date = sum(
            _num(v) for v in (paid_by_mode.get("sold") or {}).values()
        )
        check_diff = issued - collected_to_date - pending_owed - credits_owed
        if abs(check_diff) < 0.005:
            check_txt, check_col = "✓ adds up", EMERALD
        elif check_diff > 0:
            check_txt = f"+{_fmt_num(check_diff)} paid after close"
            check_col = AMBER
        else:
            check_txt = f"{_fmt_num(check_diff)} missing"
            check_col = ROSE
        matrix.append(
            [Paragraph(_esc("Check — sold = collected + owed"), _TT_CELL)]
            + [_dash(_TT_NUM)] * (ncol - 2)
            + [
                ncp(
                    f'<font color="{_h(check_col)}"><b>'
                    f"{_esc(check_txt)}</b></font>",
                    _TT_CELL_R,
                )
            ]
        )
        kinds.append("info")

        # Actual money movement through the till.
        matrix.append(
            [Paragraph("<b>Opening float</b>", _TT_CELL)]
            + [num_cell("opening_float", m, 1) for m in modes]
            + carried_cells()
            + [ncp(f"<b>{_fmt_num(row_total('opening_float'))}</b>",
                   _TT_CELL_R)]
        )
        kinds.append("plain")
        group("Money in")
        for key, label, kind in _TILL_MONEY_IN:
            if kind is None or kind in kind_set:
                flow_row(key, label, 1)
        sum_row("collected", "Total collected")
        group("Money out")
        for key, label in _TILL_MONEY_OUT:
            flow_row(key, label, -1)
        sum_row("revenue", "Revenue", "revenue")
        flow_row("banking", "Banking / owner drawing", -1)
        matrix.append(
            [Paragraph("<b>Expected in till</b>", _TT_CELL)]
            + [expected_cell(m) for m in modes]
            + carried_cells()
            + [
                ncp(
                    f"<b>{_fmt_num(row_total('expected'))}</b>", _TT_CELL_R
                )
            ]
        )
        kinds.append("expect")

        if counts:
            matrix.append(
                [
                    Paragraph(
                        f'<font color="{_h(_SKY_DEEP)}"><b>'
                        "Money counted at close</b></font>",
                        _TT_CELL,
                    )
                ]
                + [
                    (
                        ncp(
                            f'<font color="{_h(_SKY_DEEP)}"><b>'
                            f"{_fmt_num(counts[m])}</b></font>"
                        )
                        if counts.get(m) is not None
                        else _dash(_TT_NUM)
                    )
                    for m in modes
                ]
                + carried_cells()
                + [
                    ncp(
                        f'<font color="{_h(_SKY_DEEP)}"><b>'
                        f"{_fmt_num(counted_total)}</b></font>",
                        _TT_CELL_R,
                    )
                ]
            )
            kinds.append("counted")
            diff_cells = [Paragraph(_esc("Difference"), _TT_CELL)]
            for m in modes:
                if counts.get(m) is not None:
                    d = _num(counts[m]) - _num(
                        rows.get("expected", {}).get(m)
                    )
                    dc = (
                        EMERALD
                        if d > 0
                        else ROSE if d < 0 else SLATE_LIGHT
                    )
                    diff_cells.append(
                        ncp(
                            f'<font color="{_h(dc)}"><b>'
                            f'{"+" if d > 0 else ""}{_fmt_num(d)}</b></font>'
                        )
                    )
                else:
                    diff_cells.append(_dash(_TT_NUM))
            diff_cells += carried_cells()
            dv = _num(variance)
            dvc = EMERALD if dv > 0 else ROSE if dv < 0 else SLATE
            diff_cells.append(
                ncp(
                    f'<font color="{_h(dvc)}"><b>'
                    f'{"+" if dv > 0 else ""}{_fmt_num(dv)}</b></font>',
                    _TT_CELL_R,
                )
            )
            matrix.append(diff_cells)
            kinds.append("diff")

        head0 = (
            [Paragraph("FLOW", _TT_HEAD)]
            + [
                Paragraph(
                    _esc(mode_labels.get(m, m).upper()).replace(
                        " ", "<br/>"
                    ),
                    _TT_HEAD_R,
                )
                for m in modes
            ]
            + (
                [
                    Paragraph(
                        f'<font size="5.6" color="{_h(AMBER)}">'
                        "STILL TO COLLECT</font>",
                        ParagraphStyle(
                            "tt_head_c", parent=_TT_HEAD, alignment=1
                        ),
                    ),
                    *[""] * (len(amber_cols) - 1),
                ]
                if amber_cols
                else []
            )
            + (
                [
                    Paragraph(
                        f'<font color="{_h(VIOLET)}">GIFTS</font>',
                        _TT_HEAD_R,
                    )
                ]
                if has_gifts
                else []
            )
            + [Paragraph("TOTAL", _TT_HEAD_R)]
        )
        head1 = (
            [""] * (1 + n_m)
            + [
                Paragraph(
                    f'<font color="{_h(c[2])}">{c[1]}</font>', _TT_HEAD_R
                )
                for c in amber_cols
            ]
            + [""] * (ncol - 1 - n_m - len(amber_cols))
        )
        data = [head0, head1, *matrix]
        tbl = LongTable(
            data,
            colWidths=[CONTENT_W * w for w in widths],
            repeatRows=2,
        )
        style = [
            ("BACKGROUND", (0, 0), (-1, 1), _TILL_HEAD_BG),
            ("LINEBELOW", (0, 1), (-1, 1), 0.6, _TILL_HEAD_LINE),
            ("SPAN", (0, 0), (0, 1)),
            # "STILL TO COLLECT" groups the amber carried columns.
            *(
                [
                    ("SPAN", (1 + n_m, 0), (n_m + len(amber_cols), 0)),
                    (
                        "ALIGN",
                        (1 + n_m, 0),
                        (n_m + len(amber_cols), 0),
                        "CENTER",
                    ),
                ]
                if amber_cols
                else []
            ),
            # GIFTS + TOTAL span both header rows.
            *(
                [
                    (
                        "SPAN",
                        (ncol - 2 if has_gifts else ncol - 1, 0),
                        (ncol - 2 if has_gifts else ncol - 1, 1),
                    )
                ]
                if has_gifts
                else []
            ),
            ("SPAN", (ncol - 1, 0), (ncol - 1, 1)),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 2.5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 2.5),
            ("TOPPADDING", (0, 0), (-1, 1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 1),
            ("BOTTOMPADDING", (0, 1), (-1, 1), 3),
            ("TOPPADDING", (0, 2), (-1, -1), 2.6),
            ("BOTTOMPADDING", (0, 2), (-1, -1), 2.6),
        ]
        for i in range(n_m):
            style.append(("SPAN", (1 + i, 0), (1 + i, 1)))
        kind_bg = {
            "in": _TILL_IN_BG,
            "out": _TILL_OUT_BG,
            "expect": _TILL_HEAD_BG,
            "sum": _TILL_HEAD_BG,
            "revenue": _TILL_REV_BG,
            "due": _TILL_DUE_BG,
            "info": _TILL_INFO_BG,
            "info_total": _TILL_INFO_BG,
            "counted": _TILL_COUNT_BG,
            "diff": _TILL_INFO_BG,
        }
        for r, kind in enumerate(kinds, start=2):
            if kind == "group":
                style += [
                    ("SPAN", (0, r), (-1, r)),
                    ("TOPPADDING", (0, r), (-1, r), 5),
                    ("BOTTOMPADDING", (0, r), (-1, r), 1),
                ]
                continue
            if kind in kind_bg:
                style.append(
                    ("BACKGROUND", (0, r), (-1, r), kind_bg[kind])
                )
            style.append(
                ("LINEBELOW", (0, r), (-1, r), 0.35, _TILL_ROW_LINE)
            )
            if kind in ("sum", "revenue", "info_total"):
                style.append(
                    ("LINEABOVE", (0, r), (-1, r), 0.35, _TILL_HEAD_LINE)
                )
            if kind == "expect":
                style.append(
                    ("LINEABOVE", (0, r), (-1, r), 0.9, _TILL_HEAD_LINE)
                )
        tbl.setStyle(TableStyle(style))
        story.append(tbl)
        story.append(Spacer(1, 1 * mm))
        paper_sum = " + ".join(
            label.replace(" receipts", "")
            for key, label, _p, _s, kind in _TILL_INFO_ROWS
            if key != "sales_all" and (kind is None or kind in kind_set)
        )
        story.append(
            Paragraph(
                _esc(
                    f"The paper side sits on top — {paper_sum} "
                    "= Total sold for every receipt "
                    "issued this window. Money in adds up to Total "
                    "collected; Revenue = collected − returns − "
                    "expenses − stock purchases (banking isn't a cost "
                    "— it's money moved to the bank, still yours). "
                    "Expected in till = float + revenue − banked. "
                    "The amber columns show "
                    "money still to collect — each paper row's unpaid "
                    "slice, and on the collection rows everything owed "
                    "from all days."
                ),
                FOOT,
            )
        )
        story.append(Spacer(1, 2.4 * mm))

    # ---- Itemized sections — same tables/columns as the printed page ----
    def ref_para(r):
        h = f"<b>{_esc(r.get('ref') or '—')}</b>"
        if r.get("carried"):
            h += f"&nbsp;{_badge('carried', _BADGE_AMBER_FG, _BADGE_AMBER_BG)}"
        return Paragraph(h, _TT_CELL)

    def money_dir_cell(r):
        inn = out = 0.0
        for p in r.get("collections") or []:
            if is_this_till(p.get("till")):
                inn += _num(p.get("amount"))
            else:
                out += _num(p.get("amount"))
        if not inn and not out:
            return _dash(_TT_CELL)
        parts = []
        if inn:
            parts.append(
                f'{_badge("Money in", _BADGE_EMERALD_FG, _BADGE_EMERALD_BG)}'
                f"&nbsp;<b>{_fmt_num(inn)}</b>"
            )
        if out:
            parts.append(
                f'{_badge("To another till", _BADGE_AMBER_FG, _BADGE_AMBER_BG)}'
                f"&nbsp;<b>{_fmt_num(out)}</b>"
            )
        return Paragraph("<br/>".join(parts), _TT_CELL)

    def collections_cell(r):
        colls = r.get("collections") or []
        if not colls:
            return _dash(_TT_CELL)
        lines = []
        for p in colls:
            t = p.get("till")
            other = not is_this_till(t)
            where = (
                "no till"
                if not t
                else (
                    "this till"
                    if not other
                    else f"{t.get('by') or '—'}'s till"
                )
            )
            lines.append(
                f'<font color="{_h(EMERALD)}"><b>'
                f'{_fmt_num(p.get("amount"))}</b></font> '
                f'<font size="6.4" '
                f'color="{_h(AMBER if other else SLATE_LIGHT)}">'
                f'{_esc(mode_labels.get(p.get("mode"), p.get("mode")))}'
                f" · {_esc(p.get('by') or '—')} · {_esc(where)}</font>"
            )
        return Paragraph("<br/>".join(lines), _TT_CELL)

    def coll_split(r, other):
        return sum(
            _num(p.get("amount"))
            for p in (r.get("collections") or [])
            if (not is_this_till(p.get("till"))) == other
        )

    def due_footer(rl):
        if not rl:
            return None
        inn = sum(coll_split(r, False) for r in rl)
        out = sum(coll_split(r, True) for r in rl)
        owed = sum(_num(r.get("balance")) for r in rl)
        return (
            "Collected under this till: "
            f'<font color="{_h(EMERALD)}"><b>{_fmt_num(inn)}</b></font>'
            "&nbsp;&nbsp;·&nbsp;&nbsp;Collected under other tills: "
            f'<font color="{_h(AMBER)}"><b>{_fmt_num(out)}</b></font>'
            "&nbsp;&nbsp;·&nbsp;&nbsp;Still owed: "
            f'<font color="{_h(ROSE)}"><b>{_fmt_num(owed)}</b></font>'
        )

    def collected_footer(rl):
        if not rl:
            return None
        total = sum(_num(r.get("amount")) for r in rl)
        return (
            "Money in — collected under this till: "
            f'<font color="{_h(EMERALD)}"><b>{_fmt_num(total)}</b></font>'
        )

    def paid_later_footer(rl):
        if not rl:
            return None
        total = sum(_num(r.get("amount")) for r in rl)
        return (
            "Settled after this window — money this till never held: "
            f'<font color="{_h(AMBER)}"><b>{_fmt_num(total)}</b></font>'
        )

    def due_row(r):
        return [
            ref_para(r),
            cp(r.get("client")),
            cp(dtm(r.get("created_at"))),
            cp(r.get("sold_by")),
            ncp(f"<b>{_fmt_num(r.get('total'))}</b>", _TT_CELL_R),
            ncp(f"<b>{_fmt_num(r.get('paid'))}</b>", _TT_CELL_R),
            ncp(
                f'<font color="{_h(AMBER)}"><b>'
                f'{_fmt_num(r.get("balance"))}</b></font>',
                _TT_CELL_R,
            ),
            money_dir_cell(r),
            collections_cell(r),
        ]

    def gift_row(r):
        return [
            ref_para(r),
            cp(r.get("client")),
            cp(dtm(r.get("created_at"))),
            ncp(f"<b>{_fmt_num(r.get('total'))}</b>", _TT_CELL_R),
        ]

    def cancelled_row(r):
        kind = (
            _badge(r["kind"], _BADGE_ROSE_FG, _BADGE_ROSE_BG)
            if r.get("kind")
            else "—"
        )
        return [
            ref_para(r),
            Paragraph(kind, _TT_CELL),
            cp(r.get("client")),
            cp(dtm(r.get("created_at"))),
            cp(dtm(r.get("cancelled_at"))),
            cp(r.get("by")),
            ncp(f"<b>{_fmt_num(r.get('total'))}</b>", _TT_CELL_R),
        ]

    def banking_row(r):
        return [
            cp(dtm(r.get("created_at"))),
            cp(r.get("kind")),
            cp(_fmt_floats(r.get("channels"), mode_labels)),
            cp(r.get("received_by")),
            cp(r.get("note")),
            cp(r.get("by")),
            ncp(f"<b>{_fmt_num(r.get('amount'))}</b>", _TT_CELL_R),
        ]

    def stock_purchase_row(r):
        items = "<br/>".join(
            f"<b>{_esc(it.get('name'))}</b> "
            f'<font color="{_h(SLATE_LIGHT)}">'
            f"×{_fmt_num(it.get('qty'))}"
            f"{_esc(' ' + it['unit']) if it.get('unit') else ''}"
            f"{' @ ' + _fmt_num(it['price']) if it.get('price') is not None else ''}"
            "</font>"
            for it in r.get("items") or []
        )
        return [
            cp(dtm(r.get("created_at"))),
            cp(r.get("supplier")),
            Paragraph(items or "—", _TT_CELL),
            cp(mode_labels.get(r.get("mode"), r.get("mode"))),
            cp(r.get("by")),
            ncp(f"<b>{_fmt_num(r.get('amount'))}</b>", _TT_CELL_R),
        ]

    def stock_purchases_footer(rl):
        if not rl:
            return None
        total = sum(_num(r.get("amount")) for r in rl)
        by_mode = {}
        for r in rl:
            m = r.get("mode")
            by_mode[m] = by_mode.get(m, 0) + _num(r.get("amount"))
        parts = [
            f"Paid from the till: "
            f'<font color="{_h(ROSE)}"><b>{_fmt_num(total)}</b></font>'
        ]
        parts += [
            f"{_esc(mode_labels.get(m, m))}: <b>{_fmt_num(v)}</b>"
            for m, v in by_mode.items()
        ]
        return "&nbsp;&nbsp;·&nbsp;&nbsp;".join(parts)

    def item_row(r):
        sold = _fmt_num(r.get("qty"))
        if _num(r.get("returned")):
            sold += (
                f' <font color="{_h(ROSE)}">−'
                f'{_fmt_num(r["returned"])}</font>'
            )
        cells = [
            Paragraph(f"<b>{_esc(r['item'])}</b>", _TT_CELL),
            cp(r.get("unit")),
            ncp(_fmt_num(r.get("opening")), _TT_CELL_R),
        ]
        if prod_on:
            cells += [
                ncp(_fmt_num(r.get("stock_in")), _TT_CELL_R),
                ncp(
                    _fmt_num(
                        _num(r.get("opening")) + _num(r.get("stock_in"))
                    ),
                    _TT_CELL_R,
                ),
            ]
        cells += [
            ncp(sold, _TT_CELL_R),
            ncp(_fmt_num(r.get("closing")), _TT_CELL_R),
            ncp(f"<b>{_fmt_num(r.get('total'))}</b>", _TT_CELL_R),
        ]
        return cells

    def collected_row(r):
        ct = r.get("cleared_till")
        badge = (
            _badge("Money in", _BADGE_EMERALD_FG, _BADGE_EMERALD_BG)
            if is_this_till(ct)
            else _badge(
                "To another till", _BADGE_AMBER_FG, _BADGE_AMBER_BG
            )
        )
        return [
            ref_para(r),
            cp(r.get("client")),
            cp(dtm(r.get("sale_created_at"))),
            cp(r.get("sold_by")),
            cp((r.get("sold_till") or {}).get("by")),
            cp(mode_labels.get(r.get("mode"), r.get("mode"))),
            cp(dtm(r.get("created_at"))),
            cp(r.get("cleared_by")),
            cp((ct or {}).get("by")),
            Paragraph(badge, _TT_CELL),
            ncp(f"<b>{_fmt_num(r.get('amount'))}</b>", _TT_CELL_R),
        ]

    def used_qty(r):
        return _num(r.get("traded_out")) + _num(r.get("stocked_out"))

    def store_row(r):
        return [
            Paragraph(
                f"<b>{_esc(r['name'])}</b><br/>"
                f'<font size="6.2" color="{_h(SLATE_LIGHT)}">'
                f"{_esc(r.get('category') or 'UNCATEGORIZED')} · "
                f"{_esc(r.get('unit_of_measure') or '')}</font>",
                _TT_CELL,
            ),
            ncp(_fmt_num(r.get("opening")), _TT_CELL_R),
            ncp(_fmt_num(r.get("requested")), _TT_CELL_R),
            ncp(_fmt_num(r.get("stocked_in")), _TT_CELL_R),
            ncp(_fmt_num(used_qty(r)), _TT_CELL_R),
            ncp(f"<b>{_fmt_num(r.get('closing'))}</b>", _TT_CELL_R),
        ]

    def section(skey, title, rows_data, heads, aligns, ws, render,
                empty_msg, footer_html=None):
        if skey not in show:
            return
        story.append(
            _section_heading(
                title, len(rows_data), None, theme, compact=True
            )
        )
        if rows_data:
            story.append(
                _till_table(heads, aligns, ws,
                            [render(r) for r in rows_data])
            )
            if footer_html:
                story.append(Spacer(1, 0.8 * mm))
                story.append(Paragraph(footer_html, FOOT))
        else:
            story.append(Paragraph(_esc(empty_msg), _TT_EMPTY))
        story.append(Spacer(1, 2.6 * mm))

    due_heads = [
        "Receipt", "Client", "Issued", "Sold by", "Total", "Paid",
        "Balance", "Money", "Collections",
    ]
    due_align = [
        "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT",
        "LEFT", "LEFT",
    ]
    due_w = [0.10, 0.11, 0.115, 0.09, 0.08, 0.08, 0.08, 0.12, 0.265]

    pending = lists.get("pending") or []
    credits = lists.get("credits") or []
    gifts = lists.get("gifts") or []
    cancelled = lists.get("cancelled") or []
    banking = lists.get("banking") or []
    stock_purchases = lists.get("stock_purchases") or []
    items = lists.get("items") or []
    combos = lists.get("combos") or []
    collected_credits = lists.get("collected_credits") or []
    collected_pending = lists.get("collected_pending") or []
    paid_later = lists.get("paid_later") or []

    section(
        "pending", "Pending receipts (this till's)", pending,
        due_heads, due_align, due_w, due_row,
        "No pending receipts in this window.",
        due_footer(pending),
    )
    section(
        "credits", "Credit receipts (this till's)", credits,
        due_heads, due_align, due_w, due_row,
        "No credit receipts issued in this window.",
        due_footer(credits),
    )
    section(
        "gifts", "Gifts", gifts,
        ["Receipt", "Client", "Issued", "Value"],
        ["LEFT", "LEFT", "LEFT", "RIGHT"],
        [0.28, 0.32, 0.25, 0.15], gift_row,
        "No gifts issued in this window.",
    )
    section(
        "cancelled", "Cancelled receipts (returned)", cancelled,
        [
            "Receipt", "Kind", "Client", "Issued", "Cancelled",
            "Cancelled by", "Total",
        ],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
        [0.12, 0.08, 0.18, 0.14, 0.14, 0.14, 0.20],
        cancelled_row, "No receipts cancelled in this window.",
    )
    section(
        "banking", "Banking", banking,
        [
            "Time", "Type", "Channels", "Received by", "Note", "By",
            "Amount",
        ],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
        [0.13, 0.09, 0.22, 0.13, 0.19, 0.10, 0.14],
        banking_row, "No banking or drawings in this window.",
    )
    section(
        "stock_purchases",
        "Stock purchases — paid from the till",
        stock_purchases,
        ["Time", "Supplier", "Items", "Paid via", "By", "Amount"],
        ["LEFT", "LEFT", "LEFT", "LEFT", "LEFT", "RIGHT"],
        [0.13, 0.17, 0.36, 0.11, 0.10, 0.13],
        stock_purchase_row,
        "No stock was bought with till money in this window.",
        stock_purchases_footer(stock_purchases),
    )
    if prod_on:
        item_heads = [
            "Item", "Unit", "Opening", "Production", "Total production",
            "Sold", "Closing balance", "Value",
        ]
        item_aligns = [
            "LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT",
            "RIGHT",
        ]
        item_w = [0.22, 0.07, 0.11, 0.12, 0.14, 0.11, 0.13, 0.10]
    else:
        item_heads = [
            "Item", "Unit", "Opening", "Sold", "Closing balance",
            "Value",
        ]
        item_aligns = ["LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"]
        item_w = [0.24, 0.08, 0.16, 0.14, 0.22, 0.16]
    section(
        "items", "Items sold", items,
        item_heads, item_aligns, item_w,
        item_row, "No items sold in this window.",
    )
    if combos and "items" in show:
        story.append(
            Paragraph(
                f'<font size="6.2" color="{_h(SLATE_LIGHT)}">'
                "<b>COMBINATIONS SOLD</b></font>",
                _TT_CELL,
            )
        )
        story.append(
            _list_table(
                [
                    (
                        _li_para(_esc(c["item"])),
                        _amt_para(_fmt_num(c["total"])),
                    )
                    for c in combos
                ],
                theme,
                compact=True,
            )
        )
        story.append(Spacer(1, 2.6 * mm))

    coll_heads = [
        "Receipt", "Client", "Issued", "Sold by", "Sold under", "Mode",
        "Collected", "Cleared by", "Cleared under", "Money", "Amount",
    ]
    coll_align = ["LEFT"] * 10 + ["RIGHT"]
    coll_w = [
        0.09, 0.10, 0.10, 0.08, 0.08, 0.09, 0.10, 0.08, 0.08, 0.10, 0.10,
    ]
    section(
        "collected_credits",
        "Collected here for other tills (credit receipts)",
        collected_credits, coll_heads, coll_align, coll_w, collected_row,
        "No other tills' credit receipts collected.",
        collected_footer(collected_credits),
    )
    section(
        "collected_pending",
        "Collected here for other tills (pending receipts)",
        collected_pending, coll_heads, coll_align, coll_w, collected_row,
        "No other tills' receipts collected.",
        collected_footer(collected_pending),
    )
    section(
        "paid_later",
        "Paid later — this till's receipts settled on other days",
        paid_later, coll_heads, coll_align, coll_w, collected_row,
        "None of this till's receipts were settled after the window.",
        paid_later_footer(paid_later),
    )
    if stock_rows is not None:
        store_footer = (
            (
                "Opening: "
                f"<b>{_fmt_num(sum(_num(r['opening']) for r in stock_rows))}</b>"
                "&nbsp;&nbsp;·&nbsp;&nbsp;Requested: "
                f"<b>{_fmt_num(sum(_num(r['requested']) for r in stock_rows))}</b>"
                "&nbsp;&nbsp;·&nbsp;&nbsp;Purchases: "
                f"<b>{_fmt_num(sum(_num(r['stocked_in']) for r in stock_rows))}</b>"
                "&nbsp;&nbsp;·&nbsp;&nbsp;Used: "
                f"<b>{_fmt_num(sum(used_qty(r) for r in stock_rows))}</b>"
                "&nbsp;&nbsp;·&nbsp;&nbsp;Closing: "
                f"<b>{_fmt_num(sum(_num(r['closing']) for r in stock_rows))}</b>"
                f'&nbsp;&nbsp;<font color="{_h(SLATE_LIGHT)}">'
                "(Used = trade out + stock out)</font>"
            )
            if stock_rows
            else None
        )
        section(
            "store", "Store report — shelf", stock_rows,
            ["Item", "Opening", "Requested", "Purchases", "Used",
             "Closing"],
            ["LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"],
            [0.32, 0.14, 0.14, 0.14, 0.12, 0.14],
            store_row, "No shelf items.", store_footer,
        )

    # ---- Sign-off --------------------------------------------------------
    story.append(Spacer(1, 2 * mm))
    story.append(_signoff_row())

    branch_name = session.get("branch_name") or "GENERAL"
    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Till session #{session_id} — {branch_name}",
        theme,
        f"TILL SESSION #{session_id}",
        compact=True,
        foot=(
            f"Till session #{session_id} · {branch_name} · "
            f"{range_label or 'All activity'} · "
            f"generated {_fmt_dtm(timezone.localtime())}"
        ),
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


# ---------------------------------------------------------------------------
# Production requirements worksheet — a fill-in form collecting the
# shelf → counter links that drive production runs.
# ---------------------------------------------------------------------------

_WRITE_ROW_H = 7.8 * mm

_FORM_CELL = ParagraphStyle(
    "form_cell", fontName="Helvetica", fontSize=8.3, textColor=INK,
    leading=11,
)
_FORM_HEADING = ParagraphStyle(
    "form_heading", fontName="Helvetica-Bold", fontSize=8.4,
    textColor=INK, leading=11,
)
def _form_item_label(item, checkbox=None, cont=False):
    """Spanning row-label cell — bold item name + grey category/uom tail.
    When `checkbox` is given (items with no links on record) the cell is
    a flowable list adding a small drawn tick-box with the label beside
    it — ZapfDingbats has no clean empty-square glyph."""
    tail = " · ".join(
        t
        for t in (
            item.category.name if item.category else "UNCATEGORIZED",
            item.unit_of_measure,
            "CONTINUED" if cont else None,
        )
        if t
    )
    html = f"<b>{_esc(item.name)}</b>"
    if tail:
        html += (
            f'  <font size="6.6" color="{_h(SLATE_LIGHT)}">'
            f"{_esc(tail)}</font>"
        )
    head = Paragraph(html, _FORM_HEADING)
    if not checkbox:
        return head
    box = Table(
        [
            [
                "",
                Paragraph(
                    f'<font size="6.8" color="{_h(SLATE_LIGHT)}">'
                    f"{_esc(checkbox)}</font>",
                    _FORM_HEADING,
                ),
            ]
        ],
        colWidths=[4.2 * mm, "*"],
        rowHeights=[4.4 * mm],
        style=TableStyle(
            [
                ("BOX", (0, 0), (0, 0), 0.55, SLATE),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("LEFTPADDING", (1, 0), (1, 0), 3.5),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        ),
    )
    return [head, Spacer(1, 1.4 * mm), box]


def _form_part_band(text, theme):
    """The part title row inside a form grid — kept in the table itself
    (and repeated on later pages) so it can never be orphaned from the
    grid it introduces."""
    return Paragraph(
        f'<font color="{_h(theme.deep)}"><b>{_esc(text)}</b></font>',
        _FORM_HEADING,
    )


def _form_table(blocks, headers, widths, aligns, theme, part=None):
    """Fill-in grid: `blocks` is [(label_para, [row, ...])] — the label
    spans column 0 across the item's rows; data rows are boxed and blank
    rows keep the same tall height so there's room to write by hand.
    `part` adds a spanning title band as row 0, repeated with the column
    header on every page."""
    ncols = len(headers)
    data = []
    row_heights = []
    if part is not None:
        data.append([part] + [""] * (ncols - 1))
        row_heights.append(None)
    data.append([_head_para(h, aligns[i]) for i, h in enumerate(headers)])
    row_heights.append(None)
    head_row = len(data) - 1
    spans = []
    for label, rows in blocks:
        r0 = len(data)
        first = True
        for row in rows:
            cells = [label if first else ""] + list(row)
            data.append(cells + [""] * (ncols - len(cells)))
            row_heights.append(_WRITE_ROW_H)
            first = False
        spans.append(("SPAN", (0, r0), (0, len(data) - 1)))
    tbl = LongTable(
        data,
        colWidths=[CONTENT_W * w for w in widths],
        rowHeights=row_heights,
        repeatRows=head_row + 1,
    )
    style = [
        ("BACKGROUND", (0, head_row), (-1, head_row), theme.deep),
        ("LINEBELOW", (0, head_row), (-1, head_row), 1.1, theme.primary),
        ("LINEABOVE", (0, 0), (-1, 0), 0.4, theme.line),
        ("GRID", (0, head_row + 1), (-1, -1), 0.4, theme.line),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 2.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2.6),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("BACKGROUND", (0, head_row + 1), (0, -1), theme.light),
        *spans,
    ]
    if part is not None:
        style += [
            ("SPAN", (0, 0), (-1, 0)),
            ("BACKGROUND", (0, 0), (-1, 0), theme.line),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, theme.primary),
            ("TOPPADDING", (0, 0), (-1, 0), 4.5),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 4.5),
        ]
    for i, align in enumerate(aligns):
        style.append(("ALIGN", (i, 0), (i, -1), align))
    tbl.setStyle(TableStyle(style))
    return tbl


def _yield_text(link):
    """'8 PORTION' — what one unit of the shelf item yields, in the
    counter item's own unit of measure."""
    return _fmt_num(link.yield_qty) + " " + _esc(
        link.counter_item.unit_of_measure
    )


def build_production_requirements_pdf(counter_items, shelf_items, links):
    """Fill-in worksheet for collecting the shelf → counter production
    links. Part A lists every counter item with the shelf items it is
    produced from; part B lists every shelf item with the counter items
    it feeds. Links on record are pre-printed so they can be confirmed
    or corrected; blank rows collect the rest by hand."""
    theme = THEMES["production"]

    by_counter = {}
    by_shelf = {}
    for link in links:
        by_counter.setdefault(link.counter_item_id, []).append(link)
        by_shelf.setdefault(link.shelf_item_id, []).append(link)

    counter_linked = sum(1 for i in counter_items if i.id in by_counter)
    shelf_linked = sum(1 for i in shelf_items if i.id in by_shelf)

    story = [
        _meta_strip(
            [
                ("GENERATED", _fmt_dtm(timezone.localtime())),
                ("COUNTER ITEMS", str(len(counter_items))),
                ("SHELF ITEMS", str(len(shelf_items))),
                ("LINKS ON RECORD", str(len(links))),
                ("COUNTER W/O LINKS", str(len(counter_items) - counter_linked)),
                ("SHELF W/O LINKS", str(len(shelf_items) - shelf_linked)),
            ],
            theme,
        ),
        Spacer(1, 4 * mm),
        Table(
            [
                [Paragraph("HOW TO FILL THIS SHEET", LABEL)],
                [
                    Paragraph(
                        "Part A — for each <b>counter item</b>, write the "
                        "shelf items it is produced from and the yield: "
                        "how many units of the counter item one unit of "
                        "the shelf item produces (e.g. 1 KG of chicken "
                        "&rarr; 8 PORTION of chicken pilau). Part B — for "
                        "each <b>shelf item</b>, write the counter items "
                        "it feeds. Rows already printed show what is on "
                        "record — confirm them or write corrections on a "
                        "blank line. Key the completed sheet under "
                        "<b>Production Management &rarr; Production "
                        "Settings</b>.",
                        BODY,
                    )
                ],
            ],
            colWidths=[CONTENT_W],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), theme.light),
                    ("BOX", (0, 0), (-1, -1), 0.6, theme.line),
                    ("LINEBEFORE", (0, 0), (0, -1), 2.5, theme.primary),
                    ("LEFTPADDING", (0, 0), (-1, -1), 9),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                ]
            ),
        ),
        Spacer(1, 6 * mm),
    ]

    # Item blocks are atomic across page splits — reportlab can't cut a
    # vertical span in two — so cap each block's rows well under a page.
    _CHUNK = 20

    def item_blocks(item, item_links, width, checkbox, make_row):
        rows = [make_row(l) for l in item_links]
        rows += [[""] * width] * (2 if item_links else 4)
        out = []
        for i in range(0, len(rows), _CHUNK):
            out.append(
                (
                    _form_item_label(
                        item,
                        checkbox=checkbox
                        if i == 0 and not item_links
                        else None,
                        cont=i > 0,
                    ),
                    rows[i : i + _CHUNK],
                )
            )
        return out

    # ---- Part A — counter items and what each needs from the shelf ----
    story.append(CondPageBreak(45 * mm))
    blocks = []
    for item in counter_items:
        blocks += item_blocks(
            item,
            by_counter.get(item.id, []),
            3,
            "NOT PRODUCED FROM SHELF ITEMS",
            lambda l: [
                Paragraph(_esc(l.shelf_item.name), _FORM_CELL),
                l.shelf_item.unit_of_measure,
                _yield_text(l),
            ],
        )
    if blocks:
        story.append(
            _form_table(
                blocks,
                [
                    "COUNTER ITEM",
                    "SHELF ITEM",
                    "UOM",
                    "1 SHELF UNIT PRODUCES",
                ],
                [0.30, 0.36, 0.12, 0.22],
                ["LEFT", "LEFT", "CENTER", "LEFT"],
                theme,
                part=_form_part_band(
                    "Part A — Counter items · what each one needs "
                    "from the shelf",
                    theme,
                ),
            )
        )
    else:
        story.append(_empty_note("counter items"))
    story.append(Spacer(1, 8 * mm))

    # ---- Part B — shelf items and what each one feeds ----
    story.append(CondPageBreak(45 * mm))
    blocks = []
    for item in shelf_items:
        blocks += item_blocks(
            item,
            by_shelf.get(item.id, []),
            2,
            "NOT USED BY ANY COUNTER ITEM",
            lambda l: [
                Paragraph(_esc(l.counter_item.name), _FORM_CELL),
                _yield_text(l),
            ],
        )
    if blocks:
        story.append(
            _form_table(
                blocks,
                ["SHELF ITEM", "COUNTER ITEM", "1 SHELF UNIT PRODUCES"],
                [0.30, 0.44, 0.26],
                ["LEFT", "LEFT", "LEFT"],
                theme,
                part=_form_part_band(
                    "Part B — Shelf items · what each one contributes to",
                    theme,
                ),
            )
        )
    else:
        story.append(_empty_note("shelf items"))

    story.append(Spacer(1, 6 * mm))
    story.append(_signoff_row())

    buf = io.BytesIO()
    _themed_doc(
        buf,
        "Production Requirements Worksheet",
        theme,
        "PRODUCTION REQUIREMENTS WORKSHEET",
        right={"pill": "FORM"},
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf


# ---- KRA books of account ---------------------------------------------
# Section keys for the report picker — keep in sync with
# KRA_REPORT_SECTIONS in frontend/src/components/KraReportModal.jsx.
KRA_REPORT_SECTIONS = [
    ("accounts", "Accounts — debit & credit"),
    ("ledger", "General ledger"),
    ("sales", "Sales book"),
    ("collections", "Collections book"),
    ("expenses", "Payments book"),
    ("cashbook", "Cashbook"),
    ("debtors", "Debtors ledger"),
    ("payroll", "Payroll & statutory"),
    ("vat", "VAT ledger"),
    ("stock", "Stock book"),
    ("audit_trail", "Audit trail"),
    ("filings", "Statutory filings"),
    ("checks", "Compliance checklist"),
]

# Books whose `total` is the sum of the breakdown lines — repeated as a
# footer under the category strip. The VAT ledger's total is the net
# payable (already its last line) and the cashbook's is banked money,
# so those strips stay footerless.
_KRA_TOTAL_FOOTER = {
    "sales", "collections", "expenses", "debtors", "payroll",
}

# Monochrome palette — the audit report prints plain black on white:
# hairline rules, no fills or accent colours (same family as
# PLAIN_THEME for the daily report, with the KRA letterhead blurb).
KRA_PLAIN_THEME = SimpleNamespace(
    primary=INK,
    deep=INK,
    light=colors.white,
    line=PLAIN_THEME.line,
    zebra=colors.white,
    on_band=SLATE_LIGHT,
    blurb=THEMES["kra"].blurb,
    mark=THEMES["kra"].mark,
)

_KRA_CELL_R = ParagraphStyle("kra_cell_r", parent=BODY, alignment=2)

_KRA_FILING_STATUS = {
    "remitted": ("REMITTED", EMERALD),
    "overdue": ("OVERDUE", ROSE),
    "due_soon": ("DUE SOON", AMBER),
    "upcoming": ("UPCOMING", SLATE),
}

_KRA_CHECK_STATUS = {
    "pass": ("PASS", EMERALD),
    "warn": ("REVIEW", AMBER),
    "fail": ("FAIL", ROSE),
}


def _fmoney(v):
    if v is None or v == "":
        return "—"
    try:
        return _fmt_num(round(float(v)))
    except (TypeError, ValueError):
        return _esc(v)


def _rnum(v):
    """Whole-KES _fmt_num — the KRA books show no decimal fractions."""
    try:
        return _fmt_num(round(float(v)))
    except (TypeError, ValueError):
        return _esc(v)


def _abs_num(v):
    try:
        return abs(float(v))
    except (TypeError, ValueError):
        return 0.0


def _kra_status_para(status, mapping):
    label, _color = mapping.get(status, (str(status or "—").upper(), INK))
    return Paragraph(f"<b>{_esc(label)}</b>", BODY)


def _kra_lines(book, theme):
    """Category breakdown strip for a book — the per-line totals above
    the postings table."""
    items = []
    for ln in book.get("lines") or []:
        amount = ln.get("amount")
        count = ln.get("count")
        meta = (
            f"{count} entr{'y' if count == 1 else 'ies'}"
            if count is not None and amount is not None
            else None
        )
        right = (
            _fmoney(amount)
            if amount is not None
            else (str(count) if count is not None else "—")
        )
        items.append(
            [
                _li_para(_esc(ln["label"]), _esc(meta) if meta else None),
                _amt_para(right),
            ]
        )
    footer = None
    if (
        book.get("key") in _KRA_TOTAL_FOOTER
        and book.get("total") is not None
    ):
        footer = ("Total", _amt_para(_fmoney(book["total"])))
    return _list_table(items, theme, footer=footer, compact=True)


def _kra_postings(book, theme):
    """A book's ledger postings — column labels and right-alignment come
    from the payload's `columns`."""
    cols = book.get("columns") or []
    n = len(cols)
    aligns = [
        "RIGHT" if c.get("align") == "right" else "LEFT" for c in cols
    ]
    weights = [1.0 if a == "RIGHT" else 1.7 for a in aligns]
    tot = sum(weights) or 1
    widths = [w / tot for w in weights]
    body = []
    for r in book.get("rows") or []:
        row = []
        for i in range(n):
            v = r[i] if i < len(r) else None
            if aligns[i] == "RIGHT":
                row.append(_fmoney(v))
            elif v in (None, ""):
                row.append("—")
            else:
                row.append(Paragraph(_esc(v), BODY))
        body.append(row)
    if not body:
        body = [
            [
                Paragraph(
                    f'<font color="{_h(SLATE_LIGHT)}">'
                    "No entries in the period.</font>",
                    BODY,
                )
            ]
            + [""] * (n - 1)
        ]
    return _report_table(
        [c["label"].upper() for c in cols],
        body,
        widths,
        aligns,
        [],
        theme,
    )


def _kra_accounts_rows(payload, books):
    """(dr_rows, cr_rows, tax_rows) of (label, sub, amount) — the same
    debit/credit summary the KRA dashboard renders: Dr = money in
    (collected + owed), Cr = money out (costs paid + taxes owed)."""
    elines = {
        l["label"]: l
        for l in (books.get("expenses") or {}).get("lines") or []
    }
    tax = payload.get("tax") or {}
    payroll_items = tax.get("payroll_items") or {}
    coll = books.get("collections") or {}
    debt = books.get("debtors") or {}

    dr_rows = [
        (
            "Sales collected (cash)",
            f"{coll.get('count') or 0} payments received",
            _abs_num(coll.get("total")),
        ),
        (
            "Sales on credit — still owed",
            f"{debt.get('count') or 0} unpaid receipts",
            _abs_num(debt.get("total")),
        ),
    ]
    cr_rows = [
        (
            "Stock bought",
            f"{(elines.get('Stock purchases') or {}).get('count') or 0} "
            "purchases",
            _abs_num((elines.get("Stock purchases") or {}).get("amount")),
        ),
        (
            "Fixed costs (rent, bills)",
            "monthly bills prorated to the period",
            _abs_num((elines.get("Fixed costs") or {}).get("amount")),
        ),
        (
            "Daily expenses",
            None,
            _abs_num((elines.get("Daily expenses") or {}).get("amount")),
        ),
        (
            "Salaries & wages",
            "monthly payroll prorated to the period",
            _abs_num((elines.get("Salaries & wages") or {}).get("amount")),
        ),
        (
            "Salary advances",
            "cash advanced to staff",
            _abs_num((elines.get("Salary advances") or {}).get("amount")),
        ),
        (
            "Refunds to customers",
            None,
            _abs_num((elines.get("Returns & refunds") or {}).get("amount")),
        ),
    ]
    tax_rows = [
        (
            f"VAT on sales — {float(tax.get('rate') or 16):g}%",
            "Est. output on the period's sales",
            _abs_num(tax.get("vat")),
        )
    ]
    if tax.get("include_payroll", True):
        amounts = tax.get("payroll_amounts") or {}
        for key, label in (
            ("paye", "PAYE"),
            ("nssf", "NSSF"),
            ("sha", "SHA"),
            ("ahl", "Housing Levy (AHL)"),
        ):
            if payroll_items.get(key, True):
                tax_rows.append(
                    (
                        label,
                        "Payroll deduction — prorated to the period",
                        _abs_num(amounts.get(key)),
                    )
                )

    return dr_rows, cr_rows, tax_rows


def _kra_accounts_table(payload, books, theme):
    dr_rows, cr_rows, tax_rows = _kra_accounts_rows(payload, books)

    section_style = ParagraphStyle(
        "kra_acc_sec",
        parent=BODY,
        fontName="Helvetica-Bold",
        fontSize=6.8,
        textColor=SLATE_LIGHT,
    )
    body = []

    def push(label, sub, dr, cr):
        body.append(
            [
                _li_para(_esc(label), _esc(sub) if sub else None),
                _fmoney(dr) if dr is not None else "",
                _fmoney(cr) if cr is not None else "",
            ]
        )

    def band(text):
        body.append([Paragraph(_esc(text), section_style), "", ""])

    band("MONEY IN")
    for label, sub, dr in dr_rows:
        push(label, sub, dr, None)
    band("MONEY OUT")
    for label, sub, cr in cr_rows:
        push(label, sub, None, cr)
    band("TAXES OWED TO KRA")
    for label, sub, cr in tax_rows:
        push(label, sub, None, cr)

    dr_total = sum(r[2] for r in dr_rows)
    cr_total = sum(r[2] for r in cr_rows) + sum(r[2] for r in tax_rows)
    net = dr_total - cr_total
    footers = [
        (["TOTALS", _rnum(dr_total), _rnum(cr_total)], 0),
        (
            [
                "NET POSITION",
                "",
                Paragraph(
                    f"<b>{'+' if net >= 0 else '-'}{_rnum(abs(net))}</b>",
                    _KRA_CELL_R,
                ),
            ],
            1,
        ),
    ]
    return _report_table(
        ["ACCOUNT", "DEBIT (DR)", "CREDIT (CR)"],
        body,
        [0.62, 0.19, 0.19],
        ["LEFT", "RIGHT", "RIGHT"],
        footers,
        theme,
    )


def _kra_ledger_table(payload, theme):
    body = []
    for p in payload.get("ledger") or []:
        body.append(
            [
                p.get("date") or "—",
                Paragraph(_esc(p.get("book") or ""), BODY),
                Paragraph(_esc(p.get("ref") or ""), BODY),
                Paragraph(_esc(p.get("detail") or ""), BODY),
                _fmoney(p.get("billed")),
                _fmoney(p.get("in")),
                _fmoney(p.get("out")),
                _fmoney(p.get("balance")),
            ]
        )
    if not body:
        body = [
            [
                Paragraph(
                    f'<font color="{_h(SLATE_LIGHT)}">'
                    "No postings in the period.</font>",
                    BODY,
                )
            ]
            + [""] * 7
        ]
    return _report_table(
        [
            "DATE",
            "BOOK",
            "REF",
            "DETAIL",
            "BILLED",
            "MONEY IN",
            "MONEY OUT",
            "BALANCE",
        ],
        body,
        [0.09, 0.11, 0.26, 0.12, 0.10, 0.10, 0.11, 0.11],
        ["LEFT", "LEFT", "LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"],
        [],
        theme,
    )


def _kra_filings_table(filings, theme):
    body = [
        [
            Paragraph(f"<b>{_esc(f.get('title') or '')}</b>", BODY),
            _esc(f.get("period") or "—"),
            _fmt_d(f.get("due")),
            _kra_status_para(f.get("status"), _KRA_FILING_STATUS),
            _fmoney(f.get("amount")),
            Paragraph(_esc(f.get("note") or "—"), BODY),
        ]
        for f in filings
    ]
    return _report_table(
        ["OBLIGATION", "PERIOD", "DUE", "STATUS", "AMOUNT", "NOTE"],
        body,
        [0.16, 0.12, 0.11, 0.13, 0.12, 0.36],
        ["LEFT", "LEFT", "LEFT", "LEFT", "RIGHT", "LEFT"],
        [],
        theme,
    )


def _kra_checks_table(checks, theme):
    body = []
    for c in checks:
        detail = _esc(c.get("detail") or "")
        body.append(
            [
                Paragraph(f"<b>{_esc(c.get('title') or '')}</b>", BODY),
                Paragraph(_esc(c.get("reg") or ""), BODY),
                _kra_status_para(c.get("status"), _KRA_CHECK_STATUS),
                Paragraph(detail, BODY),
            ]
        )
    return _report_table(
        ["REQUIREMENT", "REGULATION", "STATUS", "DETAIL"],
        body,
        [0.24, 0.15, 0.11, 0.50],
        ["LEFT", "LEFT", "LEFT", "LEFT"],
        [],
        theme,
    )


def build_kra_report_pdf(payload, sections=None, branch_name=None):
    """Books of account audit report from the KRA compliance payload —
    taxpayer identity, the debit/credit accounts summary, then each
    picked book's category totals and ledger postings. `sections`
    limits the report to those keys (the picker's checked boxes); None
    renders every section."""
    theme = KRA_PLAIN_THEME
    keys = [k for k, _ in KRA_REPORT_SECTIONS]
    show = set(keys) if sections is None else set(sections) & set(keys)
    books = {b["key"]: b for b in payload.get("books") or []}
    taxpayer = payload.get("taxpayer") or {}
    rng = payload.get("range") or {}
    frm, to = rng.get("from"), rng.get("to")
    if frm and to:
        period = f"{_fmt_d(frm)} – {_fmt_d(to)}"
    elif to:
        period = f"Up to {_fmt_d(to)}"
    elif frm:
        period = f"From {_fmt_d(frm)}"
    else:
        period = "All records"

    company = (
        taxpayer.get("name") or company_profile().get("name") or ""
    ).strip()
    heading = (
        f"{company} — BOOKS OF ACCOUNT" if company else "BOOKS OF ACCOUNT"
    ).upper()

    # Four headline figures — the summary an auditor reads first. The
    # Accounts table below breaks the same numbers down Dr/Cr.
    dr_rows, cr_rows, tax_rows = _kra_accounts_rows(payload, books)
    billed = _abs_num((books.get("sales") or {}).get("total"))
    collected = _abs_num((books.get("collections") or {}).get("total"))
    paid_out = _abs_num((books.get("expenses") or {}).get("total"))
    net = sum(r[2] for r in dr_rows) - (
        sum(r[2] for r in cr_rows) + sum(r[2] for r in tax_rows)
    )
    meta = [
        ("BILLED", _rnum(billed)),
        ("COLLECTED", _rnum(collected)),
        ("PAID OUT", _rnum(paid_out)),
        (
            "NET POSITION",
            f"{'+' if net >= 0 else '-'}{_rnum(abs(net))}",
        ),
    ]

    sample = bool(payload.get("sample"))
    context = " · ".join(
        p
        for p in (
            f"Period: {period}",
            f"Branch: {branch_name or 'All branches'}",
            f"KRA PIN: {taxpayer.get('kra_pin') or 'not configured'}",
            f"Prepared {_fmt_dtm(timezone.localtime())}",
        )
        if p
    )
    context_note = (
        "GENERATED SAMPLE — illustrative generated data, "
        "not a statutory record"
        if sample
        else "figures in KES · records retained five years (TPA s.23)"
    )
    story = [
        _meta_strip(meta, theme, compact=True),
        Spacer(1, 1.5 * mm),
        Paragraph(
            f'<font size="6.6" color="{_h(SLATE_LIGHT)}">'
            f"{_esc(context)} — {context_note}.</font>",
            FOOT,
        ),
    ]
    first = True

    def add(flow, gap=7 * mm):
        nonlocal first
        story.append(Spacer(1, 4 * mm if first else gap))
        story.append(flow)
        first = False

    for key, _label in KRA_REPORT_SECTIONS:
        if key not in show:
            continue
        if key == "accounts":
            add(
                _section_heading(
                    "Accounts — debit & credit",
                    None,
                    None,
                    theme,
                    compact=True,
                    desc="Dr = money in · Cr = money out (costs + taxes)",
                )
            )
            story.append(Spacer(1, 2 * mm))
            story.append(_kra_accounts_table(payload, books, theme))
        elif key == "ledger":
            ledger = payload.get("ledger") or []
            total = payload.get("ledger_total_postings") or len(ledger)
            desc = f"{total} postings — running cash balance"
            if len(ledger) < total:
                desc += f" · latest {len(ledger)} shown"
            add(
                _section_heading(
                    "General ledger",
                    None,
                    None,
                    theme,
                    compact=True,
                    desc=desc,
                )
            )
            story.append(Spacer(1, 2 * mm))
            story.append(_kra_ledger_table(payload, theme))
        elif key == "filings":
            add(
                _section_heading(
                    "Statutory filings",
                    len(payload.get("filings") or []),
                    None,
                    theme,
                    compact=True,
                    desc="Return and remittance calendar",
                )
            )
            story.append(Spacer(1, 2 * mm))
            story.append(
                _kra_filings_table(payload.get("filings") or [], theme)
            )
        elif key == "checks":
            score = payload.get("score") or {}
            add(
                _section_heading(
                    "Compliance checklist",
                    None,
                    None,
                    theme,
                    compact=True,
                    desc=(
                        f"{score.get('passed', 0)} of "
                        f"{score.get('total', 0)} checks passing"
                    ),
                )
            )
            story.append(Spacer(1, 2 * mm))
            story.append(
                _kra_checks_table(payload.get("checks") or [], theme)
            )
        else:
            book = books.get(key)
            if not book:
                continue
            desc = " · ".join(
                p for p in (book.get("reg"), book.get("detail")) if p
            )
            add(
                _section_heading(
                    book.get("title") or key,
                    book.get("count"),
                    (
                        round(float(book["total"]))
                        if book.get("total") is not None
                        else None
                    ),
                    theme,
                    compact=True,
                    desc=desc or None,
                )
            )
            story.append(Spacer(1, 1.5 * mm))
            story.append(_kra_lines(book, theme))
            story.append(Spacer(1, 3 * mm))
            story.append(_kra_postings(book, theme))

    story.append(Spacer(1, 9 * mm))
    story.append(_signoff_row())

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Books of Account — {company}" if company else "Books of Account",
        theme,
        heading,
        compact=True,
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf


def _kra_export_context(period, branch_name, generated, note):
    """Context line under the meta strip — period, branch, prepared
    stamp and the record note (a GENERATED SAMPLE warning in sample
    mode, the page's own description otherwise)."""
    context = " · ".join(
        p
        for p in (
            f"Period: {period}",
            f"Branch: {branch_name or 'All branches'}",
            f"Prepared {_fmt_dtm(timezone.localtime())}",
        )
        if p
    )
    context_note = (
        "GENERATED SAMPLE — illustrative generated data, "
        "not a statutory record"
        if generated
        else note
    )
    return Paragraph(
        f'<font size="6.6" color="{_h(SLATE_LIGHT)}">'
        f"{_esc(context)} — {_esc(context_note)}.</font>",
        FOOT,
    )


def build_kra_sales_pdf(days, *, period, branch_name=None,
                        generated=False):
    """The /kra/sales Daily-sales table — date, receipts, cash sales,
    credit sales, gifts and the day's total, with the totals footer the
    page shows. `days` rows carry date/receipts/cash_sales/
    credit_sales/gift/total. `generated` marks the document a labelled
    sample."""
    theme = KRA_PLAIN_THEME
    company = (company_profile().get("name") or "").strip()
    heading = f"{company} — DAILY SALES" if company else "DAILY SALES"

    receipts = sum(d["receipts"] for d in days)
    sums = {
        k: sum(
            (Decimal(str(d[k])) for d in days), Decimal("0")
        )
        for k in ("cash_sales", "credit_sales", "gift", "total")
    }
    meta = [
        ("RECEIPTS", _fmt_num(receipts)),
        ("CASH SALES", _rnum(sums["cash_sales"])),
        ("CREDIT SALES", _rnum(sums["credit_sales"])),
        ("GIFTS", _rnum(sums["gift"])),
        ("TOTAL SOLD", _rnum(sums["total"])),
    ]
    story = [
        _meta_strip(meta, theme, compact=True),
        Spacer(1, 1.5 * mm),
        _kra_export_context(
            period,
            branch_name,
            generated,
            "figures in KES · cash + credit + gifts = total sold",
        ),
        Spacer(1, 4 * mm),
        _section_heading(
            "Daily sales",
            len(days),
            None,
            theme,
            compact=True,
            desc="Value of receipts issued per day",
        ),
        Spacer(1, 2 * mm),
    ]
    body = [
        [
            _fmt_d(d["date"]),
            str(d["receipts"]),
            _rnum(d["cash_sales"]),
            _rnum(d["credit_sales"]),
            _rnum(d["gift"]),
            _rnum(d["total"]),
        ]
        for d in days
    ]
    if not body:
        body = [
            [
                Paragraph(
                    f'<font color="{_h(SLATE_LIGHT)}">'
                    "No receipts issued in this range.</font>",
                    BODY,
                )
            ]
            + [""] * 5
        ]
    story.append(
        _report_table(
            [
                "DATE",
                "RECEIPTS",
                "CASH SALES",
                "CREDIT SALES",
                "GIFTS",
                "TOTAL SALES",
            ],
            body,
            [0.20, 0.12, 0.18, 0.18, 0.14, 0.18],
            ["LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"],
            [
                (
                    [
                        "TOTAL",
                        _fmt_num(receipts),
                        _rnum(sums["cash_sales"]),
                        _rnum(sums["credit_sales"]),
                        _rnum(sums["gift"]),
                        _rnum(sums["total"]),
                    ],
                    0,
                )
            ] if days else [],
            theme,
        )
    )
    story.append(Spacer(1, 9 * mm))
    story.append(_signoff_row())

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Daily Sales — {company}" if company else "Daily Sales",
        theme,
        heading,
        compact=True,
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf


_KRA_KIND_LABEL = {
    "SALE": "Sale",
    "CREDIT": "Credit",
    "GIFT": "Gift",
    "QUOTATION": "Quotation",
}


def build_kra_receipts_pdf(rows, *, period, branch_name=None,
                           generated=False, truncated=False):
    """The /kra/receipts list — the period's receipt register (number,
    issued, branch, client, served-by, kind, totals, status) with paid/
    balance totals in the footer. `rows` are the normalised export
    dicts; `generated` marks the document a labelled sample,
    `truncated` notes the row cap cut the list."""
    theme = KRA_PLAIN_THEME
    company = (company_profile().get("name") or "").strip()
    heading = f"{company} — RECEIPTS" if company else "RECEIPTS"

    total = sum((r["amount"] for r in rows), Decimal("0"))
    paid = sum((r["paid"] for r in rows), Decimal("0"))
    balance = sum(
        (r["balance"] for r in rows if not r["cancelled"]), Decimal("0")
    )
    meta = [
        ("RECEIPTS", _fmt_num(len(rows))),
        ("ISSUED VALUE", _rnum(total)),
        ("COLLECTED", _rnum(paid)),
        ("STILL OWED", _rnum(balance)),
    ]
    story = [
        _meta_strip(meta, theme, compact=True),
        Spacer(1, 1.5 * mm),
        _kra_export_context(
            period,
            branch_name,
            generated,
            "figures in KES · voided receipts excluded from owed",
        ),
        Spacer(1, 4 * mm),
        _section_heading(
            "Receipts",
            len(rows),
            None,
            theme,
            compact=True,
            desc=(
                "Register of issued receipts"
                + (" — latest rows shown, range truncated" if truncated
                   else "")
            ),
        ),
        Spacer(1, 2 * mm),
    ]
    body = []
    for r in rows:
        status = (
            "VOIDED"
            if r["cancelled"]
            else "GIFT"
            if r["kind"] == "GIFT"
            else r["status"] or "—"
        )
        try:
            issued = _fmt_dtm(
                datetime.datetime.fromisoformat(str(r["at"]))
            )
        except (TypeError, ValueError):
            issued = str(r["at"] or "—")
        body.append(
            [
                Paragraph(_esc(r["receipt_no"] or "—"), BODY),
                issued,
                Paragraph(_esc(r["branch"] or "—"), BODY),
                Paragraph(_esc(r["party"] or "—"), BODY),
                Paragraph(_esc(r["served_by"] or "—"), BODY),
                _esc(_KRA_KIND_LABEL.get(r["kind"], r["kind"] or "—")),
                _rnum(r["amount"]),
                _rnum(r["paid"]),
                _rnum(r["balance"]),
                status,
            ]
        )
    if not body:
        body = [
            [
                Paragraph(
                    f'<font color="{_h(SLATE_LIGHT)}">'
                    "No receipts in this range.</font>",
                    BODY,
                )
            ]
            + [""] * 9
        ]
    story.append(
        _report_table(
            [
                "RECEIPT",
                "ISSUED",
                "BRANCH",
                "CLIENT",
                "SERVED BY",
                "KIND",
                "TOTAL",
                "PAID",
                "BALANCE",
                "STATUS",
            ],
            body,
            [0.11, 0.12, 0.12, 0.15, 0.12, 0.07, 0.08, 0.08, 0.08, 0.07],
            ["LEFT"] * 6 + ["RIGHT"] * 3 + ["LEFT"],
            [
                (
                    [
                        "TOTAL",
                        "",
                        "",
                        "",
                        "",
                        "",
                        _rnum(total),
                        _rnum(paid),
                        _rnum(balance),
                        "",
                    ],
                    0,
                )
            ] if body and rows else [],
            theme,
        )
    )
    story.append(Spacer(1, 9 * mm))
    story.append(_signoff_row())

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Receipts — {company}" if company else "Receipts",
        theme,
        heading,
        compact=True,
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf
