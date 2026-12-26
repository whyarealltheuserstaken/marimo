# Copyright 2026 Marimo. All rights reserved.
from __future__ import annotations

from typing import TYPE_CHECKING

from marimo._utils.files import relocated_path_after_move

if TYPE_CHECKING:
    from pathlib import Path


def test_relocated_path_after_file_rename(tmp_path: Path) -> None:
    source = tmp_path / "a.py"
    destination = tmp_path / "b.py"
    assert relocated_path_after_move(
        str(source), str(source), str(destination)
    ) == str(destination)


def test_relocated_path_after_directory_rename(tmp_path: Path) -> None:
    source = tmp_path / "folder"
    destination = tmp_path / "renamed"
    notebook = source / "nested" / "a.py"
    assert relocated_path_after_move(
        str(notebook), str(source), str(destination)
    ) == str(destination / "nested" / "a.py")


def test_relocated_path_ignores_unrelated_files(tmp_path: Path) -> None:
    notebook = tmp_path / "a.py"
    other = tmp_path / "other.py"
    assert (
        relocated_path_after_move(
            str(notebook), str(other), str(tmp_path / "renamed.py")
        )
        is None
    )


def test_relocated_path_does_not_match_similar_prefixes(
    tmp_path: Path,
) -> None:
    notebook = tmp_path / "folder2" / "a.py"
    assert (
        relocated_path_after_move(
            str(notebook),
            str(tmp_path / "folder"),
            str(tmp_path / "renamed"),
        )
        is None
    )
