import { describe, expect, it } from "vitest";
import { encodePng } from "./pdf-images";

describe("encodePng", () => {
  it("writes a PNG with the right header and size", async () => {
    const px = new Uint8Array(4 * 3 * 3).fill(200);
    const r = await encodePng(4, 3, px);
    expect(r).not.toBeNull();
    expect([...r!.png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(r!.width).toBe(4); expect(r!.height).toBe(3);
  });
  it("refuses data whose length matches no pixel layout", async () => {
    expect(await encodePng(4, 3, new Uint8Array(5))).toBeNull();
  });
});
