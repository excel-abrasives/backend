import { ulid } from "ulid";

/** Generate a fresh ULID (CHAR(26)) primary key. Never reused. */
export function newId(): string {
  return ulid();
}
