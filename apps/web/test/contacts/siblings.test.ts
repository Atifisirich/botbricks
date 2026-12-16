import { describe, expect, it } from "vitest";
import { applyMapping, guessMapping, mergeFamilies } from "../../src/lib/contacts/mapping";
import { planImportRows } from "../../src/lib/contacts/import";
import { columnVarsIn } from "../../src/lib/agents/constants";

describe("script placeholders worked out from the children column", () => {
  it("asks the sheet for child_name, not children", () => {
    expect(columnVarsIn("Hi {{parent_name}}, about {{children}} ({{child_count}}), {{child_1}} in {{stage_1}}")).toEqual(["parent_name", "child_name", "stage"]);
  });
});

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
  it("reads the usual ways of naming child and class columns", () => {
    for (const cols of [["Child 1 Name", "Child 1 Stage", "Child 2 Name", "Child 2 Stage"], ["Child1", "Class1", "Child2", "Class2"], ["Student 1", "Grade 1", "Student 2", "Grade 2"]]) {
      const h = ["Parent Name", "Phone", ...cols];
      const [r] = applyMapping([Object.fromEntries(h.map((k, i) => [k, ["P", "9000000001", "Riyana", "Stage 2", "Ryaan", "Stage 5"][i]!]))], guessMapping(h)) as unknown as Record<string, string>[];
      expect(r).toMatchObject({ child_name: "Riyana and Ryaan", stage: "Stage 2, Stage 5" });
    }
  });
  it("joins one-row-per-child sheets into one family per phone number", () => {
    const h = ["Parent Name", "Phone", "Child Name", "Stage"];
    const rows = [
      { "Parent Name": "Santhosha", Phone: "9000000001", "Child Name": "Riyana", Stage: "Stage 2" },
      { "Parent Name": "Kalpana", Phone: "9000000003", "Child Name": "Atharv", Stage: "Stage 2" },
      { "Parent Name": "Santhosha", Phone: "+91 90000 00001", "Child Name": "Eshan", Stage: "Stage 5" },
      { "Parent Name": "", Phone: "9000000001", "Child Name": "riyana", Stage: "Stage 2" },
    ];
    const { rows: out, folded } = mergeFamilies(applyMapping(rows, guessMapping(h)));
    expect(folded).toBe(2);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ name: "Santhosha", child_name: "Riyana and Eshan", stage: "Stage 2, Stage 5" });
    expect(out[1]).toMatchObject({ name: "Kalpana", child_name: "Atharv" });
  });
  it("still treats a repeated number without a child name as a repeat", () => {
    const h = ["Name", "Phone"];
    const { rows: out, folded } = mergeFamilies(applyMapping([{ Name: "A", Phone: "9000000001" }, { Name: "B", Phone: "9000000001" }], guessMapping(h)));
    expect(folded).toBe(0);
    expect(out).toHaveLength(2);
  });
  it("a family sheet's import plan says how many parents have several children", () => {
    const h = ["Parent Name", "Phone", "Child Name", "Stage"];
    const plan = planImportRows(applyMapping([
      { "Parent Name": "S", Phone: "9000000001", "Child Name": "Riyana", Stage: "Stage 2" },
      { "Parent Name": "S", Phone: "9000000001", "Child Name": "Eshan", Stage: "Stage 5" },
      { "Parent Name": "K", Phone: "9000000003", "Child Name": "Atharv", Stage: "Stage 2" },
    ], guessMapping(h)), { tenant: new Set(), global: new Set() });
    expect(plan.valid).toHaveLength(2);
    expect(plan.duplicates).toHaveLength(0);
    expect(plan).toMatchObject({ folded: 1, withSiblings: 1 });
  });
  it("leaves a sheet with its own child name column alone", () => {
    const [r] = applyMapping([{ "Parent Name": "Latha", Phone: "9000000004", "Child Name": "Liyaan", Stage: "EY2" }], guessMapping(["Parent Name", "Phone", "Child Name", "Stage"])) as unknown as Record<string, string>[];
    expect(r).toMatchObject({ child_name: "Liyaan", stage: "EY2" });
  });
});
