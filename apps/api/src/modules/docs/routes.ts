import type { FastifyPluginAsync } from 'fastify';
import { buildOpenApiDocument } from '../../lib/openapi.js';

const SWAGGER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Kantýna API — docs</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: '/api/v1/openapi.json',
      dom_id: '#swagger-ui',
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis],
    });
  </script>
</body>
</html>`;

export const docsRoutes: FastifyPluginAsync = async (app) => {
  // Cached after first build — the doc only changes on code redeploy.
  let cached: object | null = null;
  app.get('/openapi.json', async () => {
    if (!cached) cached = buildOpenApiDocument();
    return cached;
  });

  app.get('/docs', async (_req, reply) => {
    reply.header('content-type', 'text/html; charset=utf-8').send(SWAGGER_HTML);
  });
};
