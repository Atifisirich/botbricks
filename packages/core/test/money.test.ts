import { describe, expect, it } from "vitest";
import { formatIndianNumber, formatInr } from "../src/money";

describe("formatInr", () => {
  it("groups the Indian way and stays exact", () => {
    expect(formatInr(0)).toBe("₹0.00");
    expect(formatInr(5)).toBe("₹0.05");
    expect(formatInr(123456)).toBe("₹1,234.56");
    expect(formatInr(123456789)).toBe("₹12,34,567.89");
    expect(formatInr(1000000000000)).toBe("₹10,00,00,00,000.00");
    expect(formatInr(-50000)).toBe("-₹500.00");
    expect(formatInr("700")).toBe("₹7.00");
    expect(formatInr(123456789, false)).toBe("12,34,567.89");
    expect(formatInr(900719925474099312n)).toBe("₹9,00,71,99,25,47,40,993.12");
  });
  it("formats counts", () => {
    expect(formatIndianNumber(1234567)).toBe("12,34,567");
    expect(formatIndianNumber(999)).toBe("999");
    expect(formatIndianNumber(-100000)).toBe("-1,00,000");
  });
});
