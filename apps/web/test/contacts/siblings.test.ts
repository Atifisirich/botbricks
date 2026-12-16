import { describe, expect, it } from "vitest";
import { applyMapping, guessMapping } from "../../src/lib/contacts/mapping";

const headers = ["Parent Name", "Phone Number", "Student 1", "Stage 1", "Student 2", "Stage 2", "Student 3", "Stage 3"];
const row = (...v: string[]) => Object.fromEntries(headers.map((h, i) => [h, v[i] ?? ""]));

describe("family sheets with several children", () => {
  it("is one family with all its children and classes", () => {
    const rows = [
      row("Santhosha", "+919000000001", "Riyana", "Stage 2", "Ryaan", "Stage 2", "Eshan Bodhi", "Stage 5"),
      row("Navaneetha", "+919000000002", "Shreenika", "EY1", "Dhanvith", "EY3"),
      row("Kalpana", "+919000000003", "Atharv", "Stage 2"),
    ];
    const [three, two, one] = applyMapping(rows, guessMapping(headers)) as unknown as Record<string, string>[];
    expect(three).toMatchObject({ name: "Santhosha", child_name: "Riyana, Ryaan and Eshan Bodhi", stage: "Stage 2, Stage 2, Stage 5" });
    expect(two).toMatchObject({ child_name: "Shreenika and Dhanvith", stage: "EY1, EY3" });
    expect(one).toMatchObject({ child_name: "Atharv", stage: "Stage 2" });
  });
  it("leaves a sheet with its own child name column alone", () => {
    const [r] = applyMapping([{ "Parent Name": "Latha", Phone: "9000000004", "Child Name": "Liyaan", Stage: "EY2" }], guessMapping(["Parent Name", "Phone", "Child Name", "Stage"])) as unknown as Record<string, string>[];
    expect(r).toMatchObject({ child_name: "Liyaan", stage: "EY2" });
  });
});
