/**
 * @fileoverview OpenAPI specification generation.
 * Produces an OpenAPI 3.0 spec from the platform's route registry.
 * @module modules/automation/openapi
 */
function buildOpenApiSpec(routes) {
  // routes: [{ method, path, summary, description, requestBody?, responses? }]
  const paths = {};
  for (const route of routes || []) {
    if (!paths[route.path]) paths[route.path] = {};
    paths[route.path][route.method] = {
      summary: route.summary || "",
      description: route.description || "",
      ...(route.requestBody ? { requestBody: route.requestBody } : {}),
      responses: route.responses || { "200": { description: "OK" } },
    };
  }

  return {
    openapi: "3.0.0",
    info: {
      title: "Multilingual OCR Service — Enterprise Automation Platform",
      version: "1.0.0",
      description: "REST API for automated document processing pipelines, webhooks, authentication, and repository filing.",
    },
    servers: [{ url: "http://localhost:5001", description: "Default" }],
    paths,
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: "apiKey", in: "header", name: "x-api-key" },
        BearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
    },
  };
}

module.exports = { buildOpenApiSpec };
