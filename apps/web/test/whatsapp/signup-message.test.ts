import { describe, it, expect } from "vitest";
import { isMetaOrigin, parseSignupMessage } from "../../src/app/whatsapp/signup-message";

const from = "https://www.facebook.com";
const msg = (event: string, data: object) => JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event, data });

describe("messages from the Meta signup popup", () => {
  it("trusts only facebook.com", () => {
    for (const o of [from, "https://business.facebook.com", "https://facebook.com"]) expect(isMetaOrigin(o)).toBe(true);
    for (const o of ["https://evilfacebook.com", "https://facebook.com.evil.io", "http://www.facebook.com", "null", ""]) expect(isMetaOrigin(o)).toBe(false);
    expect(parseSignupMessage("https://evilfacebook.com", msg("FINISH", { waba_id: "1", phone_number_id: "2" }))).toBeNull();
  });
  it("reads the ids on finish", () => {
    expect(parseSignupMessage(from, msg("FINISH", { waba_id: "1", phone_number_id: "2" }))).toEqual({ kind: "finish", wabaId: "1", phoneNumberId: "2" });
    expect(parseSignupMessage(from, msg("FINISH", { waba_id: "1" }))).toMatchObject({ kind: "cancel" });
  });
  it("reports cancel and error, ignores everything else", () => {
    expect(parseSignupMessage(from, msg("CANCEL", { current_step: "PHONE_NUMBER_SETUP" }))).toMatchObject({ kind: "cancel" });
    expect(parseSignupMessage(from, msg("ERROR", { error_message: "Name not allowed" }))).toEqual({ kind: "cancel", message: "Meta reported: Name not allowed" });
    for (const d of ["cb=abc&code=1", "{}", "null", 42, { type: "WA_EMBEDDED_SIGNUP" }]) expect(parseSignupMessage(from, d)).toBeNull();
  });
});
