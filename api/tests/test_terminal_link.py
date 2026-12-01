"""Linking a portal terminal to the Live entry it runs: by id, then by process ancestry."""

from app.domain.terminal_link import MAX_ANCESTORS, link_live_to_terminals


def portal(terminal_id, pid, status="running"):
    return {"id": terminal_id, "pid": pid, "status": status}


def live(session_id, pid):
    return {"session_id": session_id, "pid": pid}


def test_a_live_session_whose_id_is_the_terminal_id_links_without_any_process_lookup():
    assert link_live_to_terminals([live("t1", 10)], [portal("t1", 99)], {}) == {"t1": "t1"}


def test_a_live_pid_below_the_portal_pid_links_whatever_the_ids():
    parents = {700: 650, 650: 500}

    links = link_live_to_terminals([live("claude-id", 700)], [portal("t9", 500)], parents)

    assert links == {"claude-id": "t9"}


def test_the_portal_pid_itself_links():
    assert link_live_to_terminals([live("c", 500)], [portal("t9", 500)], {}) == {"c": "t9"}


def test_an_unrelated_live_session_and_an_exited_portal_session_do_not_link():
    parents = {700: 650, 650: 500}

    assert link_live_to_terminals([live("c", 800)], [portal("t9", 500)], parents) == {}
    assert link_live_to_terminals([live("c", 700)], [portal("t9", 500, "exited")], parents) == {}


def test_a_cycle_in_the_process_snapshot_ends_the_walk():
    assert link_live_to_terminals([live("c", 1)], [portal("t", 99)], {1: 2, 2: 1}) == {}


def test_a_chain_longer_than_the_bound_does_not_link():
    parents = {n: n + 1 for n in range(1, MAX_ANCESTORS + 5)}

    assert link_live_to_terminals([live("c", 1)], [portal("t", MAX_ANCESTORS + 4)], parents) == {}


def test_a_merged_item_links_through_any_of_its_pids():
    parents = {700: 650, 650: 500}
    item = {"session_id": "c", "pid": 800, "pids": [800, 700]}

    assert link_live_to_terminals([item], [portal("t9", 500)], parents) == {"c": "t9"}


def test_a_merged_item_with_no_pid_under_a_portal_process_does_not_link():
    item = {"session_id": "c", "pid": 800, "pids": [800, 801]}

    assert link_live_to_terminals([item], [portal("t9", 500)], {700: 650, 650: 500}) == {}


def test_an_exact_session_id_match_wins_over_a_process_match():
    item = {"session_id": "t1", "pid": 800, "pids": [800, 700]}
    portals = [portal("t1", 99), portal("t9", 500)]

    assert link_live_to_terminals([item], portals, {700: 500}) == {"t1": "t1"}
