/* Copyright 2026 Marimo. All rights reserved. */
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { store } from "@/core/state/jotai";
import { cwdAtom, filenameAtom } from "../file-state";
import {
  relocatedOpenNotebookPath,
  syncOpenNotebookPathAfterMove,
} from "../open-notebook-path";

describe("relocatedOpenNotebookPath", () => {
  it("returns the new path when the open notebook is renamed", () => {
    expect(relocatedOpenNotebookPath("/ws/a.py", "/ws/a.py", "/ws/b.py")).toBe(
      "/ws/b.py",
    );
  });

  it("keeps an absolute single-file path absolute after rename", () => {
    expect(
      relocatedOpenNotebookPath(
        "/ws/notebook.py",
        "/ws/notebook.py",
        "/ws/renamed.py",
        "/ws",
      ),
    ).toBe("/ws/renamed.py");
  });

  it("relocates a notebook moved into a subdirectory", () => {
    expect(
      relocatedOpenNotebookPath("/ws/a.py", "/ws/a.py", "/ws/nested/a.py"),
    ).toBe("/ws/nested/a.py");
  });

  it("relocates a notebook when its parent directory is renamed", () => {
    expect(
      relocatedOpenNotebookPath("/ws/folder/a.py", "/ws/folder", "/ws/renamed"),
    ).toBe("/ws/renamed/a.py");
  });

  it("keeps a relative filename relative when cwd is the workspace root", () => {
    expect(
      relocatedOpenNotebookPath("a.py", "/ws/a.py", "/ws/b.py", "/ws"),
    ).toBe("b.py");
  });

  it("relocates a directory-mode nested filename after a file rename", () => {
    expect(
      relocatedOpenNotebookPath(
        "folder/nested.py",
        "/ws/folder/nested.py",
        "/ws/folder/renamed.py",
        "/ws/folder",
      ),
    ).toBe("folder/renamed.py");
  });

  it("relocates a directory-mode nested filename after a parent-directory rename", () => {
    expect(
      relocatedOpenNotebookPath(
        "folder/nested.py",
        "/ws/folder",
        "/ws/renamed",
        "/ws/folder",
      ),
    ).toBe("renamed/nested.py");
  });

  it("relocates a multi-level directory-mode filename after a parent rename", () => {
    expect(
      relocatedOpenNotebookPath(
        "a/b/nested.py",
        "/ws/a/b",
        "/ws/a/renamed",
        "/ws/a/b",
      ),
    ).toBe("a/renamed/nested.py");
  });

  it("relocates a multi-level directory-mode filename after an ancestor rename", () => {
    expect(
      relocatedOpenNotebookPath(
        "a/b/nested.py",
        "/ws/a",
        "/ws/renamed",
        "/ws/a/b",
      ),
    ).toBe("renamed/b/nested.py");
  });

  it("does not change the open notebook when an unrelated file is renamed", () => {
    expect(
      relocatedOpenNotebookPath("/ws/a.py", "/ws/other.py", "/ws/renamed.py"),
    ).toBeNull();
  });

  it("does not treat a same-named notebook in another directory as the open file", () => {
    expect(
      relocatedOpenNotebookPath(
        "notebook.py",
        "/ws/subdir/notebook.py",
        "/ws/subdir/renamed.py",
        "/ws",
      ),
    ).toBeNull();
  });

  it("does not match a relative filename to an unrelated absolute path when cwd is null", () => {
    expect(
      relocatedOpenNotebookPath(
        "notebook.py",
        "/other/notebook.py",
        "/other/renamed.py",
      ),
    ).toBeNull();
  });

  it("does not match a directory-mode relative filename without a resolvable cwd", () => {
    expect(
      relocatedOpenNotebookPath(
        "folder/nested.py",
        "/ws/folder/nested.py",
        "/ws/folder/renamed.py",
      ),
    ).toBeNull();
  });

  it("leaves unnamed notebooks unchanged", () => {
    expect(relocatedOpenNotebookPath(null, "/ws/a.py", "/ws/b.py")).toBeNull();
  });

  it("applies repeated directory-mode renames from A to B to C", () => {
    const afterFirst = relocatedOpenNotebookPath(
      "folder/a.py",
      "/ws/folder/a.py",
      "/ws/folder/b.py",
      "/ws/folder",
    );
    expect(afterFirst).toBe("folder/b.py");
    expect(
      relocatedOpenNotebookPath(
        afterFirst,
        "/ws/folder/b.py",
        "/ws/folder/c.py",
        "/ws/folder",
      ),
    ).toBe("folder/c.py");
  });
});

