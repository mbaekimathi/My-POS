import datetime
import io

from xml.sax.saxutils import escape

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as canvas_module
from reportlab.platypus import (
    HRFlowable,
    LongTable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

INDIGO = colors.HexColor("#4f46e5")
INDIGO_DEEP = colors.HexColor("#3730a3")
INDIGO_LIGHT = colors.HexColor("#eef2ff")
SLATE = colors.HexColor("#334155")
SLATE_LIGHT = colors.HexColor("#94a3b8")
LINE = colors.HexColor("#e2e8f0")
ZEBRA = colors.HexColor("#f8fafc")
ROSE = colors.HexColor("#e11d48")
EMERALD = colors.HexColor("#059669")
AMBER = colors.HexColor("#d97706")

STATUS_COLORS = {
    "PENDING": AMBER,
    "APPROVED": EMERALD,
    "ISSUED": INDIGO,
    "REJECTED": ROSE,
}

MARGIN = 16 * mm
PAGE_W, PAGE_H = A4
CONTENT_W = PAGE_W - 2 * MARGIN
SIG_AREA_H = 34 * mm
FOOTER_H = 9 * mm

TITLE = ParagraphStyle(
    "title", fontName="Helvetica-Bold", fontSize=17,
    textColor=colors.white, leading=20,
)
SUBTITLE = ParagraphStyle(
    "subtitle", fontName="Helvetica", fontSize=8.5,
    textColor=colors.HexColor("#c7d2fe"), leading=11,
)
LABEL = ParagraphStyle(
    "label", fontName="Helvetica", fontSize=6.8, textColor=SLATE_LIGHT,
    leading=9, spaceAfter=1,
)
VALUE = ParagraphStyle(
    "value", fontName="Helvetica-Bold", fontSize=9.5, textColor=SLATE,
    leading=12,
)
BODY = ParagraphStyle(
    "body", fontName="Helvetica", fontSize=8.5, textColor=SLATE, leading=11.5,
)
FOOT = ParagraphStyle(
    "foot", fontName="Helvetica", fontSize=6.8, textColor=SLATE_LIGHT,
    leading=9,
)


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

    status_color = STATUS_COLORS.get(req.status, SLATE)

    # ---- Header band ----
    hdr_left = [
        Paragraph("STORE REQUISITION", TITLE),
        Spacer(1, 1.5 * mm),
        Paragraph("MY-ACCOUNTANT · Store Management System", SUBTITLE),
    ]
    status_pill = Table(
        [
            [
                Paragraph(
                    f'<font name="Helvetica-Bold" size="8.5" '
                    f'color="{status_color.hexval().replace("0x", "#")}">'
                    f"{_esc(req.status)}</font>",
                    ParagraphStyle("pill", alignment=1),
                )
            ]
        ],
        colWidths=[26 * mm],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                ("TOPPADDING", (0, 0), (-1, -1), 2.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
                ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
            ]
        ),
    )
    hdr_right = [
        Paragraph(
            f'<font name="Helvetica-Bold" size="15" color="white">'
            f"REQ-{req.pk:04d}</font>",
            ParagraphStyle("rq", alignment=2),
        ),
        Spacer(1, 1.5 * mm),
        Table(
            [[status_pill]],
            colWidths=[26 * mm],
            style=TableStyle([("ALIGN", (0, 0), (-1, -1), "RIGHT")]),
        ),
    ]
    hdr = Table(
        [[hdr_left, hdr_right]],
        colWidths=[CONTENT_W * 0.68, CONTENT_W * 0.32],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), INDIGO),
                ("LEFTPADDING", (0, 0), (-1, -1), 13),
                ("RIGHTPADDING", (0, 0), (-1, -1), 13),
                ("TOPPADDING", (0, 0), (-1, -1), 12),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("ROUNDEDCORNERS", [7, 7, 7, 7]),
            ]
        ),
    )
    story.append(hdr)
    story.append(Spacer(1, 5 * mm))

    # ---- Meta strip ----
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
    meta_tbl = Table(
        [
            [
                Table(
                    [[Paragraph(k, LABEL)], [Paragraph(_esc(v), VALUE)]],
                    colWidths=["*"],
                    style=TableStyle(
                        [
                            ("LEFTPADDING", (0, 0), (-1, -1), 0),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                            ("TOPPADDING", (0, 0), (-1, -1), 0.5),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 0.5),
                        ]
                    ),
                )
                for k, v in meta
            ]
        ],
        colWidths=[
            CONTENT_W * 0.26,
            CONTENT_W * 0.24,
            CONTENT_W * 0.20,
            CONTENT_W * 0.30,
        ],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
                ("BOX", (0, 0), (-1, -1), 0.6, LINE),
                ("LINEBEFORE", (1, 0), (-1, -1), 0.6, LINE),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROUNDEDCORNERS", [5, 5, 5, 5]),
            ]
        ),
    )
    story.append(meta_tbl)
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
        ("BACKGROUND", (0, 0), (-1, 0), SLATE),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 7.5),
        ("FONTNAME", (0, 1), (-1, -2), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8.5),
        ("TEXTCOLOR", (0, 1), (-1, -2), SLATE),
        ("ALIGN", (2, 0), (2, -1), "CENTER"),
        ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
        ("ALIGN", (0, 0), (0, -1), "CENTER"),
        ("BACKGROUND", (0, -1), (-1, -1), INDIGO_LIGHT),
        ("FONTNAME", (4, -1), (-1, -1), "Helvetica-Bold"),
        ("TEXTCOLOR", (4, -1), (-1, -1), INDIGO_DEEP),
        ("FONTSIZE", (4, -1), (-1, -1), 9),
        ("LINEABOVE", (0, -1), (-1, -1), 0.8, INDIGO),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, SLATE),
        ("LINEBELOW", (0, 1), (-1, -2), 0.4, LINE),
        ("BOX", (0, 0), (-1, -1), 0.8, LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    for r in range(1, len(rows) - 1):
        if r % 2 == 0:
            style.append(("BACKGROUND", (0, r), (-1, r), ZEBRA))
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


def _signature_canvas_maker(total_pages):
    class SignedCanvas(canvas_module.Canvas):
        def __init__(self, *args, req=None, **kwargs):
            super().__init__(*args, **kwargs)
            self._req = req

        def showPage(self):
            self._decorate()
            super().showPage()

        def _decorate(self):
            page = self._pageNumber
            c = self
            # Footer on every page
            c.saveState()
            c.setStrokeColor(LINE)
            c.setLineWidth(0.5)
            c.line(
                MARGIN, FOOTER_H + 4 * mm, PAGE_W - MARGIN, FOOTER_H + 4 * mm
            )
            c.setFont("Helvetica", 6.5)
            c.setFillColor(SLATE_LIGHT)
            c.drawString(
                MARGIN,
                FOOTER_H,
                "Auto-generated by MY-ACCOUNTANT Store Management · "
                "signatures recorded as 6-digit staff codes",
            )
            c.drawRightString(
                PAGE_W - MARGIN, FOOTER_H, f"Page {page} of {total_pages}"
            )
            if page == total_pages:
                self._draw_signatures()
            c.restoreState()

        def _draw_signatures(self):
            c = self
            req = self._req
            y0 = FOOTER_H + 8 * mm  # bottom of the signature area
            col_w = CONTENT_W / 3.0

            c.setFont("Helvetica-Bold", 7)
            c.setFillColor(SLATE_LIGHT)
            c.drawString(
                MARGIN, y0 + SIG_AREA_H - 5 * mm, "AUTHORISED SIGNATURES"
            )
            c.setStrokeColor(LINE)
            c.setLineWidth(0.5)
            c.line(
                MARGIN + 34 * mm,
                y0 + SIG_AREA_H - 6.5 * mm,
                PAGE_W - MARGIN,
                y0 + SIG_AREA_H - 6.5 * mm,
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

    return SignedCanvas


def _report_footer(c, _doc):
    c.saveState()
    c.setStrokeColor(LINE)
    c.setLineWidth(0.5)
    c.line(MARGIN, FOOTER_H + 4 * mm, PAGE_W - MARGIN, FOOTER_H + 4 * mm)
    c.setFont("Helvetica", 6.5)
    c.setFillColor(SLATE_LIGHT)
    c.drawString(
        MARGIN,
        FOOTER_H,
        "Auto-generated by MY-ACCOUNTANT Store Management",
    )
    c.drawRightString(
        PAGE_W - MARGIN, FOOTER_H, f"Page {c.getPageNumber()}"
    )
    c.restoreState()


def _report_band(heading):
    hdr_left = [
        Paragraph(heading, TITLE),
        Spacer(1, 1.5 * mm),
        Paragraph("MY-ACCOUNTANT · Store Management System", SUBTITLE),
    ]
    hdr_right = Paragraph(
        '<font name="Helvetica-Bold" size="13" color="white">REPORT</font>',
        ParagraphStyle("rtag", alignment=2),
    )
    return Table(
        [[hdr_left, hdr_right]],
        colWidths=[CONTENT_W * 0.7, CONTENT_W * 0.3],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), INDIGO),
                ("LEFTPADDING", (0, 0), (-1, -1), 13),
                ("RIGHTPADDING", (0, 0), (-1, -1), 13),
                ("TOPPADDING", (0, 0), (-1, -1), 12),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("ROUNDEDCORNERS", [7, 7, 7, 7]),
            ]
        ),
    )


