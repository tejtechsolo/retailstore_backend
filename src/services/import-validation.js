const normalize = (v) => (typeof v === "string" ? v.trim().toUpperCase() : "");
export function validateImport(rows, existingSkus = [], mode = "create") {
  if (
    !Array.isArray(rows) ||
    rows.length > 5000 ||
    !["create", "update"].includes(mode)
  )
    throw new Error("Invalid import");
  const existing = new Set(existingSkus.map(normalize)),
    seen = new Set(),
    valid = [],
    errors = [];
  rows.forEach((row, i) => {
    const sku = normalize(row?.sku),
      issues = [];
    if (!sku || sku.length > 80) issues.push("Invalid SKU");
    if (seen.has(sku)) issues.push("Duplicate SKU in file");
    seen.add(sku);
    if (mode === "create" && existing.has(sku))
      issues.push("SKU already exists");
    if (mode === "update" && !existing.has(sku))
      issues.push("SKU does not exist");
    if (
      typeof row?.name !== "string" ||
      !row.name.trim() ||
      row.name.trim().length > 200
    )
      issues.push("Invalid name");
    for (const field of [
      "purchasePaise",
      "retailPaise",
      "wholesalePaise",
      "stock",
    ])
      if (!Number.isSafeInteger(row?.[field]) || row[field] < 0)
        issues.push("Invalid " + field);
    if (issues.length) errors.push({ row: i + 2, sku, issues });
    else
      valid.push({
        sku,
        name: row.name.trim(),
        purchasePaise: row.purchasePaise,
        retailPaise: row.retailPaise,
        wholesalePaise: row.wholesalePaise,
        stock: row.stock,
      });
  });
  return { valid, errors, canImport: errors.length === 0 && valid.length > 0 };
}
