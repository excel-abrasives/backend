import PDFDocument from "pdfkit";
import { Prisma } from "@prisma/client";
import { formatMoney } from "../lib/money.js";

export interface PdfCompany {
  name?: string | null;
  legalName?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
}

export interface PdfCustomer {
  name: string;
  contactPerson?: string | null;
  mobile?: string | null;
  email?: string | null;
  billingAddress?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
}

export interface PdfProforma {
  piNo: string | null;
  fiscalYear: string | null;
  revisionNo: number;
  issuedAt: Date | string | null;
  dispatchRule: string;
  requiredAdvancePct: Prisma.Decimal | string | number | null;
  subtotal: Prisma.Decimal | string | number;
  discountTotal: Prisma.Decimal | string | number;
  taxTotal: Prisma.Decimal | string | number;
  total: Prisma.Decimal | string | number;
  notes: string | null;
  terms: string | null;
}

export interface PdfItem {
  itemName: string;
  spec: unknown;
  qty: Prisma.Decimal | string | number;
  unit: string;
  rate: Prisma.Decimal | string | number;
  taxPct: Prisma.Decimal | string | number;
  lineTotal: Prisma.Decimal | string | number;
}

export interface GeneratePdfInput {
  company: PdfCompany;
  customer: PdfCustomer;
  proforma: PdfProforma;
  items: PdfItem[];
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function formatQty(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toFixed(3);
}

function formatIstDate(value: Date | string | null): string {
  if (value === null) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const month = MONTHS[ist.getUTCMonth()] ?? "";
  const year = ist.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

function specPairs(spec: unknown): string[] {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) return [];
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(spec as Record<string, unknown>)) {
    if (value === null || value === undefined) continue;
    let rendered: string;
    if (typeof value === "string") rendered = value;
    else if (typeof value === "number" || typeof value === "boolean") rendered = String(value);
    else rendered = JSON.stringify(value);
    if (rendered.trim() === "") continue;
    pairs.push(`${key}: ${rendered}`);
  }
  return pairs;
}

/**
 * Generate the Proforma Invoice PDF (placeholder template pending client sample Q-12).
 * Built-in Helvetica only — no font files, no network. Never throws on empty optional fields.
 */
