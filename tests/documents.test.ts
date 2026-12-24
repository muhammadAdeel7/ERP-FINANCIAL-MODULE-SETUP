import { describe, expect, it } from "vitest";
import { amountInWords } from "@/domain/documents";
import { canOpen } from "@/lib/responsibilities";

describe("documents", () => {
  it("writes amounts in words", () => {
    expect(amountInWords("0")).toBe("Rupees zero only");
    expect(amountInWords("1250")).toBe("Rupees one thousand two hundred fifty only");
    expect(amountInWords("294990.50")).toBe("Rupees two hundred ninety-four thousand nine hundred ninety and paisa 50 only");
    expect(amountInWords("15620000")).toBe("Rupees fifteen million six hundred twenty thousand only");
  });
  it("lets only the owning module print a document", () => {
    expect(canOpen("/print/invoice/1", ["AR_MGR"], "accountant")).toBe(true);
    expect(canOpen("/print/invoice/1", ["AP_MGR"], "accountant")).toBe(false);
    expect(canOpen("/print/payment/1", ["AP_MGR"], "accountant")).toBe(true);
    expect(canOpen("/print/wht-certificate/1", ["AR_MGR"], "accountant")).toBe(false);
    expect(canOpen("/print/nonsense/1", ["GL_SUPER"], "admin")).toBe(false);
    expect(canOpen("/documents", ["AP_MGR"], "accountant")).toBe(true);
  });
});
