import { describe, expect, it } from "vitest";
import {
  cellValueToText,
  mapRawRows,
  normalizeHeaderLabel,
  normalizeMobile,
  parseCsv,
  resolveHeaderColumns,
  validateImportRows,
  type ImportField,
} from "../src/lib/customerImport.js";

describe("header matching", () => {
  it("normalises case, trims and collapses spaces", () => {
    expect(normalizeHeaderLabel("  Customer   NAME \t")).toBe("customer name");
  });

  it("maps aliases and ignores unknown columns", () => {
    const resolved = resolveHeaderColumns([
      "  CUSTOMER   NAME ",
      "Billing  Address",
      "GST No",
      "PAN Number",
      "E-Mail",
      "Mobile No",
      "Notes",
    ]);
    expect(resolved.missing).toEqual([]);
    expect(resolved.columns).toEqual({
      name: 0,
      billingAddress: 1,
      gstin: 2,
      pan: 3,
      email: 4,
      mobile: 5,
    });
  });

  it("reports missing required columns", () => {
    const resolved = resolveHeaderColumns(["Name", "Email"]);
    expect(resolved.missing).toEqual(["Address", "Contact"]);
  });
});

describe("cell coercion", () => {
  it("keeps a numeric 10-digit mobile as plain digits", () => {
    expect(cellValueToText(9812345670)).toBe("9812345670");
    expect(cellValueToText("  9812345670  ")).toBe("9812345670");
  });

  it("extracts text from rich text, formula results and hyperlinks", () => {
    expect(
      cellValueToText({
        richText: [{ text: "Acme " }, { text: "Tools" }],
      }),
    ).toBe("Acme Tools");
    expect(cellValueToText({ formula: "1+1", result: "2" })).toBe("2");
    expect(cellValueToText({ formula: "A1", result: 9812345670 })).toBe("9812345670");
    expect(cellValueToText({ text: "Click here", hyperlink: "https://example.test" })).toBe(
      "Click here",
    );
    expect(cellValueToText(null)).toBe("");
  });
});

describe("CSV parser", () => {
  it("handles BOM, CRLF, quoted commas, escaped quotes and newlines", () => {
    const csv =
      '\uFEFFName,Address\r\n"Acme, ""Steel"" Works","Line1\r\nLine2, Block"\r\n"Only one",\r\n';
    expect(parseCsv(csv)).toEqual([
      ["Name", "Address"],
      ["Acme, \"Steel\" Works", "Line1\r\nLine2, Block"],
      ["Only one", ""],
    ]);
  });

  it("handles LF only and trailing newline without adding a blank row", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("mobile normalisation", () => {
  it("strips spaces, dashes, parentheses, dots and plus", () => {
    expect(normalizeMobile("+91 (98123)-456.70")).toBe("919812345670");
  });
});

function rowCells(overrides: Partial<Record<ImportField, string>> = {}) {
  return {
    name: "Acme Tools",
    billingAddress: "12 Industrial Area, Faridabad",
    gstin: "06ABCDE1234F1Z5",
    pan: "ABCDE1234F",
    email: "sales@acme.test",
    mobile: "9812345670",
    ...overrides,
  };
}

describe("row validation", () => {
  it("validates required fields, email and lengths with API field names", () => {
    const [row] = validateImportRows([
      {
        row: 2,
        cells: rowCells({
          name: "",
          billingAddress: "",
          mobile: "abc",
          email: "not-an-email",
          gstin: "x".repeat(21),
          pan: "y".repeat(21),
        }),
      },
    ]);
    expect(row!.errors).toEqual({
      name: "Name is required",
      billingAddress: "Address is required",
      mobile: "Contact must be 3-20 digits",
      email: "Invalid email",
      gstin: "GSTIN must be at most 20 characters",
      pan: "PAN must be at most 20 characters",
    });
    expect(row!.errors.name).toBeTruthy();
  });

  it("flags later duplicate mobiles with the first row number", () => {
    const rows = validateImportRows([
      { row: 2, cells: rowCells({ mobile: "98123-45670" }) },
      { row: 3, cells: rowCells({ name: "Other", mobile: "(98123) 456.70" }) },
      { row: 4, cells: rowCells({ name: "Third", mobile: "9812345670" }) },
    ]);
    expect(Object.keys(rows[0]!.errors)).toEqual([]);
    expect(rows[1]!.errors.mobile).toBe("Duplicate mobile in file (row 2)");
    expect(rows[2]!.errors.mobile).toBe("Duplicate mobile in file (row 2)");
  });

  it("maps rows to canonical fields and skips fully blank rows", () => {
    const { columns } = resolveHeaderColumns([
      "Name",
      "Address",
      "GSTIN",
      "PAN",
      "Email",
      "Contact",
    ]);
    const mapped = mapRawRows(columns, [
      { row: 2, cells: [" Acme ", "Addr", "", "", "", "9812345670"] },
      { row: 3, cells: ["", "", "", "", "", ""] },
    ]);
    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toEqual({
      row: 2,
      cells: rowCells({ name: "Acme", billingAddress: "Addr", gstin: "", pan: "", email: "" }),
    });
  });
});
