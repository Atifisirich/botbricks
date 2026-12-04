/** OpenAPI 3.1 description of the public REST API v1 (served at /api/v1/openapi.json). Keep in step with the routes under app/api/v1. */
const err = { description: "Error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const page = [
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
  { name: "offset", in: "query", schema: { type: "integer", minimum: 0, default: 0 } },
];
const q = (name: string, format?: string) => ({ name, in: "query", schema: { type: "string", ...(format ? { format } : {}) } });
const listOf = (ref: string) => ({ description: "OK", content: { "application/json": { schema: { type: "object", properties: { data: { type: "array", items: { $ref: `#/components/schemas/${ref}` } }, paging: { $ref: "#/components/schemas/Paging" } } } } } });
const one = (ref: string, description = "OK") => ({ description, content: { "application/json": { schema: { type: "object", properties: { data: { $ref: `#/components/schemas/${ref}` } } } } } });
const common = { "401": err, "429": err };

export const openApiDocument = {
  openapi: "3.1.0",
  info: { title: "BotBricks REST API", version: "1.0.0", description: "Tenant-scoped API. Authenticate with `Authorization: Bearer <api key>` (create keys under Settings > Integrations). Rate limit: 120 requests/minute per key (headers X-RateLimit-*). A key can be limited to some branches: it then only sees and creates data in those branches." },
  servers: [{ url: "/api/v1" }],
  security: [{ bearer: [] }],
  paths: {
    "/agents": { get: { summary: "List agents", parameters: page, responses: { "200": listOf("Agent"), ...common } } },
    "/conversations": { get: { summary: "List conversations (calls)", parameters: [...page, q("agent_id", "uuid"), q("campaign_id", "uuid"), { name: "status", in: "query", schema: { type: "string", enum: ["queued", "in_progress", "completed", "failed", "no_answer", "busy", "voicemail"] } }, q("from", "date-time"), q("to", "date-time")], responses: { "200": listOf("Conversation"), "400": err, ...common } } },
    "/conversations/{id}": { get: { summary: "One conversation with transcript, extracted values and a short-lived recording URL", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "200": one("ConversationDetail"), "404": err, ...common } } },
    "/results": { get: { summary: "Extracted results (fields collected on each call)", parameters: [...page, q("agent_id", "uuid"), q("campaign_id", "uuid"), q("from", "date-time"), q("to", "date-time")], responses: { "200": listOf("Result"), "400": err, ...common } } },
    "/calls": { post: { summary: "Place one on-demand call (a one-contact campaign: calling window 9-21 IST, DNC and wallet rules apply)",
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["agent_id", "phone"], properties: { agent_id: { type: "string", format: "uuid" }, phone: { type: "string", example: "+919876543210" }, name: { type: "string" }, branch_id: { type: "string", format: "uuid", description: "Branch for the call when the key covers several branches" } } } } } },
      responses: { "202": one("CallAccepted", "Accepted: status is `scheduled` when queued for the next calling window"), "400": err, "422": err, ...common } } },
    "/contacts": {
      get: { summary: "List contacts", parameters: [...page, q("list_id", "uuid"), q("phone")], responses: { "200": listOf("Contact"), "400": err, ...common } },
      post: { summary: "Create or update a contact (by phone within the list)", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["name", "phone"], properties: {
        name: { type: "string" }, phone: { type: "string" }, list_id: { type: "string", format: "uuid" }, list_name: { type: "string", description: "Used when list_id is omitted; created if missing. Default: API contacts" }, branch_id: { type: "string", format: "uuid", description: "Branch of the list found or created by list_name. Required when the key covers several branches and no list_id is sent." },
        tags: { type: "array", items: { type: "string" } }, custom: { type: "object", additionalProperties: { type: ["string", "number", "boolean"] } } } } } } },
        responses: { "201": one("Contact", "Created"), "200": one("Contact", "Updated"), "400": err, "409": err, "422": err, ...common } } },
  },
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    schemas: {
      Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } },
      Paging: { type: "object", properties: { limit: { type: "integer" }, offset: { type: "integer" }, has_more: { type: "boolean" } } },
      Agent: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, description: { type: ["string", "null"] }, status: { type: "string" }, product: { type: "string" }, current_version: { type: "integer" }, created_at: { type: "string", format: "date-time" } } },
      ContactRef: { type: ["object", "null"], properties: { name: { type: "string" }, phone: { type: "string" } } },
      Conversation: { type: "object", properties: { id: { type: "string", format: "uuid" }, agent_id: { type: "string", format: "uuid" }, campaign_id: { type: ["string", "null"], format: "uuid" }, direction: { type: "string", enum: ["outbound", "inbound"] }, status: { type: "string" }, outcome: { type: ["string", "null"] }, sentiment: { type: ["number", "null"] }, summary: { type: ["string", "null"] }, duration_sec: { type: ["integer", "null"] }, started_at: { type: ["string", "null"], format: "date-time" }, ended_at: { type: ["string", "null"], format: "date-time" }, created_at: { type: "string", format: "date-time" }, contact: { $ref: "#/components/schemas/ContactRef" }, has_recording: { type: "boolean" } } },
      ConversationDetail: { allOf: [{ $ref: "#/components/schemas/Conversation" }, { type: "object", properties: { transcript: { type: "array", items: { type: "object", properties: { role: { type: "string" }, text: { type: "string" }, at: { type: "string" } } } }, extracted: { type: "object" }, recording_url: { type: ["string", "null"] } } }] },
      Result: { type: "object", properties: { conversation_id: { type: "string", format: "uuid" }, agent_id: { type: "string", format: "uuid" }, campaign_id: { type: ["string", "null"] }, status: { type: "string" }, outcome: { type: ["string", "null"] }, created_at: { type: "string", format: "date-time" }, contact: { $ref: "#/components/schemas/ContactRef" }, values: { type: "object" } } },
      CallAccepted: { type: "object", properties: { campaign_id: { type: "string", format: "uuid" }, conversation_id: { type: ["string", "null"], format: "uuid" }, status: { type: "string" } } },
      Contact: { type: "object", properties: { id: { type: "string", format: "uuid" }, list_id: { type: "string", format: "uuid" }, name: { type: "string" }, phone: { type: "string" }, tags: { type: "array", items: { type: "string" } }, custom: { type: "object" }, created_at: { type: "string", format: "date-time" } } },
    },
  },
  "x-webhooks": { note: "Outgoing webhooks (conversation.completed, campaign.completed) are configured in Settings > Integrations. Each POST is JSON {id,type,created_at,tenant_id,data} with headers x-botbricks-timestamp and x-botbricks-signature: sha256=HMAC_SHA256(secret, `${timestamp}.${rawBody}`)." },
} as const;
