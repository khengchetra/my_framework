import express, {
  type Express,
  type RequestHandler,
  type Response,
  Router,
} from "express";
import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync, watch as fsWatch, type FSWatcher } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import {
  deriveRouteFromFilename,
  fileToRoutePath,
  joinRoutes,
  loadEzeModule,
  parseEzeFile,
  type LoadedEzeModule,
} from "./ezeParser.js";
import { renderToHtml } from "./ezeJsx.js";

export interface EzeServerOptions {
  port?: number;
  host?: string;
  pagesDir?: string;
  appFile?: string;
  apiDir?: string;
  apiPrefix?: string;
  publicDir?: string;
  verbose?: boolean;
  rootDir?: string;
  hmr?: boolean;
}

export interface RegisteredRoute {
  method: string;
  path: string;
  source: string;
}

interface PageCache {
  mtime: number;
  loaded: LoadedEzeModule | null;
}

const HMR_CLIENT_SCRIPT = `<script>(() => {
  let token = null;
  function connect() {
    const es = new EventSource('/_eze/hmr');
    es.addEventListener('ready', (e) => {
      if (token != null && token !== e.data) location.reload();
      token = e.data;
    });
    es.addEventListener('reload', () => location.reload());
    es.addEventListener('error', () => {
      es.close();
      setTimeout(connect, 500);
    });
  }
  connect();
})();</script>`;

export class EzeServer {
  readonly app: Express;
  readonly options: Required<EzeServerOptions>;
  readonly registered: RegisteredRoute[] = [];

  private readonly pageRouter = Router();
  private readonly apiRouter = Router();
  private readonly mountedPaths = new Set<string>();
  private readonly hmrClients = new Set<Response>();
  private readonly hmrWatchers: FSWatcher[] = [];
  private hmrDebounce: NodeJS.Timeout | null = null;
  private readonly hmrToken = `${process.pid}-${Date.now()}`;

  constructor(options: EzeServerOptions = {}) {
    this.options = {
      port: options.port ?? 3000,
      host: options.host ?? "0.0.0.0",
      pagesDir: options.pagesDir ?? "src/pages",
      appFile: options.appFile ?? "src/index.eze",
      apiDir: options.apiDir ?? "src/api",
      apiPrefix: options.apiPrefix ?? "/api",
      publicDir: options.publicDir ?? "public",
      verbose: options.verbose ?? true,
      rootDir: options.rootDir ?? process.cwd(),
      hmr: options.hmr ?? true,
    };
    this.app = express();
    this.app.use(express.json());
    this.app.use(express.urlencoded({ extended: true }));

    if (this.options.hmr) {
      this.setupHmrEndpoint();
    }

    const publicPath = resolve(this.options.rootDir, this.options.publicDir);
    if (existsSync(publicPath)) {
      this.app.use(express.static(publicPath, { fallthrough: true }));
      if (this.options.verbose) {
        console.log(`[eze] serving static assets from ${publicPath}`);
      }
    }

    const srcPath = resolve(this.options.rootDir, "src");
    if (existsSync(srcPath)) {
      this.app.get("/src/:file(*)", async (req, res, next) => {
        try {
          let requestedPath = resolve(srcPath, req.params.file);
          if (requestedPath.endsWith(".js") && !existsSync(requestedPath)) {
            const tsPath = requestedPath.replace(/\.js$/, ".ts");
            if (existsSync(tsPath)) requestedPath = tsPath;
          }
          const isScript =
            requestedPath.endsWith(".ts") ||
            requestedPath.endsWith(".js") ||
            requestedPath.endsWith(".eze");
          if (!requestedPath.startsWith(srcPath + sep) || !isScript) {
            next();
            return;
          }
          const fileStat = await stat(requestedPath).catch(() => null);
          if (!fileStat?.isFile()) {
            next();
            return;
          }
          const source = await readFile(requestedPath, "utf8");
          const clientSource = requestedPath.endsWith(".eze")
            ? withClientJsxRuntime(source, requestedPath, srcPath)
            : source;
          const browserSource = rewriteClientImportSpecifiers(
            clientSource,
            requestedPath,
          );
          const output = requestedPath.endsWith(".ts") || requestedPath.endsWith(".eze")
            ? ts.transpileModule(browserSource, {
                compilerOptions: {
                  jsx: ts.JsxEmit.React,
                  jsxFactory: "h",
                  jsxFragmentFactory: "Fragment",
                  module: ts.ModuleKind.ES2020,
                  target: ts.ScriptTarget.ES2020,
                },
              }).outputText
            : browserSource;
          res.type("application/javascript").send(output);
        } catch (err) {
          next(err);
        }
      });
    }
  }

