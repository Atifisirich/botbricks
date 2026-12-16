/**
 * A Hindi or Telugu voice reads "6305" in Hindi or Telugu, but people in India say and hear numbers in English.
 * So numbers are turned into English words just before they are spoken; the transcript keeps the digits.
 */
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINAL: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };

function words(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? " " + words(n % 100) : ""}`;
  if (n < 100_000) return `${words(Math.floor(n / 1000))} thousand${n % 1000 ? " " + words(n % 1000) : ""}`;
  return `${words(Math.floor(n / 100_000))} lakh${n % 100_000 ? " " + words(n % 100_000) : ""}`;
}
const ordinal = (n: number) => words(n).replace(/\w+$/, (w) => ORDINAL[w] ?? (w.endsWith("y") ? `${w.slice(0, -1)}ieth` : `${w}th`));
const oneByOne = (digits: string) => [...digits].map((d) => ONES[Number(d)]).join(" ");

// Digits written in Devanagari or Telugu script.
const plain = (s: string) => s.replace(/[०-९౦-౯]/g, (c) => String(c.charCodeAt(0) - (c >= "౦" ? 0x0c66 : 0x0966)));

/** School class codes are said letter by letter: "EY3" is "E Y three", never the word "ey" stuck to a number. */
const classCodes = (s: string) => s.replace(/\bEY\s*[-–]?\s*(\d)\b/g, "E Y $1").replace(/\bAS(?=[ -]Level\b)/g, "A S");

export function englishNumbers(text: string, lang: string): string {
  // A phone number, written together or digit by digit, is always said one digit at a time.
  let out = classCodes(plain(text)).replace(/\+?\d(?:[ -]?\d){6,}|\b\d(?:[ -]\d\b){2,}/g, (m) => oneByOne(m.replace(/\D/g, "")));
  if (lang === "en") return out;
  out = out.replace(/(\d),(?=\d{2,3}\b)/g, "$1").replace(/(\d):00\b/g, "$1");
  return out.replace(/\d+(st|nd|rd|th)?(?![a-z])/gi, (m, suffix: string | undefined) => {
    const digits = m.replace(/\D/g, ""), n = Number(digits);
    if (digits.length > 6 || (digits.length > 1 && digits.startsWith("0"))) return oneByOne(digits);
    if (suffix) return ordinal(n);
    // 2026 is said "twenty twenty six".
    if (n >= 2010 && n < 2100) return `twenty ${words(n % 100)}`;
    return words(n);
  });
}

/** Brand and app names the voice reads in pieces ("whats" "app") when written in camel case: write them as one plain word. */
export function sayNames(text: string): string {
  return text.replace(/whats\s?app/gi, "whatsapp");
}