def _meta_strip(pairs):
    return Table(
        [
            [
                Table(
                    [[Paragraph(k, LABEL)], [Paragraph(_esc(v), VALUE)]],
                    colWidths=["*"],
                    style=TableStyle(
                        [
                            ("LEFTPADDING", (0, 0), (-1, -1), 0),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                            ("TOPPADDING", (0, 0), (-1, -1), 0.5),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 0.5),
                        ]
                    ),
                )
                for k, v in pairs
            ]
        ],
        colWidths=["*"] * len(pairs),
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
                ("BOX", (0, 0), (-1, -1), 0.6, LINE),
                ("LINEBEFORE", (1, 0), (-1, -1), 0.6, LINE),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROUNDEDCORNERS", [5, 5, 5, 5]),
            ]
        ),
    )


def _report_table(headers, rows, widths, aligns, footers):
    data = [headers, *rows, *[cells for cells, _ in footers]]
    tbl = LongTable(
        data,
        colWidths=[CONTENT_W * w for w in widths],
        repeatRows=1,
    )
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), SLATE),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 7.5),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8),
        ("TEXTCOLOR", (0, 1), (-1, -1), SLATE),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, SLATE),
        ("BOX", (0, 0), (-1, -1), 0.8, LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 4.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    for i, align in enumerate(aligns):
        style.append(("ALIGN", (i, 0), (i, -1), align))
    for r in range(1, len(rows) + 1):
        if r % 2 == 0:
            style.append(("BACKGROUND", (0, r), (-1, r), ZEBRA))
        style.append(("LINEBELOW", (0, r), (-1, r), 0.4, LINE))
    for i, (_cells, span_to) in enumerate(footers):
        r = len(rows) + 1 + i
        style += [
            ("BACKGROUND", (0, r), (-1, r), INDIGO_LIGHT),
            ("FONTNAME", (0, r), (-1, r), "Helvetica-Bold"),
            ("TEXTCOLOR", (0, r), (-1, r), INDIGO_DEEP),
            ("LINEABOVE", (0, r), (-1, r), 0.8, INDIGO),
        ]
        if span_to:
            style.append(("SPAN", (0, r), (span_to, r)))
            style.append(("ALIGN", (0, r), (span_to, r), "RIGHT"))
    tbl.setStyle(TableStyle(style))
    return tbl


def _generate_report(doc_title, heading, meta, headers, rows, widths, aligns,
                     footers):
    story = [
        _report_band(heading),
        Spacer(1, 5 * mm),
        _meta_strip(meta),
        Spacer(1, 6 * mm),
        _report_table(headers, rows, widths, aligns, footers),
    ]
    buf = io.BytesIO()
    SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=MARGIN,
        bottomMargin=MARGIN + FOOTER_H,
        title=doc_title,
        author="MY-ACCOUNTANT Store Management",
        subject=doc_title,
    ).build(
        story, onFirstPage=_report_footer, onLaterPages=_report_footer
    )
    buf.seek(0)
    return buf


