import { AppError } from "./schema";

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_EXTRACTED_CHARS = 200_000;

/** Extract plain text from an uploaded PDF, DOCX or TXT file (server-side only). */
export async function extractDocumentText(data: Uint8Array, filename: string): Promise<string> {
  if (data.byteLength === 0) throw new AppError("That file is empty.");
  if (data.byteLength > MAX_UPLOAD_BYTES) throw new AppError("That file is too large. The limit is 4 MB.");
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  let text = "";
  // Trust the content, not just the extension: PDFs start with "%PDF", DOCX files are zip archives ("PK").
  const head = String.fromCharCode(...data.subarray(0, 4));
  if (ext === "pdf" && !head.startsWith("%PDF")) throw new AppError("That file is not a valid PDF.");
  if (ext === "docx" && !head.startsWith("PK")) throw new AppError("That file is not a valid DOCX document.");
  if ((ext === "txt" || ext === "md") && data.subarray(0, 4096).includes(0)) throw new AppError("That file is not a text file.");
  try {
    if (ext === "pdf") {
      const { extractText } = await import("unpdf");
      const r = await extractText(data, { mergePages: true });
      text = Array.isArray(r.text) ? r.text.join("\n") : r.text;
    } else if (ext === "docx") {
      const mammoth = (await import("mammoth")).default;
      text = (await mammoth.extractRawText({ buffer: Buffer.from(data) })).value;
    } else if (ext === "txt" || ext === "md") {
      text = new TextDecoder("utf-8").decode(data);
    } else throw new AppError("Only PDF, DOCX and TXT files are supported.");
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("We could not read that file. Check that it is a valid, unprotected PDF or DOCX, or paste the text instead.");
  }
  text = text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new AppError("We could not find any text in that file. If it is a scanned document, paste the text instead.");
  return text.slice(0, MAX_EXTRACTED_CHARS);
}
