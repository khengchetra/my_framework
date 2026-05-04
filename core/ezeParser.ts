import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import {
  join,
  dirname,
  basename,
  extname,
  relative,
  resolve,
  sep,
  posix,
} from "node:path";
import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import type { EzeComponent } from "./ezeJsx.js";

export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS"
  | "HEAD";

export interface ParsedRoute {
  method: HttpMethod;
  path: string;
  handlerName: string;
  middleware: string[];
}

export interface ParsedEzeFile {
  filePath: string;
  imports: string[];
  routes: ParsedRoute[];
  /** TypeScript/JavaScript source with decorators stripped, ready to compile. */
  source: string;
  /** Detected language: "ts" or "js". */
  language: "ts" | "tsx" | "js" | "jsx";
}

export interface LoadedEzeModule extends ParsedEzeFile {
  /** Map of exported handler name -> handler function. */
  handlers: Record<string, RequestHandler>;
  /** Map of exported middleware name -> middleware function. */
  middleware: Record<string, RequestHandler>;
  /** Default TSX-like page component export. */
  component?: EzeComponent;
}

const HTTP_METHODS = new Set<HttpMethod>([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
]);

const ROUTE_DECORATOR = /^\s*\/\/\s*@route\s+(\w+)\s+(\S+)\s*$/i;
const MIDDLEWARE_DECORATOR = /^\s*\/\/\s*@middleware\s+(.+)\s*$/i;
const HANDLER_EXPORT =
  /export\s+(?:const|let|var|async\s+function|function)\s+(\w+)/;
const LANG_DIRECTIVE =
  /^\s*\/\/\s*@lang\s+(ts|tsx|js|jsx|typescript|javascript)\s*$/i;

/**
 * Convert a file-system path under a route directory into an Express route path.
 * Examples:
 *   index.eze              -> /
 *   users.eze              -> /users
 *   posts/[id].eze         -> /posts/:id
 *   posts/[id]/edit.eze    -> /posts/:id/edit
 */
export function fileToRoutePath(relativeFile: string): string {
  const noExt = relativeFile.replace(/\.eze$/i, "");
  const segments = noExt.split(sep).filter(Boolean);
  const mapped = segments
    .map((seg) => seg.replace(/\[(\.\.\.)?(\w+)\]/g, (_, spread, name) =>
      spread ? `*` : `:${name}`,
    ))
    .filter((seg) => seg !== "index");
  if (mapped.length === 0) return "/";
  return "/" + mapped.join(posix.sep);
}

/**
 * Parse a raw .eze source string. Decorator comments are extracted and stripped
 * so the remaining body is plain TS/JS that an ESM loader can execute.
 */
