import { defineConfig } from "orval";

// サーバーの GET `/_api/openapi.json` を、scripts/export_openapi.py で書き出したファイル
const input = { target: "./openapi.json" };

export default defineConfig({
  api: {
    input,
    output: {
      mode: "tags-split",
      target: "./src/shared/api/generated/api.ts",
      schemas: "./src/shared/api/generated/model",
      client: "react-query",
      httpClient: "fetch",
      mock: true,
      clean: true,
      urlEncodeParameters: true,
      override: {
        fetch: { includeHttpResponseReturnType: false },
        mock: { required: true },
        mutator: {
          path: "./src/shared/adapters/api-client.ts",
          name: "apiClient",
        },
      },
    },
  },
  zod: {
    input,
    output: {
      mode: "tags-split",
      target: "./src/shared/api/generated/zod",
      client: "zod",
      fileExtension: ".zod.ts",
    },
  },
});
