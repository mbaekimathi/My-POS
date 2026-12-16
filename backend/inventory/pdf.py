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

_TILL_FLOW_ROWS = [
    ("opening_float", "Opening float", 1),
    ("sales", "Sales collected", 1),
    ("pending_collected", "Earlier receipts collected", 1),
    ("credits", "Credit payments collected", 1),
    ("prepayments", "Prepayments collected", 1),
    ("returns", "Returns paid", -1),
    ("expenses", "Expenses paid", -1),
    ("banking", "Banking (Owner drawing)", -1),
]


def build_till_session_pdf(report, stock_rows=None, range_label=None):
    """Till-session report in the same plain list format as the daily
    report — real text in compact organised rows, not a page
    screenshot. `report` is the GET /till/sessions/<pk>/ payload;
    `stock_rows` is the SHELF slice of stock_report_rows() (None for
    roles without store access, mirroring the page)."""
    from branches.models import SalePayment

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

    def meta(*parts):
        return " · ".join(_esc(p) for p in parts if p)

    def li(title, sub, amount, color=None):
        return (_li_para(title, sub), _amt_para(amount, color))

    def row_total(key):
        return sum(_num(rows.get(key, {}).get(m)) for m in modes)

    expected_total = row_total("expected")

    # ---- Header: session facts — a plain list, no cards ---------------
    status = "OPEN" if session.get("is_open") else "CLOSED"
    if session.get("edits"):
        status += f" · EDITED ({len(session['edits'])})"
    facts = [
        li("Branch", None, session.get("branch_name") or "GENERAL"),
        li("Status", None, status),
        li(
            "Opened",
            meta(
                f"by {session['opened_by_name']}"
                if session.get("opened_by_name")
                else ""
            )
            or None,
            dtm(session.get("opened_at")),
        ),
    ]
    if session.get("closed_at"):
        facts.append(
            li(
                "Closed",
                meta(
                    f"by {session['closed_by_name']}"
                    if session.get("closed_by_name")
                    else ""
                )
                or None,
                dtm(session["closed_at"]),
            )
        )
    facts.append(
        li(
            "Covers",
            (
                "activity since"
                if report.get("window_start")
                else "all earlier activity"
            ),
            dtm(report.get("window_start")),
        )
    )
    facts.append(
        li(
            "Float",
            _esc(
                " · ".join(
                    f"{mode_labels.get(m, m)} {_fmt_num(v)}"
                    for m, v in (session.get("floats") or {}).items()
                    if _num(v)
                )
                or "—"
            ),
            _fmt_num(session.get("opening_float")),
        )
    )
    if _num(session.get("target")):
        facts.append(
            li("Daily target", None, _fmt_num(session.get("target")))
        )
    ov = report.get("opening_variance")
    if ov is not None:
        ovv = _num(ov)
        facts.append(
            li(
                "Opening variance",
                _esc(session["variance_reason"])
                if session.get("variance_reason")
                else "float vs the previous close",
                f"{'+' if ovv > 0 else ''}{_fmt_num(ovv)}",
                SLATE,
            )
        )
    if session.get("note"):
        facts.append(
            li("Note", None, _esc(session["note"]))
        )
    story = [
        _list_table(facts, theme, compact=True),
        Spacer(1, 1.2 * mm),
    ]

    # ---- Money flow ----------------------------------------------------
    flow_items = []
    for key, label, sign in _TILL_FLOW_ROWS:
        total = row_total(key)
        if not total and key != "opening_float":
            continue
        chans = " · ".join(
            f"{mode_labels.get(m, m)} {_fmt_num(rows[key].get(m))}"
            for m in modes
            if _num(rows[key].get(m))
        )
        flow_items.append(
            li(
                _esc(label),
                _esc(chans) or None,
                ("−" if sign < 0 and total else "") + _fmt_num(total),
            )
        )
    story.append(
        _section_heading("Money flow", None, None, theme, compact=True)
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
    story.append(Spacer(1, 1.2 * mm))

    # ---- Reconciliation: owed, counted, issued, target ------------------
    pending_owed = _num(info.get("pending_receipts"))
    credits_owed = _num(info.get("credits_balance"))

    def paid_sub(key):
        paid = info.get("paid_by_mode", {}).get(key) or {}
        chans = " · ".join(
            f"{mode_labels.get(m, m)} {_fmt_num(v)}"
            for m, v in paid.items()
            if _num(v)
        )
        return f"paid so far — {chans}" if chans else None

    recon_items = [
        li(
            "Unpaid receipts",
            _esc(paid_sub("pending") or "balances on sale receipts"),
            _fmt_num(pending_owed),
            SLATE,
        ),
        li(
            "Still owed on credit",
            _esc(
                paid_sub("credits_owed") or "balances on credit receipts"
            ),
            _fmt_num(credits_owed),
            SLATE,
        ),
        li(
            "Should end up in till",
            "expected + what is still owed",
            _fmt_num(expected_total + pending_owed + credits_owed),
        ),
    ]
    if counts:
        diff_chans = " · ".join(
            f"{mode_labels.get(m, m)} {'+' if d > 0 else ''}{_fmt_num(d)}"
            for m in modes
            if counts.get(m) is not None
            for d in [_num(counts.get(m)) - _num(rows["expected"].get(m))]
        )
        recon_items += [
            li(
                "Money counted at close",
                _esc(
                    " · ".join(
                        f"{mode_labels.get(m, m)} {_fmt_num(counts[m])}"
                        for m in modes
                        if counts.get(m) is not None
                    )
                    or "—"
                ),
                _fmt_num(counted_total),
            ),
            li(
                "Difference vs expected",
                (
                    _esc(diff_chans)
                    + (
                        f" · {_esc(session['variance_reason'])}"
                        if session.get("variance_reason")
                        else ""
                    )
                )
                or None,
                (
                    f"{'+' if _num(variance) > 0 else ''}"
                    f"{_fmt_num(variance)}"
                ),
                SLATE,
            ),
        ]

    issued = _num(
        info.get("sold_to_date")
        or _num(info.get("sales_all")) - _num(info.get("gifts"))
    )
    collected_to_date = sum(
        _num(v)
        for v in (info.get("paid_by_mode", {}).get("sold") or {}).values()
    )
    owed_to_date = pending_owed + credits_owed
    check_diff = issued - collected_to_date - owed_to_date
    check_text = (
        "adds up"
        if abs(check_diff) < 0.005
        else (
            f"+{_fmt_num(check_diff)} paid after close"
            if check_diff > 0
            else f"{_fmt_num(check_diff)} missing"
        )
    )
    recon_items += [
        li(
            "Total sold (incl. credit + gifts)",
            _esc(paid_sub("sold_win") or "") or None,
            _fmt_num(info.get("sales_all")),
            SLATE,
        ),
        li(
            "Sold on credit",
            _esc(paid_sub("credits_win") or "") or None,
            _fmt_num(info.get("credits_sold")),
            SLATE,
        ),
        li(
            "Given as gifts",
            None,
            _fmt_num(info.get("gifts")),
            SLATE,
        ),
        li(
            "Check — sold = collected + owed",
            _esc(
                f"sold {_fmt_num(issued)} · collected "
                f"{_fmt_num(collected_to_date)} · owed "
                f"{_fmt_num(owed_to_date)}"
            ),
            check_text,
            SLATE,
        ),
    ]
    if _num(session.get("target")):
        target = _num(session["target"])
        base = _num(info.get("sales_issued"))
        pct = base / target * 100
        recon_items += [
            li(
                "Sales issued (SALE + CREDIT)",
                "attainment vs the till's target",
                _fmt_num(base),
            ),
            li(
                "Target attainment",
                _esc(
                    f"exceeded by {_fmt_num(base - target)}"
                    if pct >= 100
                    else f"{_fmt_num(target - base)} short of target"
                ),
                f"{pct:.1f}%",
                SLATE,
            ),
        ]
    story.append(
        _section_heading(
            "Reconciliation", None, None, theme, compact=True
        )
    )
    story.append(_list_table(recon_items, theme, compact=True))
    story.append(Spacer(1, 1.2 * mm))

    # ---- Itemized sections ----------------------------------------------
    skipped = []
    sec_no = [0]

    def section(title, count, total, items, footer=None):
        if not items:
            skipped.append(title.lower())
            return
        sec_no[0] += 1
        heading = _section_heading(
            f"{sec_no[0]}. {title}", count, total, theme, compact=True
        )
        if len(items) > 12:
            heading.keepWithNext = False
        story.append(heading)
        story.append(_list_table(items, theme, compact=True, footer=footer))
        story.append(Spacer(1, 1.2 * mm))

    def till_where(till):
        if not till:
            return "no till"
        return (
            "this till"
            if till.get("id") == session_id
            else f"{till.get('by') or '—'}'s till"
        )

    def receipt_li(r, amount_key="balance"):
        title = _esc(r.get("ref"))
        if r.get("carried"):
            title += (
                f' <font size="6.8" color="{_h(SLATE_LIGHT)}">'
                "carried</font>"
            )
        lines = [
            meta(
                r.get("client") or "No client",
                f"issued {dtm(r.get('created_at'))}",
                f"by {r.get('sold_by') or '—'}",
                f"total {_fmt_num(r.get('total'))}",
                f"paid {_fmt_num(r.get('paid'))}",
            )
        ]
        for p in r.get("collections") or []:
            lines.append(
                _esc(
                    f"collected {_fmt_num(p.get('amount'))} "
                    f"{mode_labels.get(p.get('mode'), p.get('mode'))} · "
                    f"{p.get('by') or '—'} · "
                    f"{till_where(p.get('till'))}"
                )
            )
        return li(
            title,
            "<br/>".join(lines),
            _fmt_num(r.get(amount_key)),
            SLATE,
        )

    # ---- Items sold ------------------------------------------------------
    items = lists.get("items") or []
    combos = lists.get("combos") or []
    items_total = sum(_num(i["total"]) for i in items) + sum(
        _num(c["total"]) for c in combos
    )
    item_list = [
        li(
            _esc(i["item"]),
            meta(
                f"sold {_fmt_num(i.get('qty'))}"
                + (f" {i['unit']}" if i.get("unit") else "")
                + (
                    f" (−{_fmt_num(i['returned'])} returned)"
                    if _num(i.get("returned"))
                    else ""
                ),
                f"opening {_fmt_num(i.get('opening'))} + "
                f"produced {_fmt_num(i.get('stock_in'))}",
                f"closing {_fmt_num(i.get('closing'))}",
            ),
            _fmt_num(i.get("total")),
        )
        for i in items
    ]
    item_list += [
        li(_esc(c["item"]), "combination", _fmt_num(c["total"]))
        for c in combos
    ]
    section(
        "Items sold",
        len(items) + len(combos),
        items_total,
        item_list,
        footer=(
            ("TOTAL", _amt_para(_fmt_num(items_total), theme.deep))
            if item_list
            else None
        ),
    )

    # ---- Employee performance ---------------------------------------------
    employees = lists.get("employees") or []
    section(
        "Employee performance",
        len(employees),
        sum(_num(e["sales_total"]) for e in employees),
        [
            li(
                _esc(e["name"]),
                meta(
                    f"{e['receipts']} receipts · "
                    f"issued {_fmt_num(e['sales_total'])}",
                    (
                        f"share {_fmt_num(e['target_share'])} · "
                        f"{e.get('target_pct')}% of share · "
                        f"{e.get('target_pct_total')}% of target"
                        if e.get("target_share") is not None
                        else None
                    ),
                ),
                _fmt_num(e["sales_total"]),
            )
            for e in employees
        ],
    )

    # ---- Receipts ----------------------------------------------------------
    for key, title in (
        ("pending", "Pending receipts (this till's)"),
        ("credits", "Credit receipts (this till's)"),
        ("gifts", "Gifts"),
    ):
        rows_list = lists.get(key) or []
        section(
            title,
            len(rows_list),
            sum(_num(r["balance"]) for r in rows_list),
            [
                receipt_li(
                    r, "balance" if key != "gifts" else "total"
                )
                for r in rows_list
            ],
        )

    # ---- Collections on earlier receipts ------------------------------------
    for key, title in (
        (
            "collected_credits",
            "Collected here for other tills (credit receipts)",
        ),
        (
            "collected_pending",
            "Collected here for other tills (pending receipts)",
        ),
    ):
        col = lists.get(key) or []
        col_items = []
        for r in col:
            st = r.get("sold_till")
            ct = r.get("cleared_till")
            direction = (
                "money in — collected under this till"
                if ct and ct.get("id") == session_id
                else f"to {till_where(ct)}"
            )
            col_items.append(
                li(
                    _esc(r.get("ref")),
                    "<br/>".join(
                        [
                            meta(
                                r.get("client") or "No client",
                                f"receipt "
                                f"{_fmt_dval(r.get('sale_created_at'))}",
                                f"sold by {r.get('sold_by') or '—'}"
                                + (
                                    f" · {st['by']}'s till"
                                    if st and st.get("by")
                                    else ""
                                ),
                            ),
                            meta(
                                mode_labels.get(
                                    r.get("mode"), r.get("mode")
                                ),
                                f"collected {dtm(r.get('created_at'))}",
                                f"by {r.get('cleared_by') or '—'}",
                                direction,
                            ),
                        ]
                    ),
                    _fmt_num(r.get("amount")),
                )
            )
        section(
            title,
            len(col),
            sum(_num(r["amount"]) for r in col),
            col_items,
        )

    # ---- Banking & drawings --------------------------------------------------
    banking = lists.get("banking") or []
    section(
        "Banking & drawings",
        len(banking),
        sum(_num(r["amount"]) for r in banking),
        [
            li(
                _esc(r.get("kind") or "—"),
                meta(
                    _fmt_floats(r.get("channels"), mode_labels),
                    (
                        f"to {r['received_by']}"
                        if r.get("received_by")
                        else None
                    ),
                    r.get("note"),
                    f"by {r.get('by') or '—'}",
                    dtm(r.get("created_at")),
                ),
                _fmt_num(r.get("amount")),
            )
            for r in banking
        ],
    )

    # ---- Cancelled receipts ---------------------------------------------------
    cancelled = lists.get("cancelled") or []
    section(
        "Cancelled receipts (returned)",
        len(cancelled),
        sum(_num(r["total"]) for r in cancelled),
        [
            li(
                _esc(r["ref"])
                + (
                    f'  <font size="6.8" color="{_h(SLATE_LIGHT)}">'
                    f"{_esc(r.get('kind'))}</font>"
                    if r.get("kind")
                    else ""
                ),
                meta(
                    r.get("client") or "No client",
                    f"issued {dtm(r.get('created_at'))}",
                    f"cancelled {dtm(r.get('cancelled_at'))}",
                    f"by {r.get('by') or '—'}",
                ),
                _fmt_num(r.get("total")),
            )
            for r in cancelled
        ],
    )

    # ---- Shelf stock ------------------------------------------------------------
    if stock_rows is not None:

        def used_qty(r):
            return _num(r.get("traded_out")) + _num(r.get("stocked_out"))

        stock_list = [
            li(
                _esc(r["name"]),
                meta(
                    f"{r.get('category') or 'Uncategorized'} · "
                    f"{r.get('unit_of_measure') or ''}",
                    f"opening {_fmt_num(r.get('opening'))}",
                    f"requested {_fmt_num(r.get('requested'))}",
                    f"purchases {_fmt_num(r.get('stocked_in'))}",
                    f"used {_fmt_num(used_qty(r))}",
                ),
                _fmt_num(r.get("closing")),
            )
            for r in stock_rows
        ]
        section(
            "Store report — shelf",
            len(stock_rows),
            sum(_num(r["closing"]) for r in stock_rows),
            stock_list,
            footer=(
                (
                    _li_para(
                        "TOTALS",
                        _esc(
                            f"opening {_fmt_num(sum(_num(r['opening']) for r in stock_rows))} · "
                            f"requested {_fmt_num(sum(_num(r['requested']) for r in stock_rows))} · "
                            f"purchases {_fmt_num(sum(_num(r['stocked_in']) for r in stock_rows))} · "
                            f"used {_fmt_num(sum(used_qty(r) for r in stock_rows))}"
                        ),
                    ),
                    _amt_para(
                        _fmt_num(
                            sum(_num(r["closing"]) for r in stock_rows)
                        ),
                        theme.deep,
                    ),
                )
                if stock_rows
                else None
            ),
        )

    if skipped:
        story.append(
            Paragraph(
                f'<i><font color="{_h(SLATE_LIGHT)}">'
                f"No activity under this till: "
                f"{_esc(' · '.join(skipped))}.</font></i>",
                FOOT,
            )
        )

    # ---- Sign-off -------------------------------------------------------------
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
