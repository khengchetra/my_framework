# Eze Language Support for VS Code

This local extension teaches VS Code about `.eze` files.

It provides:

- `.eze` language association
- HTML and TypeScript/TSX syntax highlighting through VS Code's built-in grammars
- Special highlighting for `// @lang`, `// @route`, and `// @middleware`
- Bracket matching, auto-closing pairs, comments, and folding markers
- Light and dark `.eze` file icons through the `Eze File Icons` icon theme

## Install Locally

From the project root:

```bash
sh tools/vscode-eze/install.sh
```

Then restart VS Code and open any `.eze` file.

For the file icon, run `Preferences: File Icon Theme` from the Command Palette and choose `Eze File Icons`.

## Develop

You can also open this folder directly in VS Code extension development mode:

```bash
code tools/vscode-eze
```

Then press `F5` to launch an Extension Development Host.
