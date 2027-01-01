/** Strip formatting characters from a customer mobile number; digits-only result. */
export function normalizeMobile(raw: string): string {
  return raw.trim().replace(/[\s\-().+]/g, "");
}

export function isValidMobile(normalized: string): boolean {
  return /^\d{3,20}$/.test(normalized);
}

/**
 * Digits-only phone for matching user phones and import contacts.
 * India: strip leading 91 from 12-digit numbers and leading 0 from 11-digit numbers.
 */
export function normalizePhoneForMatch(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}
