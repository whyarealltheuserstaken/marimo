# Copyright 2026 Marimo. All rights reserved.
"""Notebook files read as documents, and host edits delivered to the editor and kernel."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest

from marimo._ast.cell import CellConfig
from marimo._core import protocol
from marimo._core.document import Document, DocumentCell
from marimo._messaging.notebook import (
    NotebookCell,
    NotebookDocument,
    ReorderCells,
    SetCode,
)
from marimo._messaging.notification import (
    NotebookDocumentTransactionNotification,
)
from marimo._runtime.commands import ExecuteCellCommand
from marimo._server.app_defaults import AppDefaults
from marimo._server.host.document import (
    apply_to_document,
    apply_to_session,
    from_file,
    from_file_manager,
    to_notebook_cell,
)
from marimo._session.notebook import AppFileManager
from marimo._session.notebook.writer import NotebookWriter, cells_to_ir
from marimo._types.ids import CellId_t
from tests._runtime._helpers.session import mocked_kernel_session
from tests._server.host.conftest import FakeSession
from tests.performance import assert_call_budget, assert_no_cell_compilation

if TYPE_CHECKING:
    from pathlib import Path

_PYTHON = '''
import marimo

app = marimo.App(width="medium")

with app.setup:
    import math


@app.function
def double(x):
    return 2 * x


@app.cell(hide_code=True)
def _():
    double(math.pi)
    return


app._unparsable_cell(
    r"""
    z = (
    """,
    name="broken"
)
'''

_MARKDOWN = """---
title: Notebook
author: someone
---

# Heading

```python {.marimo}
x = 1
```
"""


@pytest.mark.parametrize(
    ("name", "text"), [("notebook.py", _PYTHON), ("notebook.md", _MARKDOWN)]
)
def test_a_file_reads_as_the_document_a_session_loads(
    tmp_path, name: str, text: str
) -> None:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")

    cells, app_config = from_file(str(path))

    # TODO(MO-7927): A session loads the file itself and mints the ids
    # again, so the two must agree until it starts from this document.
    session_cells, session_config = from_file_manager(
        AppFileManager(str(path))
    )
    assert Document(cells, app_config) == Document(
        session_cells, session_config
    )


def test_reading_a_file_compiles_no_cell(tmp_path) -> None:
    path = tmp_path / "notebook.py"
    path.write_text(_PYTHON, encoding="utf-8")

    with assert_no_cell_compilation():
        cells, _ = from_file(str(path))

    assert [cell.name for cell in cells] == ["setup", "*double", "_", "broken"]


def test_an_empty_file_reads_as_one_empty_cell_with_the_defaults(
    tmp_path,
) -> None:
    path = tmp_path / "notebook.py"
    path.write_text("", encoding="utf-8")

    cells, app_config = from_file(str(path), AppDefaults(width="full"))

    assert [(cell.id, cell.code) for cell in cells] == [("Hbol", "")]
    assert app_config == {"width": "full"}


def test_deleting_all_cells_broadcasts_the_final_order() -> None:
    session = FakeSession()
    session.document = NotebookDocument(
        [NotebookCell(CellId_t("a"), "x = 1", "_", CellConfig())]
    )
    document = Document([], {})

    apply_to_session(session, document)  # type: ignore[arg-type]

    notification = session.notifications[0]
    assert isinstance(notification, NotebookDocumentTransactionNotification)
    # The editor guards the last deletion; the final ordering must clear it.
    assert notification.transaction.changes[-1] == ReorderCells(cell_ids=())
    assert session.document.cell_ids == []


@pytest.mark.parametrize("edited_earlier", [False, True])
async def test_enabling_a_cell_runs_the_code_the_kernel_holds(
    edited_earlier: bool,
) -> None:
    cell_id = CellId_t("a")
    old_code, new_code = 'print("old")', 'print("new")'
    session = FakeSession()
    # The edit changes the code and enables the cell, or an earlier edit
    # changed the code, which the kernel did not take, and this one enables.
    session.document = NotebookDocument(
        [
            NotebookCell(
                cell_id,
                new_code if edited_earlier else old_code,
                "_",
                CellConfig(disabled=True),
            )
        ]
    )
    document = Document([DocumentCell(cell_id, new_code)], {})

    with mocked_kernel_session(
        configs={cell_id: CellConfig(disabled=True)}
    ) as runtime:
        await runtime.kernel.run(
            [ExecuteCellCommand(cell_id=cell_id, code=old_code)]
        )
        apply_to_session(session, document)  # type: ignore[arg-type]
        for command in session.commands:
            await runtime.kernel.handle_message(command)

        assert "".join(runtime.stdout.messages) == "old\n"


@pytest.mark.parametrize(
    "delete_dependent", [True, False], ids=["delete", "disable"]
)
async def test_deleted_or_disabled_cells_do_not_run_during_an_edit(
    delete_dependent: bool,
) -> None:
    first, second = CellId_t("a"), CellId_t("b")
    code = (
        'print("ran")\ntry:\n    result = x\nexcept NameError:\n    result = 0'
    )
    session = FakeSession()
    session.document = NotebookDocument(
        [
            NotebookCell(first, "x = 1", "_", CellConfig()),
            NotebookCell(second, code, "_", CellConfig()),
        ]
    )
    cells = (
        []
        if delete_dependent
        else [
            DocumentCell(
                second,
                code,
                config=protocol.CellConfig(
                    column=None,
                    disabled=True,
                    hide_code=False,
                    expand_output=False,
                ),
            )
        ]
    )
    document = Document(cells, {})

    with mocked_kernel_session() as runtime:
        await runtime.kernel.run(
            [
                ExecuteCellCommand(cell_id=first, code="x = 1"),
                ExecuteCellCommand(cell_id=second, code=code),
            ]
        )
        runtime.stdout.messages.clear()
        apply_to_session(session, document)  # type: ignore[arg-type]
        for command in session.commands:
            await runtime.kernel.handle_message(command)

        assert runtime.stdout.messages == []


_HEADER_COMMENT_NOTEBOOK = """\
import marimo

app = marimo.App()


@app.cell  # pragma: no cover
def _():  # type: ignore
    x = 1
    return (x,)
"""


def _assert_header_comments(contents: str) -> None:
    assert "@app.cell  # pragma: no cover" in contents
    assert "def _():  # type: ignore" in contents


def test_host_document_keeps_header_comments(tmp_path: Path) -> None:
    path = tmp_path / "notebook.py"
    path.write_text(_HEADER_COMMENT_NOTEBOOK, encoding="utf-8")

    file_cells, _ = from_file(str(path))
    manager_cells, _ = from_file_manager(AppFileManager(str(path)))
    notebook_cell = to_notebook_cell(file_cells[0])

    assert file_cells[0].decorator_comment == "# pragma: no cover"
    assert file_cells[0].signature_comment == "# type: ignore"
    assert manager_cells[0].decorator_comment == "# pragma: no cover"
    assert manager_cells[0].signature_comment == "# type: ignore"
    assert notebook_cell.decorator_comment == "# pragma: no cover"
    assert notebook_cell.signature_comment == "# type: ignore"


def test_wasm_save_keeps_header_comments(tmp_path: Path) -> None:
    path = tmp_path / "notebook.py"
    path.write_text(_HEADER_COMMENT_NOTEBOOK, encoding="utf-8")
    writer = NotebookWriter()

    def save() -> str:
        cells, app_config = from_file(str(path))
        ir = cells_to_ir(
            (to_notebook_cell(cell) for cell in cells),
            app_config,
        )
        contents = writer.write_ir(path, notebook=ir, persist=False)
        path.write_text(contents, encoding="utf-8")
        return contents

    first = save()
    _assert_header_comments(first)
    second = save()
    _assert_header_comments(second)
    assert second == first


@pytest.mark.parametrize("cell_count", [10, 500])
def test_an_edit_looks_up_no_cell_by_scanning_the_document(
    cell_count: int,
) -> None:
    ids = [CellId_t(f"c{i}") for i in range(cell_count)]
    current = NotebookDocument(
        [NotebookCell(cell_id, "x = 1", "_", CellConfig()) for cell_id in ids]
    )
    document = Document(
        [
            DocumentCell(protocol.CellId(cell_id), "x = 1")
            for cell_id in ids[:-1]
        ]
        + [DocumentCell(protocol.CellId(ids[-1]), "x = 2")],
        {},
    )

    with assert_call_budget({NotebookDocument.get: 0}):
        transaction, _ = apply_to_document(current, document)

    assert transaction is not None
    assert transaction.changes == (SetCode(cell_id=ids[-1], code="x = 2"),)