def _fmt_dtm(v):
    return v.strftime("%d %b %y, %H:%M") if v else "—"


def _status_para(status):
    color = STATUS_COLORS.get(status, SLATE).hexval().replace("0x", "#")
    return Paragraph(
        f'<font color="{color}"><b>{_esc(status)}</b></font>', BODY
    )


def build_requisitions_report_pdf(requisitions):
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
            ("REQUISITIONS", str(len(requisitions))),
            ("PENDING", str(pending)),
            ("TOTAL VALUE", _fmt_num(total)),
        ],
        [
            "REQUISITION",
            "DEPARTMENT",
            "STATUS",
            "ITEMS",
            "AMOUNT",
            "REQUESTED BY",
            "GENERATED",
            "SUPPLY DATE",
        ],
        rows,
        [0.11, 0.16, 0.10, 0.07, 0.11, 0.16, 0.15, 0.14],
        ["LEFT", "LEFT", "CENTER", "CENTER", "RIGHT", "LEFT", "LEFT", "LEFT"],
        [(["GRAND TOTAL", "", "", "", _fmt_num(total), "", "", ""], 3)],
    )


def build_purchase_report_pdf(movements):
    rows = []
    total = 0.0
    total_qty = 0.0
    for m in movements:
        amount = (
            float(m.qty) * float(m.buying_price)
            if m.buying_price is not None
            else None
        )
        if amount:
            total += amount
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
                (
                    "PAID"
                    if m.paid
                    else ("UNPAID" if m.paid is False else "—")
                ),
                m.created_by.full_name if m.created_by else "—",
            ]
        )
    return _generate_report(
        "Purchase Report",
        "STORE PURCHASE REPORT",
        [
            ("GENERATED", _fmt_dtm(timezone.localtime())),
            ("PURCHASES", str(len(movements))),
            ("TOTAL QTY", _fmt_num(total_qty)),
            ("TOTAL SPENT", _fmt_num(total)),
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
        [0.13, 0.19, 0.07, 0.07, 0.09, 0.10, 0.15, 0.08, 0.12],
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
    )


def build_movement_report_pdf(movements):
    kind_meta = {
        "STOCK_IN": ("STOCK IN", EMERALD),
        "STOCK_OUT": ("STOCK OUT", ROSE),
        "TRADE_OUT": ("TRADE OUT", AMBER),
        "TRANSFER": ("TRANSFER", INDIGO),
    }
    rows = []
    total_in = 0.0
    total_out = 0.0
    for m in movements:
        label, color = kind_meta.get(m.kind, (m.kind, SLATE))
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
                    f'<font color="{color.hexval().replace("0x", "#")}">'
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
    return _generate_report(
        "Stock Movement Report",
        "STOCK MOVEMENT REPORT",
        [
            ("GENERATED", _fmt_dtm(timezone.localtime())),
            ("ENTRIES", str(len(movements))),
            ("TOTAL IN", _fmt_num(total_in)),
            ("TOTAL OUT", _fmt_num(total_out)),
        ],
        ["DATE", "TYPE", "ITEM", "UOM", "IN", "OUT", "DETAILS", "BY"],
        rows,
        [0.13, 0.11, 0.20, 0.08, 0.08, 0.08, 0.20, 0.12],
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
    )


def build_requisition_pdf(req):
    # Pass 1 — count pages
    _CountingCanvas.pages = 0
    probe = io.BytesIO()
    SimpleDocTemplate(
        probe,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=MARGIN,
        bottomMargin=MARGIN + FOOTER_H,
    ).build(_story(req), canvasmaker=_CountingCanvas)
    total_pages = max(_CountingCanvas.pages, 1)

    # Pass 2 — real build, signatures + footer drawn onto the last page
    buf = io.BytesIO()
    SignedCanvas = _signature_canvas_maker(total_pages)

    def maker(*args, **kwargs):
        return SignedCanvas(*args, req=req, **kwargs)

    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=MARGIN,
        bottomMargin=MARGIN + FOOTER_H,
        title=f"Store Requisition REQ-{req.pk:04d}",
        author="MY-ACCOUNTANT Store Management",
        subject="Signed store requisition",
    )
    doc.build(_story(req), canvasmaker=maker)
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

