import { fileURLToPath } from "node:url";
import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const lint = (file: string) =>
  stylelint.lint({ files: [fileURLToPath(new URL(file, import.meta.url))], configBasedir: root, cwd: root });

describe("Stylelint token-only rule", () => {
  it("rejects a raw colour, a pixel length and a literal font", async () => {
    const result = await lint("./fixtures/raw-values.css");
    const rules = result.results[0]?.warnings.map((w) => w.rule) ?? [];
    expect(result.errored).toBe(true);
    expect(rules).toContain("color-no-hex");
    expect(rules).toContain("unit-disallowed-list");
    expect(rules).toContain("scale-unlimited/declaration-strict-value");
  });

  it("accepts component CSS that only uses tokens", async () => {
    const result = await lint("./fixtures/tokens.css");
    expect(result.results[0]?.warnings).toEqual([]);
    expect(result.errored).toBe(false);
  });
});