  async loadAll(): Promise<void> {
    const appPath = resolve(this.options.rootDir, this.options.appFile);
    const pagesPath = resolve(this.options.rootDir, this.options.pagesDir);
    const apiPath = resolve(this.options.rootDir, this.options.apiDir);

    if (existsSync(appPath)) {
      await this.mountAppFile(appPath);
    } else if (this.options.verbose) {
      console.log(`[eze] app file not found at ${appPath} (skipping)`);
    }

    if (existsSync(pagesPath)) {
      await this.loadDirectory(pagesPath, "/");
    } else if (this.options.verbose) {
      console.log(`[eze] pages directory not found at ${pagesPath} (skipping)`);
    }

    if (existsSync(apiPath)) {
      await this.loadDirectory(apiPath, this.options.apiPrefix);
    } else if (this.options.verbose) {
      console.log(`[eze] api directory not found at ${apiPath} (skipping)`);
    }

    this.app.use(this.pageRouter);
    this.app.use(this.apiRouter);

    if (this.options.hmr) {
      this.startWatching();
    }

    this.app.use((req, res) => {
      res.status(404).json({ error: "Not Found", path: req.path });
    });
  }

  private async mountAppFile(filePath: string): Promise<void> {
    this.app.get("/", async (_req, res) => {
      const html = await readFile(filePath, "utf8");
      res.type("html").send(this.maybeInjectHmr(html));
    });
    this.registered.push({
      method: "GET",
      path: "/",
      source: filePath,
    });
  }

  private async loadDirectory(baseDir: string, routePrefix: string): Promise<void> {
    const files = await collectEzeFiles(baseDir);
    for (const file of files) {
      const rel = relative(baseDir, file);
      const fileRoute = fileToRoutePath(rel);
      const mountedAt = joinRoutes(routePrefix, fileRoute);
      await this.mountFile(file, mountedAt);
    }
  }

  private async mountFile(filePath: string, mountedAt: string): Promise<void> {
    if (this.mountedPaths.has(`${filePath}::${mountedAt}`)) return;
    this.mountedPaths.add(`${filePath}::${mountedAt}`);

    const parsed = await parseEzeFile(filePath);

    if (parsed.routes.length === 0) {
      const cache: PageCache = { mtime: 0, loaded: null };
      this.pageRouter.get(mountedAt, async (req, res, next) => {
        try {
          const fileStat = await stat(filePath);
          if (fileStat.mtimeMs !== cache.mtime || cache.loaded == null) {
            const fresh = await parseEzeFile(filePath);
            cache.loaded = await loadEzeModule(fresh);
            cache.mtime = fileStat.mtimeMs;
          }
          if (!cache.loaded.component) {
            res.status(500).send(
              `[eze] ${relative(this.options.rootDir, filePath)} has no default export.`,
            );
            return;
          }
          const fragment = await renderToHtml(
            await cache.loaded.component({
              req,
              params: req.params,
              query: req.query,
            }),
          );
          const title = pageTitleFromPath(mountedAt);
          res.type("html").send(this.maybeInjectHmr(wrapPageHtml(fragment, title)));
        } catch (err) {
          if (this.options.hmr) {
            const message = err instanceof Error ? err.stack ?? err.message : String(err);
            res.status(500).type("html").send(
              `<pre style="font:14px/1.5 ui-monospace,monospace;padding:24px;color:#f87171;background:#1f2937;white-space:pre-wrap;">${escapeHtml(message)}</pre>${HMR_CLIENT_SCRIPT}`,
            );
            return;
          }
          next(err);
        }
      });
      this.registered.push({
        method: "GET",
        path: mountedAt,
        source: filePath,
      });
      if (this.options.verbose) {
        console.log(
          `[eze] mounted GET ${mountedAt} ← ${relative(this.options.rootDir, filePath)}`,
        );
      }
      return;
    }

    const loaded = await loadEzeModule(parsed);
    const router = Router({ mergeParams: true });

    for (const route of parsed.routes) {
      const stack: RequestHandler[] = route.middleware.map(
        (name) => loaded.middleware[name],
      );
      stack.push(loaded.handlers[route.handlerName]);

      const subPath = route.path && route.path !== "/" ? route.path : "/";
      const method = route.method.toLowerCase() as
        | "get" | "post" | "put" | "patch" | "delete" | "options" | "head";
      router[method](subPath, ...stack);

      const fullPath = joinRoutes(mountedAt, subPath);
      this.registered.push({
        method: route.method,
        path: fullPath,
        source: filePath,
      });
    }

    this.apiRouter.use(mountedAt, router);
  }

