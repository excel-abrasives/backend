export declare const PORTAL_REPO: string;
export declare const MAX_ARCHIVE_BYTES: number;
export declare function validateTarPaths(entries: string | readonly string[]): void;
export declare function validateTarTypeLines(lines: string | readonly string[]): void;
export declare function validateTarListing(
  paths: string | readonly string[],
  typeLines?: string | readonly string[],
): void;
export declare function archiveUrlForRef(ref: string): string;
export declare function fetchWithRetry(
  url: string,
  options?: {
    fetchImpl?: (url: string, init?: { redirect?: string }) => Promise<Response>;
    attempts?: number;
    baseDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<Response>;
export declare function main(): Promise<void>;
