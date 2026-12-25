"""The follow_up_issues table in history.db and the store over it."""

import sqlite3

import pytest

from app.core.linked_issue import IssueRef
from app.repositories import linked_issue_store as issues
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"


def _follow_up():
    return log_store.create_follow_up(
        log_store.NewFollowUp("fix-later", "Cache"), log_store.NewEvent("flagged", "you"), NOW
    )["id"]


def _ref(number=1, repo="alice/mock-app", host="github.com"):
    return IssueRef("github", host, repo, number)


def test_a_new_store_has_the_strict_table_and_its_indexes(isolated_db):
    with connection.connect_history():
        pass

    conn = sqlite3.connect(paths.history_db_path())
    try:
        assert {r[1]: r[5] for r in conn.execute("PRAGMA table_list")}["follow_up_issues"] == 1
        indexes = {r[1] for r in conn.execute("PRAGMA index_list(follow_up_issues)")}
    finally:
        conn.close()
    assert indexes == {"follow_up_issues_once", "follow_up_issues_by_follow_up"}


def test_lists_each_follow_ups_issues_in_the_order_they_were_linked(isolated_db):
    first, second, without = _follow_up(), _follow_up(), _follow_up()
    issues.add(first, _ref(9), NOW)
    issues.add(second, _ref(5), NOW)
    issues.add(first, _ref(2), NOW)

    listed = issues.list_by_follow_ups([first, second, without])

    assert {key: [r["issue_number"] for r in rows] for key, rows in listed.items()} == {first: [9, 2], second: [5]}
    row = listed[first][0]
    assert (row["issue_status"], row["issue_title"], row["check_error"], row["checked_at"]) == (
        "not-checked", "", "", None,
    )
    assert issues.list_by_follow_ups([]) == {}


@pytest.mark.parametrize(
    "again",
    [_ref(), _ref(repo="Alice/Mock-App"), _ref(host="GitHub.com")],
    ids=["same", "repo case", "host case"],
)
def test_refuses_an_issue_that_is_already_linked(isolated_db, again):
    follow_up_id = _follow_up()
    issues.add(follow_up_id, _ref(), NOW)

    with pytest.raises(sqlite3.IntegrityError):
        issues.add(follow_up_id, again, NOW)

    assert len(issues.list_by_follow_ups([follow_up_id])[follow_up_id]) == 1


def test_a_removed_issue_is_left_out_and_can_be_linked_again(isolated_db):
    follow_up_id = _follow_up()
    removed = issues.add(follow_up_id, _ref(), NOW)
    with connection.connect_history() as conn:
        conn.execute("UPDATE follow_up_issues SET deleted_at = ? WHERE id = ?", (NOW, removed["id"]))

    assert issues.list_by_follow_ups([follow_up_id]) == {}
    assert issues.add(follow_up_id, _ref(), NOW)["id"] != removed["id"]


@pytest.mark.parametrize(
    "column, value", [("issue_status", "merged"), ("check_error", "timeout"), ("provider", "jira")]
)
def test_the_table_refuses_an_unknown_value(isolated_db, column, value):
    row = issues.add(_follow_up(), _ref(), NOW)

    with pytest.raises(sqlite3.IntegrityError), connection.connect_history() as conn:
        conn.execute(f"UPDATE follow_up_issues SET {column} = ? WHERE id = ?", (value, row["id"]))


def test_refuses_an_issue_of_an_unknown_follow_up(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        issues.add(999, _ref(), NOW)


def test_add_joins_the_callers_transaction(isolated_db):
    follow_up_id = _follow_up()

    with pytest.raises(RuntimeError), connection.connect_history() as conn:
        issues.add(follow_up_id, _ref(), NOW, conn)
        raise RuntimeError("the caller fails")

    assert issues.list_by_follow_ups([follow_up_id]) == {}