export function generateProformaPdf(input: GeneratePdfInput): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const { company, customer, proforma, items } = input;
      const left = 40;
      const right = doc.page.width - 40;
      const contentWidth = right - left;
      const bottomLimit = doc.page.height - 70;

      // ---------------------------------------------------------------- header
      const companyName = text(company.name) || text(company.legalName) || "Excel Abrasives";
      doc.font("Helvetica-Bold").fontSize(16).fillColor("#111111").text(companyName, left, 40, {
        width: contentWidth,
        align: "right",
      });

      doc.font("Helvetica").fontSize(9).fillColor("#333333");
      const companyLines: string[] = [];
      const legalName = text(company.legalName);
      if (legalName && legalName !== companyName) companyLines.push(legalName);
      const address = text(company.address);
      if (address) companyLines.push(address);
      const contactParts = [text(company.phone), text(company.email)].filter(Boolean);
      if (contactParts.length > 0) companyLines.push(contactParts.join(" · "));
      const companyGstin = text(company.gstin);
      if (companyGstin) companyLines.push(`GSTIN: ${companyGstin}`);
      for (const line of companyLines) {
        doc.text(line, left, doc.y, { width: contentWidth, align: "right" });
      }

      doc.moveDown(1);
      doc.font("Helvetica-Bold").fontSize(18).fillColor("#111111").text("PROFORMA INVOICE", left, doc.y, {
        width: contentWidth,
        align: "left",
      });
      doc.moveDown(0.5);

      // PI meta line
      const metaParts: string[] = [];
      if (proforma.piNo) metaParts.push(`PI No: ${proforma.piNo}`);
      const issued = formatIstDate(proforma.issuedAt);
      if (issued) metaParts.push(`Date: ${issued}`);
      if (proforma.revisionNo > 0) metaParts.push(`Revision ${proforma.revisionNo}`);
      if (metaParts.length > 0) {
        doc.font("Helvetica").fontSize(10).fillColor("#111111").text(metaParts.join("   |   "), left, doc.y, {
          width: contentWidth,
        });
      }
      doc.moveDown(1);

      // ---------------------------------------------------------------- customer
      doc.font("Helvetica-Bold").fontSize(10).text("Bill To", left, doc.y);
      doc.font("Helvetica").fontSize(10);
      const customerLines: string[] = [text(customer.name)];
      const contactPerson = text(customer.contactPerson);
      if (contactPerson) customerLines.push(`Contact: ${contactPerson}`);
      const billingAddress = text(customer.billingAddress);
      if (billingAddress) customerLines.push(billingAddress);
      const customerContact = [text(customer.mobile), text(customer.email)].filter(Boolean);
      if (customerContact.length > 0) customerLines.push(customerContact.join(" · "));
      const customerGstin = text(customer.gstin);
      if (customerGstin) customerLines.push(`GSTIN: ${customerGstin}`);
      const stateCode = text(customer.stateCode);
      if (stateCode) customerLines.push(`State Code: ${stateCode}`);
      for (const line of customerLines) {
        doc.text(line, left, doc.y, { width: contentWidth });
      }
      doc.moveDown(1);

      // ---------------------------------------------------------------- items table
      const colNum = 22;
      const colDesc = 243;
      const colQty = 65;
      const colRate = 85;
      const colAmount = contentWidth - colNum - colDesc - colQty - colRate;
      const xNum = left;
      const xDesc = xNum + colNum;
      const xQty = xDesc + colDesc;
      const xRate = xQty + colQty;
      const xAmount = xRate + colRate;

      const drawTableHeader = () => {
        const headerY = doc.y;
        doc.save().rect(left, headerY, contentWidth, 20).fill("#f0f0f0").restore();
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#111111");
        doc.text("#", xNum + 4, headerY + 6, { width: colNum - 8 });
        doc.text("Description", xDesc + 4, headerY + 6, { width: colDesc - 8 });
        doc.text("Qty", xQty + 4, headerY + 6, { width: colQty - 8 });
        doc.text("Rate", xRate + 4, headerY + 6, { width: colRate - 8, align: "right" });
        doc.text("Amount", xAmount + 4, headerY + 6, { width: colAmount - 8, align: "right" });
        doc.y = headerY + 20;
      };

      drawTableHeader();

      items.forEach((item, index) => {
        const name = text(item.itemName) || `Item ${index + 1}`;
        const specs = specPairs(item.spec);
        doc.font("Helvetica-Bold").fontSize(9);
        const nameHeight = doc.heightOfString(name, { width: colDesc - 8 });
        let specHeight = 0;
        const specLineHeight = 11;
        specHeight = specs.length * specLineHeight;
        const rowHeight = Math.max(20, 8 + nameHeight + specHeight);

        if (doc.y + rowHeight > bottomLimit) {
          doc.addPage();
          doc.y = 40;
          drawTableHeader();
        }

        const rowY = doc.y;
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#111111");
        doc.text(String(index + 1), xNum + 4, rowY + 4, { width: colNum - 8 });
        doc.text(name, xDesc + 4, rowY + 4, { width: colDesc - 8 });

        doc.font("Helvetica").fontSize(8).fillColor("#555555");
        for (let i = 0; i < specs.length; i += 1) {
          doc.text(specs[i]!, xDesc + 4, rowY + 4 + nameHeight + i * specLineHeight, {
            width: colDesc - 8,
            lineBreak: false,
          });
        }

        doc.font("Helvetica").fontSize(9).fillColor("#111111");
        doc.text(`${formatQty(item.qty)} ${text(item.unit)}`.trim(), xQty + 4, rowY + 4, {
          width: colQty - 8,
        });
        doc.text(formatMoney(item.rate), xRate + 4, rowY + 4, {
          width: colRate - 8,
          align: "right",
        });
        doc.text(formatMoney(item.lineTotal), xAmount + 4, rowY + 4, {
          width: colAmount - 8,
          align: "right",
        });

        doc
          .save()
          .strokeColor("#dddddd")
          .lineWidth(0.5)
          .moveTo(left, rowY + rowHeight)
          .lineTo(right, rowY + rowHeight)
          .stroke()
          .restore();
        doc.y = rowY + rowHeight;
      });

      doc.moveDown(0.75);

      // ---------------------------------------------------------------- totals
      const totalsHeight = 72;
      if (doc.y + totalsHeight > bottomLimit) {
        doc.addPage();
        doc.y = 40;
      }
      const totalsLabelX = right - 230;
      const totalsValueX = right - 110;
      const totalsLabelW = 120;
      const totalsValueW = 110;
      const drawTotalRow = (label: string, value: string, bold = false) => {
        const y = doc.y;
        doc
          .font(bold ? "Helvetica-Bold" : "Helvetica")
          .fontSize(bold ? 11 : 10)
          .fillColor("#111111");
        doc.text(label, totalsLabelX, y, { width: totalsLabelW });
        doc.text(value, totalsValueX, y, { width: totalsValueW, align: "right" });
        doc.y = y + (bold ? 18 : 15);
      };

      drawTotalRow("Subtotal", `Rs. ${formatMoney(proforma.subtotal)}`);
      if (new Prisma.Decimal(proforma.discountTotal).gt(0)) {
        drawTotalRow("Discount", `Rs. ${formatMoney(proforma.discountTotal)}`);
      }
      drawTotalRow("Tax", `Rs. ${formatMoney(proforma.taxTotal)}`);
      drawTotalRow("Total", `Rs. ${formatMoney(proforma.total)}`, true);

      doc.moveDown(0.75);

      // ---------------------------------------------------------------- notes / terms
      const notes = text(proforma.notes);
      if (notes) {
        if (doc.y + 40 > bottomLimit) {
          doc.addPage();
          doc.y = 40;
        }
        doc.font("Helvetica-Bold").fontSize(10).fillColor("#111111").text("Notes", left, doc.y);
        doc.font("Helvetica").fontSize(9).fillColor("#333333").text(notes, left, doc.y, {
          width: contentWidth,
        });
        doc.moveDown(0.75);
      }
      const terms = text(proforma.terms);
      if (terms) {
        if (doc.y + 40 > bottomLimit) {
          doc.addPage();
          doc.y = 40;
        }
        doc.font("Helvetica-Bold").fontSize(10).fillColor("#111111").text("Terms & Conditions", left, doc.y);
        doc.font("Helvetica").fontSize(9).fillColor("#333333").text(terms, left, doc.y, {
          width: contentWidth,
        });
        doc.moveDown(0.75);
      }

      // ---------------------------------------------------------------- signature
      if (doc.y + 70 > bottomLimit) {
        doc.addPage();
        doc.y = 40;
      }
      doc.moveDown(1);
      const signatureY = doc.y;
      doc.font("Helvetica").fontSize(10).fillColor("#111111").text(`For ${companyName}`, right - 220, signatureY, {
        width: 220,
      });
      doc.text("Authorised Signatory", right - 220, signatureY + 44, { width: 220 });

      // ---------------------------------------------------------------- footers
      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i += 1) {
        doc.switchToPage(range.start + i);
        const bottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        const footerY = doc.page.height - 28;
        doc.font("Helvetica").fontSize(8).fillColor("#666666");
        doc.text(`Page ${i + 1} of ${range.count}`, left, footerY, {
          width: contentWidth,
          align: "right",
          lineBreak: false,
        });
        doc.page.margins.bottom = bottomMargin;
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
