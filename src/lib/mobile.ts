/** Strip formatting characters from a customer mobile number; digits-only result. */
export function normalizeMobile(raw: string): string {
  return raw.trim().replace(/[\s\-().+]/g, "");
}

export function isValidMobile(normalized: string): boolean {
  return /^\d{3,20}$/.test(normalized);
}
