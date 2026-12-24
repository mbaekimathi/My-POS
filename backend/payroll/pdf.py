"""Payslip PDF — renders the locked Payslip breakdown snapshot through the
same reportlab chrome as the other reports (inventory/pdf.py)."""

import io

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A5
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.graphics.barcode import createBarcodeDrawing
from reportlab.platypus import (
    NextPageTemplate,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.platypus.flowables import HRFlowable

from inventory.pdf import (
    BODY,
    CONTENT_W,
    INK,
    KPI,
    LABEL,
    SLATE,
    SLATE_LIGHT,
    _esc,
    _fmt_dtm,
    _fmt_num,
    _h,
    _meta_strip,
    _mk_theme,
    _report_table,
    _themed_doc,
    company_profile,
)

THEME = _mk_theme(
    "#059669", "#065f46", "#ecfdf5", "#a7f3d0", "#f6fdf9", "#a7f3d0",
    "Payroll · Payslips", "PS",
)

RECEIPT_THEME = _mk_theme(
    "#4f46e5", "#3730a3", "#eef2ff", "#c7d2fe", "#f8f9ff", "#c7d2fe",
    "Payroll · Payments", "PAY",
)

ADVANCE_THEME = _mk_theme(
    "#d97706", "#92400e", "#fffbeb", "#fde68a", "#fffdf6", "#fde68a",
    "Payroll · Advances", "ADV",
)

METHOD_LABELS = {
    "BANK": "Bank transfer",
    "MPESA": "M-Pesa",
    "CASH": "Cash",
    "CHEQUE": "Cheque",
}


def _kv_grid(pairs, cols=3):
    """Employee details card — label-over-value cells in an N-col grid."""
    cells = [
        Table(
            [
                [Paragraph(_esc(k), LABEL)],
                [Paragraph(_esc(v or "—"), BODY)],
            ],
            colWidths=["*"],
            style=TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
        for k, v in pairs
    ]
    rows = [cells[i : i + cols] for i in range(0, len(cells), cols)]
    while len(rows[-1]) < cols:
        rows[-1].append("")
    return Table(
        rows,
        colWidths=[CONTENT_W / cols] * cols,
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
                ("BOX", (0, 0), (-1, -1), 0.6, THEME.line),
                ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        ),
    )


def _section_title(text):
    return Table(
        [[Paragraph(f'<font color="{_h(THEME.deep)}"><b>{_esc(text)}</b></font>', BODY)]],
        colWidths=[CONTENT_W],
        style=TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, -1), 0.7, THEME.primary),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        ),
    )


def _net_band(
    gross,
    deductions,
    net,
    labels=("GROSS PAY", "TOTAL DEDUCTIONS", "NET PAY"),
):
    def cell(label, value, big=False):
        return Table(
            [
                [Paragraph(_esc(label), LABEL)],
                [
                    Paragraph(
                        _esc(value),
                        KPI if big else BODY,
                    )
                ],
            ],
            colWidths=["*"],
            style=TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                    ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
                ]
            ),
        )

    return Table(
        [
            [
                cell(labels[0], gross),
                cell(labels[1], deductions),
                cell(labels[2], net, big=True),
            ]
        ],
        colWidths=[CONTENT_W / 3] * 3,
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), THEME.light),
                ("BOX", (0, 0), (-1, -1), 0.9, THEME.primary),
                ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        ),
    )