_SECTION_TITLE = ParagraphStyle(
    "sec_title", fontName="Helvetica-Bold", fontSize=10.5,
    textColor=INDIGO_DEEP, leading=13,
)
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


def _section_heading(title, count, total):
    label = _esc(title)
    if count is not None:
        label += f'  <font size="8" color="#94a3b8">· {count}</font>'
    right = _fmt_num(total) if total is not None else ""
    tbl = Table(
        [[Paragraph(label, _SECTION_TITLE),
          Paragraph(right, _SECTION_TOTAL)]],
        colWidths=[CONTENT_W * 0.7, CONTENT_W * 0.3],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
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

    modes = report["modes"]
    mode_labels = {m.value: m.label for m in SalePayment.Mode}
    rows = report["rows"]

    story = [
        _report_band("DAILY REPORT"),
        Spacer(1, 5 * mm),
        _meta_strip(
            [
                ("DATE", _fmt_d(report["date"])),
                ("BRANCH", branch_name or "All branches"),
                ("GENERATED", _fmt_dtm(timezone.localtime())),
                (
                    "EXPECTED IN TILL",
                    _fmt_num(sum(_num(v) for v in rows["expected"].values())),
                ),
            ]
        ),
        Spacer(1, 6 * mm),
    ]

    # ---- Money flow matrix (flows x payment channels) ----
    n = len(modes)
    flow_widths = [0.16] + [0.60 / n] * n + [0.13, 0.11]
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
    story.append(_section_heading("Money flow", None, None))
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
        )
    )
    story.append(Spacer(1, 5 * mm))

    def section(title, count, total, headers, data_rows, widths, aligns,
                footers=()):
        story.append(_section_heading(title, count, total))
        if data_rows:
            story.append(
                _report_table(headers, data_rows, widths, aligns, footers)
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
        "PENDING": "Pending",
        "PARTIAL": "Partial",
        "CONFIRMED": "Cleared",
    }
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
                status_labels.get(s.get("payment_status"),
                                  s.get("payment_status") or "—"),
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
                mode_labels.get(d["mode"], d["mode"]),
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
                "OPEN" if s.get("is_open") else "CLOSED",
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
    SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=MARGIN,
        bottomMargin=MARGIN + FOOTER_H,
        title=f"Daily Report {report['date']}",
        author="MY-ACCOUNTANT Store Management",
        subject=f"Daily Report {report['date']}",
    ).build(story, onFirstPage=_report_footer, onLaterPages=_report_footer)
    buf.seek(0)
    return buf
