# Eze.js

A lightweight, file-based routing web framework on top of Express. Drop `.eze` files into `src/pages/`, declare routes with simple `@route` decorators, and Eze wires up Express for you.

## Features

- **File-based routing** — directory tree maps directly to URL structure
- **Decorator-style annotations** — `// @route GET /path` and `// @middleware fn`
- **Dynamic segments** — `[id].eze` becomes `:id`; `[...rest].eze` becomes `*`
- **Multiple routes per file** — colocate related handlers (list/show/create/update/delete)
- **TypeScript and JavaScript** — pick per-file via `// @lang ts` or `// @lang js`
- **Tailwind CSS built-in** — pre-configured with a watcher in `npm run dev`
- **Standard Express middleware** — under the hood, it's just Express

## Quick start

```bash
npm install
npm run dev
```

The dev server boots on `http://localhost:3000` and prints every registered route.

## Create a New App

This repo includes a starter CLI package at `packages/create-eze`. After publishing
that package to npm as `create-eze`, users can scaffold an app with:

```bash
npm create eze@latest my-eze-app
cd my-eze-app
npm install
npm run dev
```

## Project layout

```
.
├── eze.config.ts        # server config (port, host, dir paths)
├── tailwind.config.js   # Tailwind content globs and theme
├── postcss.config.js    # PostCSS pipeline (Tailwind plugin)
├── src/
│   ├── pages/           # browser-facing routes mounted at /
│   │   └── *.eze        # additional routes
│   ├── index.eze        # main HTML shell served at /
│   └── styles/
│       └── input.css    # @tailwind base/components/utilities + @layer
├── core/                # Eze parser and Express server internals
├── public/              # static assets, served at /
│   └── styles.css       # generated bundle (gitignored)
```

## Anatomy of a `.eze` file

For page files, write a TSX-like component:

```tsx
export default function About() {
  return (
    <main>
      <h1>About</h1>
      <p>This route is loaded from src/pages/about.eze.</p>
    </main>
  );
}
```

You can still write Express-style route handlers when you need request/response control:

```ts
// @lang ts
import type { Request, Response, NextFunction } from "express";

export const requireAuth = (req: Request, res: Response, next: NextFunction) => {
  if (!req.headers.authorization) return res.status(401).end();
  next();
};

// @route GET /
export const list = async (_req: Request, res: Response) => {
  res.json({ ok: true });
};

// @route POST /
// @middleware requireAuth
export const create = async (req: Request, res: Response) => {
  res.status(201).json(req.body);
};
```

Rules:

- A `// @route METHOD PATH` comment immediately above an `export const`/`export function` binds that export as the handler.
- Optional `// @middleware name1 name2` attaches exported functions as middleware (executed in order, before the handler).
- The path on `@route` is **relative to the file's mount point**. Use `/` to mean "the file's own URL".
- `// @lang ts` / `// @lang js` selects the source language. Defaults to TypeScript.

## Dynamic routes

Filename brackets become Express params:

| File path                   | Route                  |
| --------------------------- | ---------------------- |
| `src/index.eze`             | `/`                    |
| `src/pages/about.eze`       | `/about`               |
| `src/pages/posts/[id].eze`  | `/posts/:id`           |
| `src/pages/files/[...path].eze` | `/files/*`         |

## Try it

```bash
curl http://localhost:3000/
```

## Scripts

| Command             | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `npm run dev`       | Runs Tailwind watcher + `tsx watch` server in parallel          |
| `npm run dev:css`   | Tailwind watcher only                                           |
| `npm run dev:server`| `tsx watch` server only                                         |
| `npm run build:css` | Build minified `public/styles.css`                              |
| `npm run build`     | Build CSS, then compile TypeScript to `dist/`                   |
| `npm start`         | Run the compiled build                                          |

## VS Code support

This repo includes a local VS Code language extension for `.eze` files at [tools/vscode-eze](tools/vscode-eze).

Install it with:

```bash
sh tools/vscode-eze/install.sh
```

After restarting VS Code, `.eze` files get TypeScript syntax coloring, highlighted `// @route`, `// @middleware`, and `// @lang` directives, bracket matching, and an optional file icon theme named `Eze File Icons`.

## Tailwind CSS

Tailwind is wired up out of the box:

- Source CSS lives at [src/styles/input.css](src/styles/input.css) — add custom `@layer` components there.
- Tailwind scans `src/pages/**/*.eze` and `src/**/*.{ts,js}` for class names. Edit [tailwind.config.js](tailwind.config.js) to extend the `content` globs or theme.
- The compiled bundle is emitted to `public/styles.css` and served at `/styles.css` (the `public/` directory is mounted as a static root).
- Reference it from your `.eze` HTML responses with `<link rel="stylesheet" href="/styles.css" />`.

`npm run dev` runs the watcher and the server together — edit a class in any `.eze` file and the CSS rebuilds automatically.

## Configuration

Edit `eze.config.ts`:

```ts
export default {
  port: 3000,
  host: "0.0.0.0",
  pagesDir: "src/pages",
  appFile: "src/index.eze",
  apiDir: "src/api",
  apiPrefix: "/api",
  verbose: true,
};
```

## How it works

1. `EzeServer.loadAll()` serves `src/index.eze` at `/`, then walks `src/pages/` and, if present, `src/api/`.
2. Each `.eze` file is parsed by `ezeParser` — `@route` / `@middleware` comments are extracted, the body is preserved as plain TS/JS.
3. The cleaned source is materialised in a temp directory and dynamically `import()`-ed (transpilation handled by `tsx` in dev, native ESM at runtime in build).
4. An Express `Router` is created per file and mounted at the path derived from the file's location.