  async start(): Promise<void> {
    await this.loadAll();
    return new Promise((res) => {
      this.app.listen(this.options.port, this.options.host, () => {
        if (this.options.verbose) this.printRoutes();
        console.log(`[eze] listening on ${this.getDisplayUrl()}`);
        if (this.options.hmr && this.options.verbose) {
          console.log(`[eze] HMR enabled (live reload on file changes)`);
        }
        res();
      });
    });
  }

  printRoutes(): void {
    if (this.registered.length === 0) {
      console.log("[eze] no routes registered.");
      return;
    }
    console.log("[eze] registered routes:");
    for (const r of this.registered) {
      const rel = relative(this.options.rootDir, r.source);
      console.log(`  ${r.method.padEnd(6)} ${r.path.padEnd(28)} ← ${rel}`);
    }
  }

  private getDisplayUrl(): string {
    const host = this.options.host === "0.0.0.0" || this.options.host === "::"
      ? "localhost"
      : this.options.host;
    return `http://${host}:${this.options.port}`;
  }

  private setupHmrEndpoint(): void {
    this.app.get("/_eze/hmr", (req, res) => {
      res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders?.();
      res.write(`event: ready\ndata: ${this.hmrToken}\n\n`);
      const ping = setInterval(() => {
        try {
          res.write(`: ping\n\n`);
        } catch {
          /* ignore */
        }
      }, 25_000);
      this.hmrClients.add(res);
      req.on("close", () => {
        clearInterval(ping);
        this.hmrClients.delete(res);
      });
    });
  }

  private startWatching(): void {
    const targets = [
      resolve(this.options.rootDir, "src"),
      resolve(this.options.rootDir, this.options.publicDir),
    ].filter((p) => existsSync(p));

    for (const target of targets) {
      try {
        const watcher = fsWatch(
          target,
          { recursive: true, persistent: false },
          (_event, filename) => {
            if (!filename) return;
            const name = String(filename);
            if (name.endsWith(".map") || name.includes("node_modules")) return;
            this.scheduleHmrBroadcast();
            if (name.endsWith(".eze")) {
              const fullPath = resolve(target, name);
              this.tryMountNewPage(fullPath).catch((err) => {
                if (this.options.verbose) {
                  console.warn(`[eze] mount failed for ${name}:`, err.message ?? err);
                }
              });
            }
          },
        );
        this.hmrWatchers.push(watcher);
      } catch (err) {
        if (this.options.verbose) {
          console.warn(`[eze] failed to watch ${target}:`, err);
        }
      }
    }
  }

  private scheduleHmrBroadcast(): void {
    if (this.hmrDebounce) clearTimeout(this.hmrDebounce);
    this.hmrDebounce = setTimeout(() => {
      this.hmrDebounce = null;
      for (const client of this.hmrClients) {
        try {
          client.write(`event: reload\ndata: 1\n\n`);
        } catch {
          /* client gone */
        }
      }
    }, 80);
  }