describe("syncOpenNotebookPathAfterMove", () => {
  const originalTitle = document.title;
  const originalUrl = window.location.href;

  beforeEach(() => {
    store.set(filenameAtom, "/ws/a.py");
    store.set(cwdAtom, "/ws");
    document.title = "a.py";
    const url = new URL(window.location.href);
    url.searchParams.set("file", "/ws/a.py");
    window.history.replaceState({}, "", url.toString());
  });

  afterEach(() => {
    store.set(filenameAtom, null);
    store.set(cwdAtom, null);
    document.title = originalTitle;
    window.history.replaceState({}, "", originalUrl);
  });

  it("updates filename, title, and URL after the open notebook is renamed", () => {
    syncOpenNotebookPathAfterMove("/ws/a.py", "/ws/b.py");

    expect(store.get(filenameAtom)).toBe("/ws/b.py");
    expect(document.title).toBe("b.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "/ws/b.py",
    );
  });

  it("updates the open notebook when a parent directory is renamed", () => {
    store.set(filenameAtom, "/ws/folder/a.py");
    store.set(cwdAtom, "/ws/folder");

    syncOpenNotebookPathAfterMove("/ws/folder", "/ws/renamed");

    expect(store.get(filenameAtom)).toBe("/ws/renamed/a.py");
    expect(store.get(cwdAtom)).toBe("/ws/renamed");
    expect(document.title).toBe("a.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "/ws/renamed/a.py",
    );
  });

  it("updates directory-mode nested filename, cwd, title, and URL after a file rename", () => {
    store.set(filenameAtom, "folder/nested.py");
    store.set(cwdAtom, "/ws/folder");
    document.title = "nested.py";
    const url = new URL(window.location.href);
    url.searchParams.set("file", "folder/nested.py");
    window.history.replaceState({}, "", url.toString());

    syncOpenNotebookPathAfterMove(
      "/ws/folder/nested.py",
      "/ws/folder/renamed.py",
    );

    expect(store.get(filenameAtom)).toBe("folder/renamed.py");
    expect(store.get(cwdAtom)).toBe("/ws/folder");
    expect(document.title).toBe("renamed.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "folder/renamed.py",
    );
  });

  it("updates directory-mode nested filename, cwd, title, and URL after a parent-directory rename", () => {
    store.set(filenameAtom, "folder/nested.py");
    store.set(cwdAtom, "/ws/folder");
    document.title = "nested.py";
    const url = new URL(window.location.href);
    url.searchParams.set("file", "folder/nested.py");
    window.history.replaceState({}, "", url.toString());

    syncOpenNotebookPathAfterMove("/ws/folder", "/ws/renamed");

    expect(store.get(filenameAtom)).toBe("renamed/nested.py");
    expect(store.get(cwdAtom)).toBe("/ws/renamed");
    expect(document.title).toBe("nested.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "renamed/nested.py",
    );
  });

  it("does not change editor state when an unrelated file is renamed", () => {
    syncOpenNotebookPathAfterMove("/ws/other.py", "/ws/renamed.py");

    expect(store.get(filenameAtom)).toBe("/ws/a.py");
    expect(document.title).toBe("a.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "/ws/a.py",
    );
  });

  it("does not change a relative filename when cwd is null and only the basename matches", () => {
    store.set(filenameAtom, "notebook.py");
    store.set(cwdAtom, null);
    document.title = "notebook.py";
    const url = new URL(window.location.href);
    url.searchParams.set("file", "notebook.py");
    window.history.replaceState({}, "", url.toString());

    syncOpenNotebookPathAfterMove("/other/notebook.py", "/other/renamed.py");

    expect(store.get(filenameAtom)).toBe("notebook.py");
    expect(document.title).toBe("notebook.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "notebook.py",
    );
  });

  it("is a no-op for unnamed notebooks", () => {
    store.set(filenameAtom, null);
    document.title = "Untitled Notebook";

    syncOpenNotebookPathAfterMove("/ws/a.py", "/ws/b.py");

    expect(store.get(filenameAtom)).toBeNull();
    expect(document.title).toBe("Untitled Notebook");
  });

  it("applies repeated renames", () => {
    syncOpenNotebookPathAfterMove("/ws/a.py", "/ws/b.py");
    syncOpenNotebookPathAfterMove("/ws/b.py", "/ws/c.py");

    expect(store.get(filenameAtom)).toBe("/ws/c.py");
    expect(document.title).toBe("c.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "/ws/c.py",
    );
  });

  it("applies repeated directory-mode renames", () => {
    store.set(filenameAtom, "folder/a.py");
    store.set(cwdAtom, "/ws/folder");
    document.title = "a.py";
    const url = new URL(window.location.href);
    url.searchParams.set("file", "folder/a.py");
    window.history.replaceState({}, "", url.toString());

    syncOpenNotebookPathAfterMove("/ws/folder/a.py", "/ws/folder/b.py");
    syncOpenNotebookPathAfterMove("/ws/folder/b.py", "/ws/folder/c.py");

    expect(store.get(filenameAtom)).toBe("folder/c.py");
    expect(store.get(cwdAtom)).toBe("/ws/folder");
    expect(document.title).toBe("c.py");
    expect(new URL(window.location.href).searchParams.get("file")).toBe(
      "folder/c.py",
    );
  });
});
