import { describe, expect, it } from "vitest";
import { familyColumns, familyOf, familyVars, sayList } from "../src/family";

describe("families with several children", () => {
  it("pairs each child with their class, in order", () => {
    expect(familyOf({ child_name: "Riyana, Ryaan and Eshan Bodhi", stage: "Stage 2, Stage 2, Stage 5" })).toEqual([
      { name: "Riyana", stage: "Stage 2" }, { name: "Ryaan", stage: "Stage 2" }, { name: "Eshan Bodhi", stage: "Stage 5" }]);
  });
  it("keeps a single child's class whole, even with a comma in it", () => {
    expect(familyOf({ child_name: "Atharv", stage: "Grade 5, Section B" })).toEqual([{ name: "Atharv", stage: "Grade 5, Section B" }]);
  });
  it("shares one class between twins", () => {
    expect(familyOf({ child_name: "Ram & Lakshman", stage: "EY2" })).toEqual([{ name: "Ram", stage: "EY2" }, { name: "Lakshman", stage: "EY2" }]);
  });
  it("keeps a missing class in its place", () => {
    expect(familyOf({ child_name: "A and B", stage: ", Stage 3" })).toEqual([{ name: "A", stage: "" }, { name: "B", stage: "Stage 3" }]);
  });
  it("does not split names that only contain 'and'", () => {
    expect(familyOf({ child_name: "Anand Chandra" }).map(k => k.name)).toEqual(["Anand Chandra"]);
  });
  it("gives the script a paired list and the count", () => {
    expect(familyVars({ child_name: "Riyana and Ryaan", stage: "Stage 2, Stage 5" })).toEqual({
      children: "Riyana (Stage 2) and Ryaan (Stage 5)", child_count: "2", child_1: "Riyana", child_2: "Ryaan", stage_1: "Stage 2", stage_2: "Stage 5" });
    expect(familyVars({ child_name: "Liyaan", stage: "EY2" })).toMatchObject({ children: "Liyaan (EY2)", child_count: "1" });
    expect(familyVars({ father_name: "Ravi" })).toEqual({});
  });
  it("writes the columns back", () => {
    expect(familyColumns([{ name: "A", stage: "S1" }, { name: "B", stage: "" }])).toEqual({ child_name: "A and B", stage: "S1, " });
    expect(sayList(["A", "B", "C"])).toBe("A, B and C");
  });
});
