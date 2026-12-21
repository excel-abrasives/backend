import QRCode from "qrcode";

export interface UpiUriInput {
  upiVpa: string;
  payeeName: string;
  amountDue: string;
  piNo: string;
  upiNoteTemplate?: string | null;
}

/**
 * Build the UPI intent URI for the exact amount due.
 * Returns null when no UPI VPA is configured (honest: nothing to pay to).
 */
export function buildUpiUri(input: UpiUriInput): string | null {
  const vpa = input.upiVpa.trim();
  if (vpa === "") return null;

  const template = (input.upiNoteTemplate ?? "").trim();
  const note = template !== "" ? template.replaceAll("{piNo}", input.piNo) : input.piNo;
  return (
    `upi://pay?pa=${encodeURIComponent(vpa)}` +
    `&pn=${encodeURIComponent(input.payeeName)}` +
    `&am=${input.amountDue}` +
    `&cu=INR` +
    `&tn=${encodeURIComponent(note)}`
  );
}

export function generateQrDataUrl(upiUri: string): Promise<string> {
  return QRCode.toDataURL(upiUri, {
    type: "image/png",
    errorCorrectionLevel: "M",
    margin: 1,
    width: 240,
  });
}

export function generateQrPngBuffer(upiUri: string): Promise<Buffer> {
  return QRCode.toBuffer(upiUri, {
    type: "png",
    errorCorrectionLevel: "M",
    margin: 1,
    width: 320,
  });
}
