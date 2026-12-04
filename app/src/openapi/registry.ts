// OpenAPI description generated from the same Zod schemas that validate requests.
import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
  type RouteConfig,
} from "@asteasolutions/zod-to-openapi";
import { z, type ZodTypeAny } from "zod";
import { errorCodes } from "../shared/errors.js";

// Patches the shared Zod prototype so the generator can annotate parameters.
extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

registry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "JWT",
  description: "Supabase access token from the signed-in session",
});

const errorEnvelope = z.object({
  error: z.object({
    code: z.enum(errorCodes),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

type Doc = {
  method: RouteConfig["method"];
  path: string;
  summary: string;
  tag: string;
  auth?: boolean;
  params?: z.AnyZodObject;
  query?: z.AnyZodObject;
  body?: ZodTypeAny;
  response?: ZodTypeAny;
  status?: number;
  errors?: (typeof errorCodes)[number][];
};

/** Registers one endpoint. Paths use Express syntax (`:id`) and are converted to `{id}`. */
export function doc(spec: Doc): void {
  const status = spec.status ?? 200;
  const responses: RouteConfig["responses"] = {
    [status]: spec.response
      ? { description: "Success", content: { "application/json": { schema: z.object({ data: spec.response }) } } }
      : { description: "Success" },
  };
  for (const code of spec.errors ?? []) {
    responses[code] = {
      description: `Error ${code}`,
      content: { "application/json": { schema: errorEnvelope } },
    };
  }
  registry.registerPath({
    method: spec.method,
    path: `/api/v1${spec.path}`.replace(/:(\w+)/g, "{$1}"),
    summary: spec.summary,
    tags: [spec.tag],
    security: spec.auth ? [{ bearerAuth: [] }] : [],
    request: {
      params: spec.params,
      query: spec.query,
      body: spec.body ? { content: { "application/json": { schema: spec.body } } } : undefined,
    },
    responses,
  });
}

export function buildOpenApiDocument() {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "NatureGuard API",
      version: "1.0.0",
      description:
        "REST API for NatureGuard. Successful responses use `{ data }`, errors use `{ error: { code, message } }`. Money is in kuruş (integer). Timestamps are ISO 8601 UTC.",
    },
    servers: [{ url: "/" }],
  });
}