def build_payslip_pdf(slip):
    bd = slip.breakdown or {}
    emp = bd.get("employee", {})
    pro = bd.get("proration", {})

    meta = [
        ("PAYSLIP NO", slip.payslip_number),
        ("PERIOD", slip.run.period_label),
        ("STATUS", slip.run.get_status_display().upper()),
        ("GENERATED", _fmt_dtm(slip.created_at)),
    ]
    if pro.get("applied"):
        meta.append(
            ("PRORATED", f"{pro.get('days_paid')}/{pro.get('days_in_period')} days")
        )

    story = [_meta_strip(meta, THEME), Spacer(1, 5 * mm)]

    # ---- Employee ----
    story.append(_section_title("EMPLOYEE"))
    story.append(Spacer(1, 2 * mm))
    pay_to = (
        f"{emp.get('bank_name')} · {emp.get('bank_branch')} · "
        f"{emp.get('bank_account')}"
        if emp.get("bank_account")
        else (f"M-Pesa {emp.get('mpesa_phone')}" if emp.get("mpesa_phone") else "")
    )
    story.append(
        _kv_grid(
            [
                ("NAME", emp.get("name")),
                ("STAFF CODE", emp.get("login_code")),
                ("ROLE", emp.get("role")),
                ("KRA PIN", emp.get("kra_pin")),
                ("NSSF NO", emp.get("nssf_number")),
                ("SHA NO", emp.get("sha_number")),
                ("CONTRACT", emp.get("contract_status")),
                ("PAYMENT", pay_to),
            ]
        )
    )
    story.append(Spacer(1, 5 * mm))

    # ---- Earnings ----
    story.append(_section_title("EARNINGS"))
    story.append(Spacer(1, 2 * mm))
    e_rows = [
        [
            Paragraph(_esc(e.get("name", "")), BODY),
            e.get("category", ""),
            _fmt_num(e.get("amount")),
        ]
        for e in bd.get("earnings", [])
    ]
    if not e_rows:
        e_rows = [["—", "", "0"]]
    story.append(
        _report_table(
            ["ITEM", "CATEGORY", "AMOUNT"],
            e_rows,
            [0.60, 0.20, 0.20],
            ["LEFT", "LEFT", "RIGHT"],
            [
                (
                    ["GROSS PAY", "", _fmt_num(slip.gross)],
                    1,
                )
            ],
            THEME,
        )
    )
    story.append(Spacer(1, 5 * mm))

    # ---- Deductions ----
    story.append(_section_title("DEDUCTIONS"))
    story.append(Spacer(1, 2 * mm))
    d_rows = [
        [
            Paragraph(_esc(s.get("name", "")), BODY),
            "STATUTORY",
            _fmt_num(s.get("amount")),
        ]
        for s in bd.get("statutory", [])
    ] + [
        [
            Paragraph(_esc(d.get("name", "")), BODY),
            d.get("category", ""),
            _fmt_num(d.get("amount")),
        ]
        for d in bd.get("deductions", [])
    ]
    story.append(
        _report_table(
            ["ITEM", "TYPE", "AMOUNT"],
            d_rows or [["—", "", "0"]],
            [0.60, 0.20, 0.20],
            ["LEFT", "LEFT", "RIGHT"],
            [
                (
                    [
                        "TOTAL DEDUCTIONS",
                        "",
                        _fmt_num(slip.total_deductions),
                    ],
                    1,
                )
            ],
            THEME,
        )
    )
    story.append(Spacer(1, 5 * mm))

    story.append(
        _net_band(
            _fmt_num(slip.gross),
            _fmt_num(slip.total_deductions),
            _fmt_num(slip.net),
        )
    )

    buf = io.BytesIO()
    _themed_doc(
        buf,
        f"Payslip {slip.payslip_number}",
        THEME,
        "PAYSLIP",
        right={
            "big": slip.payslip_number,
            "pill": slip.run.get_status_display().upper(),
            "pill_color": THEME.deep,
        },
        foot="MY-ACCOUNTANT · Payroll payslip",
    ).build([NextPageTemplate("later"), *story])
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# Receipt-style documents — payment receipt + advance voucher rendered as an
# A5 paper slip: letterhead, dashed rules, dotted leader rows, rotated status
# stamp and a Code-128 barcode, matching the in-app receipt popup.
# ---------------------------------------------------------------------------

R_W, R_H = A5
R_MARGIN = 13 * mm
R_CW = R_W - 2 * R_MARGIN
DOT = colors.HexColor("#cbd5e1")
WARN = colors.HexColor("#e11d48")