export function parseEzeSource(
  source: string,
  filePath: string,
): ParsedEzeFile {
  const lines = source.split(/\r?\n/);
  const imports: string[] = [];
  const routes: ParsedRoute[] = [];
  const cleaned: string[] = [];

  let pendingMethod: HttpMethod | null = null;
  let pendingPath: string | null = null;
  let pendingMiddleware: string[] = [];
  let language: "ts" | "tsx" | "js" | "jsx" = "tsx";

  for (const rawLine of lines) {
    const langMatch = rawLine.match(LANG_DIRECTIVE);
    if (langMatch) {
      const v = langMatch[1].toLowerCase();
      if (v === "jsx") language = "jsx";
      else if (v === "tsx") language = "tsx";
      else language = v.startsWith("j") ? "js" : "ts";
      continue;
    }

    const routeMatch = rawLine.match(ROUTE_DECORATOR);
    if (routeMatch) {
      const method = routeMatch[1].toUpperCase() as HttpMethod;
      if (!HTTP_METHODS.has(method)) {
        throw new Error(
          `[eze] Unknown HTTP method "${routeMatch[1]}" in ${filePath}`,
        );
      }
      pendingMethod = method;
      pendingPath = routeMatch[2];
      continue;
    }

    const middlewareMatch = rawLine.match(MIDDLEWARE_DECORATOR);
    if (middlewareMatch) {
      const names = middlewareMatch[1]
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      pendingMiddleware.push(...names);
      continue;
    }

    if (/^\s*import\s.+from\s+['"].+['"];?\s*$/.test(rawLine)) {
      imports.push(rawLine.trim());
    }

    const exportMatch = rawLine.match(HANDLER_EXPORT);
    if (exportMatch && pendingMethod && pendingPath) {
      routes.push({
        method: pendingMethod,
        path: pendingPath,
        handlerName: exportMatch[1],
        middleware: pendingMiddleware,
      });
      pendingMethod = null;
      pendingPath = null;
      pendingMiddleware = [];
    }

    cleaned.push(rawLine);
  }

  return {
    filePath,
    imports,
    routes,
    source: cleaned.join("\n"),
    language,
  };
}

/**
 * Read and parse a .eze file from disk.
 */
export async function parseEzeFile(filePath: string): Promise<ParsedEzeFile> {
  const source = await readFile(filePath, "utf8");
  return parseEzeSource(source, filePath);
}

/**
 * Materialise a parsed .eze file as an executable TS/JS file inside
 * `node_modules/.cache/eze/` and import it. The host runtime (tsx in dev,
 * native ESM for plain JS) handles transpilation via the file extension.
 *
 * The cache lives under node_modules so file watchers (tsx, nodemon, etc.)
 * ignore it by default. Filenames are deterministic (hash of source path)
 * so reloads reuse the same path instead of leaking a new file each time.
 */
export async function loadEzeModule(
  parsed: ParsedEzeFile,
): Promise<LoadedEzeModule> {
  const ext = parsed.language === "js"
    ? ".mjs"
    : parsed.language === "jsx"
      ? ".jsx"
      : parsed.language === "tsx"
        ? ".tsx"
        : ".ts";
  const cacheRoot = resolve(process.cwd(), "node_modules", ".cache", "eze");
  await mkdir(cacheRoot, { recursive: true });
  const hash = createHash("sha1")
    .update(resolve(parsed.filePath))
    .update("\n")
    .update(parsed.source)
    .digest("hex")
    .slice(0, 12);
  const safeName = basename(parsed.filePath, extname(parsed.filePath))
    .replace(/[^a-zA-Z0-9_-]/g, "_");
  const outFile = join(cacheRoot, `${safeName}.${hash}${ext}`);
  await writeFile(
    outFile,
    withJsxRuntime(parsed.source, outFile, parsed.filePath),
    "utf8",
  );

  const mod = await import(pathToFileURL(outFile).href);

  const handlers: Record<string, RequestHandler> = {};
  const middleware: Record<string, RequestHandler> = {};

  for (const route of parsed.routes) {
    const fn = mod[route.handlerName];
    if (typeof fn !== "function") {
      throw new Error(
        `[eze] ${parsed.filePath}: handler "${route.handlerName}" was declared by @route ${route.method} ${route.path} but no matching export was found.`,
      );
    }
    handlers[route.handlerName] = fn as RequestHandler;
  }

  for (const route of parsed.routes) {
    for (const name of route.middleware) {
      if (middleware[name]) continue;
      const fn = mod[name];
      if (typeof fn !== "function") {
        throw new Error(
          `[eze] ${parsed.filePath}: middleware "${name}" referenced via @middleware was not exported.`,
        );
      }
      middleware[name] = fn as RequestHandler;
    }
  }

  const component = typeof mod.default === "function"
    ? (mod.default as EzeComponent)
    : undefined;

  return { ...parsed, handlers, middleware, component };
}

function withJsxRuntime(source: string, outFile: string, sourceFile: string): string {
  const rewritten = rewriteServerImportSpecifiers(source, outFile, sourceFile);
  if (/^\s*import\s*{[^}]*\bh\b[^}]*}\s*from\s*["'][^"']+["']/m.test(rewritten)) {
    return `/** @jsx h */\n/** @jsxFrag Fragment */\n${rewritten}`;
  }
  const runtimePath = resolve(process.cwd(), "core", "ezeJsx.js");
  let importPath = relative(dirname(outFile), runtimePath).split(sep).join(posix.sep);
  if (!importPath.startsWith(".")) importPath = "./" + importPath;
  return `/** @jsx h */\n/** @jsxFrag Fragment */\nimport { h, Fragment } from "${importPath}";\n${rewritten}`;
}

function rewriteServerImportSpecifiers(
  source: string,
  outFile: string,
  sourceFile: string,
): string {
  return source.replace(
    /(from\s*["']|import\s*\(\s*["'])(\.{1,2}\/[^"']+)(["'])/g,
    (match, prefix: string, specifier: string, suffix: string) => {
      const resolved = resolveOriginalImport(sourceFile, specifier);
      if (!resolved) return match;

      const srcRuntime = resolve(process.cwd(), "src", "eze.ts");
      const target = resolved === srcRuntime
        ? resolve(process.cwd(), "core", "ezeJsx.js")
        : resolved;
      let rewritten = relative(dirname(outFile), target).split(sep).join(posix.sep);
      if (!rewritten.startsWith(".")) rewritten = "./" + rewritten;
      return `${prefix}${rewritten}${suffix}`;
    },
  );
}

function resolveOriginalImport(sourceFile: string, specifier: string): string | null {
  if (/[?#]/.test(specifier)) return null;

  const resolved = resolve(dirname(sourceFile), specifier);
  if (existsSync(resolved)) return resolved;

  for (const ext of [".ts", ".tsx", ".js", ".jsx", ".eze"]) {
    if (existsSync(`${resolved}${ext}`)) return `${resolved}${ext}`;
  }

  for (const ext of [".ts", ".tsx", ".js", ".jsx", ".eze"]) {
    const indexFile = join(resolved, `index${ext}`);
    if (existsSync(indexFile)) return indexFile;
  }

  return null;
}

export function deriveRouteFromFilename(
  baseDir: string,
  filePath: string,
): string {
  const rel = filePath.startsWith(baseDir + sep)
    ? filePath.slice(baseDir.length + 1)
    : filePath;
  return fileToRoutePath(rel);
}

/** Exposed for tests — joins a base prefix with a per-file route. */
export function joinRoutes(prefix: string, filePathRoute: string): string {
  if (!prefix || prefix === "/") return filePathRoute;
  if (filePathRoute === "/") return prefix;
  return (
    prefix.replace(/\/$/, "") + (filePathRoute.startsWith("/") ? "" : "/") +
    filePathRoute
  );
}

// dirname is imported above so it can be used by callers; suppress unused warning.
void dirname;
