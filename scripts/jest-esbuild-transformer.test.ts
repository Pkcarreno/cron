import transformer from "./jest-esbuild-transformer.cjs";

describe("jest-esbuild-transformer", () => {
  it("strips TypeScript types and compiles ESM syntax to CommonJS", () => {
    const source = `
      export const add = (left: number, right: number): number => left + right;
    `;
    const result = transformer.process(source, "/repo/math.ts");

    expect(result.code).toContain("add");
    expect(result.code).toContain("exports");
    expect(result.code).not.toContain(": number");
    expect(result.code).toContain("//# sourceMappingURL=data:");
  });

  it("replaces import.meta.filename and import.meta.dirname with CommonJS globals", () => {
    const source = `
      export const metaFile = import.meta.filename;
      export const metaDir = import.meta.dirname;
    `;
    const result = transformer.process(source, "/repo/script.ts");

    expect(result.code).toContain("__filename");
    expect(result.code).toContain("__dirname");
    expect(result.code).not.toContain("import.meta.filename");
    expect(result.code).not.toContain("import.meta.dirname");
  });

  it("transforms JSX files using the automatic runtime", () => {
    const source = `
      export const Greeting = () => <main>hello</main>;
    `;
    const result = transformer.process(source, "/repo/greeting.tsx");

    expect(result.code).toContain("react/jsx-runtime");
    expect(result.code).toContain("Greeting");
  });

  it("computes deterministic cache keys that invalidate when source or path changes", () => {
    const baseKey = transformer.getCacheKey("const value = 1;", "/repo/a.ts");
    const identicalKey = transformer.getCacheKey(
      "const value = 1;",
      "/repo/a.ts"
    );
    const changedSourceKey = transformer.getCacheKey(
      "const value = 2;",
      "/repo/a.ts"
    );
    const changedPathKey = transformer.getCacheKey(
      "const value = 1;",
      "/repo/b.ts"
    );

    expect(baseKey).toBe(identicalKey);
    expect(changedSourceKey).not.toBe(baseKey);
    expect(changedPathKey).not.toBe(baseKey);
  });
});
