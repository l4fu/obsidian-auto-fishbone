import {
  DEFAULT_SETTINGS,
  LAYOUT_VERSION,
  anchorPoint,
  createDefaultGroup,
  createDefaultRequest,
  emptyLayout,
  matchesAutoOpenSuffix,
  normalizeLayout,
  type FishboneData,
  type LayoutNode,
} from "../../src/model/types";
import { makeData } from "../fixtures/data";

describe("model helpers", () => {
  it("matches the auto-open suffix case-insensitively", () => {
    expect(matchesAutoOpenSuffix("AI发展史-fishidone.md", "fishidone.md")).toBe(true);
    expect(matchesAutoOpenSuffix("FISHIDONE.MD", "fishidone.md")).toBe(true);
    expect(matchesAutoOpenSuffix("notes.md", "fishidone.md")).toBe(false);
    expect(matchesAutoOpenSuffix("fishidone.md", "")).toBe(false);
  });

  it("creates a request from the plugin settings", () => {
    const request = createDefaultRequest("AI 史", DEFAULT_SETTINGS);
    expect(request.topic).toBe("AI 史");
    expect(request.mainAxis.logic).toBe("or");
    expect(request.subAxes).toEqual([]);
    expect(request.options.maxNotesPerAxis).toBe(40);
    expect(request.options.shape).toBe(DEFAULT_SETTINGS.shape);
  });

  it("alternates sub-axis sides", () => {
    expect(createDefaultGroup("A", 0).side).toBe("up");
    expect(createDefaultGroup("B", 1).side).toBe("down");
  });

  it("normalizes a legacy layout and drops stale coordinates", () => {
    const data: FishboneData = makeData();
    data.layout = { positions: { i1: { x: 7, y: 9 } }, texts: {}, hidden: [] };
    normalizeLayout(data);
    expect(data.layout.layoutVersion).toBe(LAYOUT_VERSION);
    expect(data.layout.positions).toEqual({});
    expect(data.layout.deletedCards).toEqual([]);
    expect(data.layout.customElements).toEqual([]);
    expect(data.layout.sizes).toEqual({});
    expect(data.layout.cardStyles).toEqual({});
  });

  it("keeps fresh layout coordinates", () => {
    const data: FishboneData = makeData();
    data.layout = emptyLayout();
    data.layout.positions = { i1: { x: 7, y: 9 } };
    normalizeLayout(data);
    expect(data.layout.positions).toEqual({ i1: { x: 7, y: 9 } });
  });

  it("resolves anchor points on each edge", () => {
    const node: LayoutNode = { id: "n", x: 10, y: 20, w: 100, h: 40, kind: "item", label: "" };
    expect(anchorPoint(node, "left")).toEqual({ x: 10, y: 40 });
    expect(anchorPoint(node, "right")).toEqual({ x: 110, y: 40 });
    expect(anchorPoint(node, "top")).toEqual({ x: 60, y: 20 });
    expect(anchorPoint(node, "bottom")).toEqual({ x: 60, y: 60 });
    expect(anchorPoint(node, "center")).toEqual({ x: 60, y: 40 });
  });
});
