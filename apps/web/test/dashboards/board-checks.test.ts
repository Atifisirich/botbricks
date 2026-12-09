import { describe, expect, it } from "vitest";
import { boardProblems, readBoard, samplePeople } from "../../src/lib/dashboards/board";

const board = readBoard({ order: ["Urgent", "Gone"], yes: "Happy", splits: [{ key: "rating", label: "Rating" }, { key: "old", label: "Old chart" }], row: ["rating", "old"], labels: {} });

describe("dashboard against agent", () => {
  it("lists what no longer matches", () => {
    const p = boardProblems(board, ["Urgent", "Happy"], ["rating"]);
    expect(p.join(" ")).toMatch(/Gone/);
    expect(p.join(" ")).toMatch(/Old chart/);
    expect(p.join(" ")).toMatch(/row shows/);
  });
  it("is quiet when they match", () => {
    expect(boardProblems(readBoard({ order: ["Urgent"], splits: [{ key: "rating", label: "R" }] }), ["Urgent"], ["rating"])).toEqual([]);
  });
  it("gives every list at least one sample person", () => {
    const lists = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const people = samplePeople(lists, [{ key: "rating", label: "R", type: "rating" }]);
    for (const l of lists) expect(people.some(p => p.result === l)).toBe(true);
    expect(people.every(p => Number(p.values.rating) >= 1 && Number(p.values.rating) <= 5)).toBe(true);
  });
});
