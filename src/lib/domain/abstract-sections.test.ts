import { describe, expect, it } from "vitest";
import { splitAbstract } from "./abstract-sections";

describe("splitAbstract", () => {
  it("splits a structured abstract into labelled sections", () => {
    const s = splitAbstract("Background. PCOS is common. It is costly. Aim. To review the evidence. Methods. Narrative review. Findings. The MD helps. Conclusion. It is safe.");
    expect(s.map((x) => x.label)).toEqual(["Background", "Aim", "Methods", "Findings", "Conclusion"]);
    expect(s[0]!.text).toBe("PCOS is common. It is costly.");
    expect(s[4]!.text).toBe("It is safe.");
  });
  it("handles line breaks and colons", () => {
    const s = splitAbstract("BACKGROUND: one.\nMETHODS: two.\nRESULTS: three.");
    expect(s.map((x) => x.label)).toEqual(["Background", "Methods", "Results"]);
  });
  it("keeps a plain abstract whole", () => {
    expect(splitAbstract("We study X. Results were good.")).toEqual([{ label: null, text: "We study X. Results were good." }]);
  });
  it("does not treat one stray label as a structure", () => {
    expect(splitAbstract("Background. only one label here.")).toEqual([{ label: null, text: "Background. only one label here." }]);
  });
  it("returns nothing for empty input", () => { expect(splitAbstract("  ")).toEqual([]); });
  it("never loses text", () => {
    const t = "Background. a. Methods. b. Conclusion. c.";
    expect(splitAbstract(t).map((x) => x.text).join(" ")).toBe("a. b. c.");
  });
});
