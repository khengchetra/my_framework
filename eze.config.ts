export interface EzeConfig {
  port: number;
  host: string;
  pagesDir: string;
  appFile: string;
  apiDir: string;
  apiPrefix: string;
  publicDir: string;
  verbose: boolean;
}

const config: EzeConfig = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? "0.0.0.0",
  pagesDir: "src/pages",
  appFile: "src/index.eze",
  apiDir: "src/api",
  apiPrefix: "/api",
  publicDir: "public",
  verbose: true,
};

export default config;
