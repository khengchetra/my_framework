import config from "../eze.config.js";
import { EzeServer } from "../core/ezeServer.js";

async function main(): Promise<void> {
  const server = new EzeServer({
    port: config.port,
    host: config.host,
    pagesDir: config.pagesDir,
    appFile: config.appFile,
    apiDir: config.apiDir,
    apiPrefix: config.apiPrefix,
    publicDir: config.publicDir,
    verbose: config.verbose,
    rootDir: process.cwd(),
  });

  try {
    await server.start();
  } catch (err) {
    console.error("[eze] failed to start:", err);
    process.exit(1);
  }
}

main();
