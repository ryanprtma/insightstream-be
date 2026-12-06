import { describe, it, expect } from "vitest";
import { SqlGuardrailValidator } from "../src/infrastructure/security/SqlGuardrailValidator";

describe("SqlGuardrailValidator", () => {
  const validator = new SqlGuardrailValidator();

  it("accepts a valid SELECT on whitelisted tables/columns", () => {
    const result = validator.validate("SELECT name, brand, price FROM products WHERE category = 'skincare' AND price < 100000");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.safeSql.toLowerCase()).toContain("select");
      expect(result.safeSql.toLowerCase()).toContain("limit 100");
    }
  });

  it("accepts a valid SELECT with JOIN across whitelisted tables", () => {
    const result = validator.validate(
      "SELECT p.name, p.brand FROM products p JOIN audiences a ON p.target_audience_id = a.id WHERE a.name = 'Gen Z'",
    );
    expect(result.ok).toBe(true);
  });

  it("rejects INSERT statements", () => {
    const result = validator.validate("INSERT INTO products (name, price) VALUES ('Hack', 1)");
    expect(result.ok).toBe(false);
  });

  it("rejects DELETE statements", () => {
    const result = validator.validate("DELETE FROM products WHERE id = 1");
    expect(result.ok).toBe(false);
  });

  it("rejects DROP TABLE statements", () => {
    const result = validator.validate("DROP TABLE products");
    expect(result.ok).toBe(false);
  });

  it("rejects multi-statement input", () => {
    const result = validator.validate("SELECT * FROM products; DROP TABLE products;");
    expect(result.ok).toBe(false);
  });

  it("rejects queries referencing a non-whitelisted table", () => {
    const result = validator.validate("SELECT * FROM users");
    expect(result.ok).toBe(false);
  });

  it("rejects queries referencing a non-whitelisted column", () => {
    const result = validator.validate("SELECT password FROM products");
    expect(result.ok).toBe(false);
  });

  it("injects LIMIT 100 when missing", () => {
    const result = validator.validate("SELECT name FROM campaigns ORDER BY budget DESC");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.safeSql.toLowerCase()).toMatch(/limit 100/);
    }
  });

  it("caps LIMIT at 100 when it exceeds the maximum", () => {
    const result = validator.validate("SELECT name FROM campaigns LIMIT 5000");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.safeSql.toLowerCase()).toMatch(/limit 100/);
      expect(result.safeSql.toLowerCase()).not.toMatch(/limit 5000/);
    }
  });

  it("preserves a LIMIT that is already within bounds", () => {
    const result = validator.validate("SELECT name, budget FROM campaigns ORDER BY budget DESC LIMIT 5");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.safeSql.toLowerCase()).toMatch(/limit 5\b/);
    }
  });

  it("rejects PRAGMA statements", () => {
    const result = validator.validate("PRAGMA table_info(products)");
    expect(result.ok).toBe(false);
  });

  it("accepts an aggregate query whose ORDER BY references a SELECT alias", () => {
    const result = validator.validate(
      "SELECT c.name, SUM(pm.conversions) AS total_conversions FROM campaigns c JOIN performance_metrics pm ON pm.campaign_id = c.id GROUP BY c.id ORDER BY total_conversions DESC LIMIT 5",
    );
    expect(result.ok).toBe(true);
  });
});