_R_NAME = ParagraphStyle(
    "r_name", fontName="Helvetica-Bold", fontSize=12.5, leading=14,
    textColor=INK,
)
_R_SUB = ParagraphStyle(
    "r_sub", fontName="Helvetica", fontSize=6.3, leading=8,
    textColor=SLATE_LIGHT,
)
_R_TITLE = ParagraphStyle(
    "r_title", fontName="Helvetica-Bold", fontSize=15, leading=17,
    alignment=TA_CENTER, textColor=INK,
)
_R_DOCNO = ParagraphStyle(
    "r_docno", fontName="Courier-Bold", fontSize=8.5, leading=11,
    alignment=TA_CENTER, textColor=SLATE,
)
_R_LABEL = ParagraphStyle(
    "r_label", fontName="Helvetica-Bold", fontSize=6.3, leading=8.5,
    textColor=SLATE_LIGHT,
)
_R_VAL = ParagraphStyle(
    "r_val", fontName="Helvetica", fontSize=8.5, leading=10,
    textColor=SLATE, alignment=TA_RIGHT,
)
_R_VAL_B = ParagraphStyle(
    "r_valb", parent=_R_VAL, fontName="Helvetica-Bold", textColor=INK,
)
_R_MONO = ParagraphStyle("r_mono", parent=_R_VAL, fontName="Courier")
_R_WARN = ParagraphStyle("r_warn", parent=_R_VAL_B, textColor=WARN)
_R_EMP = ParagraphStyle(
    "r_emp", fontName="Helvetica-Bold", fontSize=12, leading=14, textColor=INK,
)
_R_EMP_SUB = ParagraphStyle(
    "r_empsub", parent=_R_VAL, fontSize=7.5, textColor=SLATE_LIGHT,
    alignment=TA_LEFT,
)
_R_TH = ParagraphStyle(
    "r_th", fontName="Helvetica-Bold", fontSize=6.3, leading=8,
    textColor=SLATE_LIGHT,
)
_R_TR = ParagraphStyle("r_thr", parent=_R_TH, alignment=TA_RIGHT)
_R_TD = ParagraphStyle(
    "r_td", fontName="Helvetica", fontSize=8.5, leading=10, textColor=INK,
)
_R_TA = ParagraphStyle(
    "r_ta", parent=_R_TD, fontName="Helvetica-Bold", alignment=TA_RIGHT,
)
_R_NOTE = ParagraphStyle(
    "r_note", fontName="Helvetica-Oblique", fontSize=7.5, leading=10,
    textColor=SLATE_LIGHT,
)
_R_FOOT = ParagraphStyle("r_foot", parent=_R_SUB, alignment=TA_CENTER)


def _rdash(sp=3.5):
    return HRFlowable(
        width="100%", thickness=0.8, color=DOT, dash=[2, 2.4],
        spaceBefore=sp * mm, spaceAfter=sp * mm, lineCap="round",
    )


def _rdouble(sp=3):
    return [
        HRFlowable(
            width="100%", thickness=1.6, color=INK,
            spaceBefore=sp * mm, spaceAfter=1,
        ),
        HRFlowable(
            width="100%", thickness=0.5, color=INK,
            spaceBefore=0, spaceAfter=3 * mm,
        ),
    ]


def _rrow(label, value, mono=False, strong=False, warn=False):
    """Dotted-leader row — `LABEL ............ value`."""
    style = (
        _R_WARN
        if warn
        else _R_MONO
        if mono
        else _R_VAL_B
        if strong
        else _R_VAL
    )
    return Table(
        [[Paragraph(_esc(label.upper()), _R_LABEL), "",
          Paragraph(_esc(value if value not in (None, "") else "—"), style)]],
        colWidths=[30 * mm, "*", 55 * mm],
        style=TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                ("LINEBELOW", (1, 0), (1, 0), 1.1, DOT, None, [0.6, 1.6]),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 1.4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1.4),
            ]
        ),
    )


def _rletterhead(mark, accent, blurb, company_name):
    tile = Table(
        [[Paragraph(
            f"<b>{_esc(mark)}</b>",
            ParagraphStyle(
                "r_mark", fontName="Helvetica-Bold", fontSize=7.5,
                textColor=colors.white, alignment=TA_CENTER, leading=10,
            ),
        )]],
        colWidths=[11 * mm],
        rowHeights=[11 * mm],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), accent),
                ("ROUNDEDCORNERS", [3, 3, 3, 3]),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ]
        ),
    )
    name = Table(
        [
            [Paragraph(_esc(company_name.upper()), _R_NAME)],
            [Paragraph(_esc(blurb), _R_SUB)],
        ],
        colWidths=[R_CW - 14 * mm],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ]
        ),
    )
    return Table(
        [[tile, name]],
        colWidths=[14 * mm, R_CW - 14 * mm],
        style=TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ]
        ),
    )


def _rstamp(text, color):
    """Rotated status stamp drawn top-right on the first page."""

    def deco(c, _doc):
        c.saveState()
        c.translate(R_W - R_MARGIN - 11 * mm, R_H - R_MARGIN - 21 * mm)
        c.rotate(-11)
        c.setFont("Helvetica-Bold", 9.5)
        tw = c.stringWidth(text, "Helvetica-Bold", 9.5)
        c.setStrokeColor(color)
        c.setFillColor(color)
        c.setLineWidth(1.3)
        c.roundRect(-tw / 2 - 6, -6.5, tw + 12, 15, 2.5, stroke=1, fill=0)
        c.drawCentredString(0, -1, text)
        c.restoreState()

    return deco