  private async tryMountNewPage(fullPath: string): Promise<void> {
    const pagesPath = resolve(this.options.rootDir, this.options.pagesDir);
    if (!fullPath.startsWith(pagesPath + sep)) return;
    if (!existsSync(fullPath)) return;
    const rel = relative(pagesPath, fullPath);
    const fileRoute = fileToRoutePath(rel);
    const mountedAt = joinRoutes("/", fileRoute);
    const key = `${fullPath}::${mountedAt}`;
    if (this.mountedPaths.has(key)) return;
    await this.mountFile(fullPath, mountedAt);
  }

  private maybeInjectHmr(html: string): string {
    if (!this.options.hmr) return html;
    if (html.includes("</body>")) {
      return html.replace("</body>", `${HMR_CLIENT_SCRIPT}</body>`);
    }
    return html + HMR_CLIENT_SCRIPT;
  }
}

async function collectEzeFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  await walk(dir, out);
  return out.sort();
}

function withClientJsxRuntime(
  source: string,
  filePath: string,
  srcPath: string,
): string {
  if (/^\s*import\s*{[^}]*\bh\b[^}]*}\s*from\s*["'][^"']+["']/m.test(source)) {
    return source;
  }
  let importPath = relative(dirname(filePath), resolve(srcPath, "eze.js"))
    .split(sep)
    .join("/");
  if (!importPath.startsWith(".")) importPath = "./" + importPath;
  return `import { h, Fragment } from "${importPath}";\n${source}`;
}

function rewriteClientImportSpecifiers(source: string, filePath: string): string {
  return source.replace(
    /(from\s*["']|import\s*\(\s*["'])(\.{1,2}\/[^"']+)(["'])/g,
    (match, prefix: string, specifier: string, suffix: string) => {
      const rewritten = rewriteRelativeClientSpecifier(specifier, filePath);
      return rewritten === specifier ? match : `${prefix}${rewritten}${suffix}`;
    },
  );
}

function rewriteRelativeClientSpecifier(specifier: string, filePath: string): string {
  if (/[?#]/.test(specifier) || /\.[a-zA-Z0-9]+$/.test(specifier)) {
    return specifier;
  }

  const resolved = resolve(dirname(filePath), specifier);
  if (existsSync(`${resolved}.ts`) || existsSync(`${resolved}.tsx`)) {
    return `${specifier}.js`;
  }
  if (existsSync(`${resolved}.js`) || existsSync(`${resolved}.jsx`)) {
    return `${specifier}.js`;
  }
  if (existsSync(`${resolved}.eze`)) {
    return `${specifier}.eze`;
  }
  if (existsSync(join(resolved, "index.ts")) || existsSync(join(resolved, "index.tsx"))) {
    return `${specifier}/index.js`;
  }
  if (existsSync(join(resolved, "index.js")) || existsSync(join(resolved, "index.jsx"))) {
    return `${specifier}/index.js`;
  }
  if (existsSync(join(resolved, "index.eze"))) {
    return `${specifier}/index.eze`;
  }
  return specifier;
}

async function walk(dir: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, out);
    } else if (entry.isFile() && /\.eze$/i.test(entry.name)) {
      out.push(full);
    }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function wrapPageHtml(fragment: string, title: string): string {
  const trimmed = fragment.trimStart().toLowerCase();
  if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
    return fragment;
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<link rel="icon" type="image/svg+xml" href="/eze-dark.svg" />
<link rel="stylesheet" href="/styles.css" />
<title>${escapeHtml(title)}</title>
</head>
<body>${fragment}</body>
</html>`;
}

function pageTitleFromPath(routePath: string): string {
  if (!routePath || routePath === "/") return "Eze";
  const last = routePath.split("/").filter(Boolean).pop() ?? "";
  if (!last) return "Eze";
  const cleaned = last.replace(/^:/, "").replace(/[-_]+/g, " ");
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

// Re-export for ergonomics so consumers can import everything from one place.
export { fileToRoutePath, deriveRouteFromFilename, parseEzeFile, loadEzeModule };
export type { LoadedEzeModule };
void stat;
void sep;
