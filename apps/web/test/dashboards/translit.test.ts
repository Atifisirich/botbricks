import { describe, expect, it } from "vitest";
import { toEnglishLetters } from "../../src/lib/dashboards/translit";

describe("Telugu and Hindi in English letters", () => {
  it("reads like WhatsApp Telugu", () => {
    expect(toEnglishLetters("నేను స్లోక స్కూల్ నుంచి అభిరామ్ ని అండి")).toBe("nenu sloka skool nunchi abhiraam ni andi");
    expect(toEnglishLetters("ఫ్రీ స్కాలర్‌షిప్ టెస్ట్")).toBe("free skaalarship test");
    expect(toEnglishLetters("మన్నెగూడ ఆ, లేకపోతే తుక్కుగూడ ఆ?")).toBe("mannegooda aa, lekapote tukkugooda aa?");
    expect(toEnglishLetters("మీ కోసం")).toBe("mee kosam");
  });
  it("keeps English as it is, mixed text included", () => {
    expect(toEnglishLetters("Thank you అండి! ఈ call record అవుతుంది.")).toBe("Thank you andi! ee call record avutundi.");
    expect(toEnglishLetters("Hello, Ravi garu")).toBe("Hello, Ravi garu");
  });
  it("does Hindi too", () => {
    expect(toEnglishLetters("नमस्ते, क्या आप सुन रहे हैं?")).toBe("namaste, kyaa aap sun rahe hain?");
  });
});