def _ritem_table(headers, row):
    return Table(
        [
            [
                Paragraph(headers[0], _R_TH),
                Paragraph(headers[1], _R_TH),
                Paragraph(headers[2], _R_TR),
            ],
            [
                Paragraph(_esc(row[0]), _R_TD),
                Paragraph(_esc(row[1] or "—"), _R_VAL),
                Paragraph(_esc(row[2]), _R_TA),
            ],
        ],
        colWidths=[0.55 * R_CW, 0.22 * R_CW, 0.23 * R_CW],
        style=TableStyle(
            [
                ("LINEABOVE", (0, 0), (-1, 0), 1, INK),
                ("LINEBELOW", (0, 0), (-1, 0), 1, INK),
                ("LINEBELOW", (0, 1), (-1, 1), 0.8, DOT, None, [2, 2.4]),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        ),
    )


def _receipt_doc(buf, doc_title, mark, accent, heading, doc_no, stamp,
                 stamp_color, blurb, body):
    """Assemble the A5 paper-slip document: letterhead, title, stamp, body,
    barcode + footer."""
    company = (company_profile().get("name") or "MY-ACCOUNTANT").upper()

    barcode = createBarcodeDrawing(
        "Code128", value=doc_no, barHeight=8 * mm, barWidth=0.45,
        humanReadable=False, quiet=True,
    )
    barcode.hAlign = "CENTER"

    story = [
        _rletterhead(mark, accent, blurb, company),
        _rdash(4),
        Paragraph(_esc(heading), _R_TITLE),
        Paragraph(_esc(doc_no), _R_DOCNO),
        _rdash(4),
        *body,
        Spacer(1, 7 * mm),
        barcode,
        Paragraph(_esc(doc_no), _R_DOCNO),
        Spacer(1, 3 * mm),
        Paragraph(
            _esc(
                f"Generated by {company} · "
                f"{timezone.localtime().strftime('%d %b %Y, %H:%M')}"
            ),
            _R_FOOT,
        ),
    ]

    def _blank(_c, _d):
        pass

    SimpleDocTemplate(
        buf,
        pagesize=A5,
        leftMargin=R_MARGIN,
        rightMargin=R_MARGIN,
        topMargin=R_MARGIN,
        bottomMargin=R_MARGIN,
        title=doc_title,
        author=company,
    ).build(story, onFirstPage=_rstamp(stamp, stamp_color),
            onLaterPages=_blank)
    buf.seek(0)
    return buf


def build_payment_receipt_pdf(payment):
    """Receipt for a PayrollPayment — salary disbursement to an employee.
    Details what was owed (payslip breakdown when the payment is tied to
    a slip), the deductions clawed back inside this payment, and what was
    actually handed over."""
    from decimal import Decimal

    from django.db.models import Sum

    from .models import DeductionEntry

    emp = payment.employee
    slip = payment.payslip
    indigo = colors.HexColor("#4f46e5")
    emerald = colors.HexColor("#059669")

    adv_recovery = payment.advance_recoveries.select_related(
        "advance"
    ).first()
    ded_entries = list(payment.deduction_recoveries.all())
    recovered = (adv_recovery.amount if adv_recovery else Decimal("0"))
    recovered += sum((e.amount for e in ded_entries), Decimal("0"))

    body = [
        _rrow("Paid on", _fmt_dtm(payment.paid_on)),
        _rrow("Method", METHOD_LABELS.get(payment.method, payment.method)),
        _rrow("Generated", _fmt_dtm(payment.created_at)),
        _rdash(),
        Paragraph("PAID TO", _R_LABEL),
        Spacer(1, 1 * mm),
        Paragraph(_esc(emp.full_name), _R_EMP),
        Paragraph(
            _esc(f"Staff {emp.login_code} · {emp.get_role_display()}"),
            _R_EMP_SUB,
        ),
        Spacer(1, 3 * mm),
        _rrow(
            "Received by",
            payment.paid_by.full_name if payment.paid_by else "—",
        ),
        _rrow(
            "Payslip", slip.payslip_number if slip else "Ad-hoc", mono=True
        ),
        _rrow("Period", slip.run.period_label if slip else "—"),
        _rdash(),
        Paragraph("PAYMENT", _R_LABEL),
        Spacer(1, 1 * mm),
        _ritem_table(
            ("DETAIL", "REF", "AMOUNT"),
            (
                f"Salary payment — {slip.run.period_label}"
                if slip
                else "Ad-hoc payment",
                payment.reference or "",
                _fmt_num(payment.amount),
            ),
        ),
        *_rdouble(),
    ]

    # What the slip owes — gross less its computed deductions, and how
    # much of that has been settled so far (this payment included).
    balance = None
    if slip:
        slip_adv = sum(
            (r.amount for r in slip.advance_recoveries.all()), Decimal("0")
        )
        other_ded = slip.total_deductions - slip_adv
        paid_total = sum(
            (p.amount for p in slip.payments.all()), Decimal("0")
        )
        manual_rec = sum(
            (
                r.amount
                for r in slip.advance_recoveries.filter(
                    payment__isnull=False
                )
            ),
            Decimal("0"),
        ) + (
            DeductionEntry.objects.filter(payment__payslip=slip).aggregate(
                s=Sum("amount")
            )["s"]
            or Decimal("0")
        )
        balance = slip.net - paid_total - manual_rec
        body.append(_rrow("Gross pay", _fmt_num(slip.gross)))
        if other_ded > 0:
            body.append(
                _rrow("Deductions", f"-{_fmt_num(other_ded)}", warn=True)
            )
        if slip_adv > 0:
            body.append(
                _rrow(
                    "Advance recovery", f"-{_fmt_num(slip_adv)}", warn=True
                )
            )
        body += [
            _rrow("Net pay", _fmt_num(slip.net), strong=True),
            _rrow("Paid to date", f"-{_fmt_num(paid_total)}"),
        ]

    # What this payment did — the amount handed over plus whatever was
    # clawed back inside it (advance installments, logged deductions).
    body.append(
        _rrow("This payment", f"KES {_fmt_num(payment.amount)}", strong=True)
    )
    if adv_recovery:
        body.append(
            _rrow(
                f"Advance · {adv_recovery.advance.advance_number}",
                f"-{_fmt_num(adv_recovery.amount)}",
                warn=True,
            )
        )
    for e in ded_entries:
        label = f"{e.kind} · {e.description}" if e.description else e.kind
        body.append(_rrow(label, f"-{_fmt_num(e.amount)}", warn=True))
    if recovered > 0:
        body.append(
            _rrow(
                "Total settled",
                f"KES {_fmt_num(payment.amount + recovered)}",
                strong=True,
            )
        )
    if slip:
        body.append(
            _rrow("Balance", _fmt_num(balance), warn=balance > 0)
        )

    if payment.notes:
        body += [Spacer(1, 2 * mm), Paragraph(_esc(payment.notes), _R_NOTE)]

    buf = io.BytesIO()
    return _receipt_doc(
        buf,
        f"Payment receipt {payment.receipt_number}",
        "PAY",
        indigo,
        "PAYMENT RECEIPT",
        payment.receipt_number,
        "PAID",
        emerald,
        "Payroll · Payments",
        body,
    )


def build_advance_voucher_pdf(advance):
    """Voucher for a SalaryAdvance — records money paid ahead of payroll
    and how it will be recovered."""
    emp = advance.employee
    amber = colors.HexColor("#d97706")
    stamp_colors = {
        "OUTSTANDING": amber,
        "RECOVERING": colors.HexColor("#4f46e5"),
        "RECOVERED": colors.HexColor("#059669"),
    }

    body = [
        _rrow("Issued on", _fmt_dtm(advance.issued_on)),
        _rrow("Method", METHOD_LABELS.get(advance.method, advance.method)),
        _rrow(
            "Monthly recovery",
            f"{_fmt_num(advance.monthly_recovery)} / month"
            if advance.monthly_recovery > 0
            else "Full balance",
        ),
        _rdash(),
        Paragraph("ADVANCED TO", _R_LABEL),
        Spacer(1, 1 * mm),
        Paragraph(_esc(emp.full_name), _R_EMP),
        Paragraph(
            _esc(f"Staff {emp.login_code} · {emp.get_role_display()}"),
            _R_EMP_SUB,
        ),
        Spacer(1, 3 * mm),
        _rrow(
            "Issued by",
            advance.issued_by.full_name if advance.issued_by else "—",
        ),
        _rrow("Reference", advance.reference or "—", mono=True),
        _rdash(),
        Paragraph("ADVANCE", _R_LABEL),
        Spacer(1, 1 * mm),
        _ritem_table(
            ("REASON", "REF", "AMOUNT"),
            (
                advance.reason or "Salary advance",
                advance.reference or "",
                _fmt_num(advance.amount),
            ),
        ),
        *_rdouble(),
        _rrow("Advance", _fmt_num(advance.amount)),
        _rrow("Recovered", _fmt_num(advance.recovered)),
        _rrow(
            "Outstanding",
            _fmt_num(advance.outstanding),
            strong=True,
            warn=advance.outstanding > 0.004,
        ),
    ]

    buf = io.BytesIO()
    return _receipt_doc(
        buf,
        f"Advance voucher {advance.advance_number}",
        "ADV",
        amber,
        "SALARY ADVANCE",
        advance.advance_number,
        advance.status,
        stamp_colors.get(advance.status, amber),
        "Payroll · Advances",
        body,
    )
