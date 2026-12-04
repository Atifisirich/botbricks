import { describe, it, expect } from "vitest";
import * as worker from "../src";

describe("worker package", () => { it("re-exports the shared job API", () => { expect(typeof worker.dispatchTick).toBe("function"); expect(typeof worker.runTick).toBe("function"); expect(typeof worker.processResult).toBe("function"); }); });
