import { openApiDocument } from "@/lib/api/openapi";

export const dynamic = "force-static";

/** Public (no key needed): the API description itself contains no tenant data. */
export function GET() {
  return Response.json(openApiDocument, { headers: { "cache-control": "public, max-age=300" } });
}
