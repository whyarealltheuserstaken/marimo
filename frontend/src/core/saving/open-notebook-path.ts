/* Copyright 2026 Marimo. All rights reserved. */

import { Paths } from "@/utils/paths";
import { updateQueryParams } from "@/utils/urls";
import { getAppConfig } from "../config/config";
import { KnownQueryParams } from "../constants";
import { store } from "../state/jotai";
import { PyodideRouter } from "../wasm/router";
import { isWasm } from "../wasm/utils";
import { cwdAtom, filenameAtom } from "./file-state";

function normalizePath(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "");
}

function pathDelimiter(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

function joinPath(parent: string, child: string): string {
  const delimiter = pathDelimiter(parent);
  const trimmedParent = parent.replace(/[/\\]+$/, "");
  const trimmedChild = child.replace(/^[/\\]+/, "");
  return `${trimmedParent}${delimiter}${trimmedChild}`;
}

function pathsEqual(left: string, right: string): boolean {
  return normalizePath(left) === normalizePath(right);
}

/**
 * Directory mode stores a workspace-relative filename and the notebook's
 * parent directory as cwd. The workspace root is cwd minus dirname(filename).
 */
function workspaceRootForRelativeFilename(
  filename: string,
  cwd: string,
): string | null {
  const normalizedCwd = normalizePath(cwd);
  const filenameDirectory = normalizePath(Paths.dirname(filename));
  if (filenameDirectory === "" || filenameDirectory === ".") {
    return normalizedCwd;
  }
  if (normalizedCwd === filenameDirectory) {
    return ".";
  }
  const suffix = `/${filenameDirectory}`;
  if (!normalizedCwd.endsWith(suffix)) {
    return null;
  }
  const root = normalizedCwd.slice(0, -suffix.length);
  return root === "" ? "/" : root;
}

function resolveOpenNotebookPath(filename: string, cwd: string | null): string {
  if (Paths.isAbsolute(filename) || cwd === null) {
    return filename;
  }
  const root = workspaceRootForRelativeFilename(filename, cwd);
  if (root === null) {
    return filename;
  }
  return joinPath(root, filename);
}

function relativeToDirectory(path: string, directory: string): string | null {
  const current = normalizePath(path);
  const parent = normalizePath(directory);
  if (current === parent) {
    return "";
  }
  if (current.startsWith(`${parent}/`)) {
    return current.slice(parent.length + 1);
  }
  return null;
}

function relocateResolvedPath(
  path: string,
  movedFrom: string,
  movedTo: string,
): string | null {
  if (pathsEqual(path, movedFrom)) {
    return movedTo;
  }
  const relative = relativeToDirectory(path, movedFrom);
  if (relative === null) {
    return null;
  }
  return relative === "" ? movedTo : joinPath(movedTo, relative);
}

function preserveFilenameStyle(
  original: string,
  relocated: string,
  cwd: string | null,
): string {
  if (Paths.isAbsolute(original) || cwd === null) {
    return relocated;
  }
  const root = workspaceRootForRelativeFilename(original, cwd);
  if (root === null) {
    return relocated;
  }
  const relative = relativeToDirectory(relocated, root);
  return relative === null || relative === "" ? relocated : relative;
}

interface RelocatedOpenNotebook {
  filename: string;
  absolutePath: string;
}

function relocateOpenNotebook(
  currentFilename: string,
  movedFrom: string,
  movedTo: string,
  cwd: string | null,
): RelocatedOpenNotebook | null {
  const resolved = resolveOpenNotebookPath(currentFilename, cwd);
  const relocated = relocateResolvedPath(resolved, movedFrom, movedTo);
  if (relocated === null) {
    return null;
  }
  return {
    filename: preserveFilenameStyle(currentFilename, relocated, cwd),
    absolutePath: relocated,
  };
}

/**
 * If a filesystem rename or move affected the open notebook, return its
 * new path. Unnamed notebooks and unrelated files return `null`.
 */
export function relocatedOpenNotebookPath(
  currentFilename: string | null,
  movedFrom: string,
  movedTo: string,
  cwd: string | null = null,
): string | null {
  if (currentFilename === null) {
    return null;
  }
  return (
    relocateOpenNotebook(currentFilename, movedFrom, movedTo, cwd)?.filename ??
    null
  );
}

/**
 * After a successful file-panel rename or move, keep the open notebook's
 * filename, title, and URL aligned with the new path.
 */
export function syncOpenNotebookPathAfterMove(
  movedFrom: string,
  movedTo: string,
): void {
  const current = store.get(filenameAtom);
  const cwd = store.get(cwdAtom);
  if (current === null) {
    return;
  }

  const relocated = relocateOpenNotebook(current, movedFrom, movedTo, cwd);
  if (relocated === null || relocated.filename === current) {
    return;
  }

  store.set(filenameAtom, relocated.filename);
  if (cwd !== null && Paths.isAbsolute(relocated.absolutePath)) {
    const nextDirectory = Paths.dirname(relocated.absolutePath);
    if (nextDirectory !== "" && nextDirectory !== cwd) {
      store.set(cwdAtom, nextDirectory);
    }
  }

  const appConfig = getAppConfig();
  document.title =
    appConfig.app_title ||
    Paths.basename(relocated.filename) ||
    "Untitled Notebook";

  if (isWasm()) {
    PyodideRouter.setFilename(relocated.filename);
    return;
  }

  updateQueryParams((params) => {
    params.set(KnownQueryParams.filePath, relocated.filename);
  });
}
