"""The transcript message parser over fixture JSONL lines."""

import json

from app.domain.transcript_messages import MAX_FIELD_CHARS, parse_messages

TS = "2024-01-01T10:00:00Z"


def _line(entry_type, content, **extra):
    return json.dumps({"type": entry_type, "timestamp": TS, "message": {"role": entry_type, "content": content}, **extra})


QUESTION = _line("user", "How do I sort a list?")
THINKING = _line("assistant", [{"type": "thinking", "thinking": "hmm"}])
CALL = _line("assistant", [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "ls"}}])
RESULT = _line("user", [{"type": "tool_result", "tool_use_id": "t1", "content": "a.txt"}])
ANSWER = _line("assistant", [{"type": "text", "text": "Use sorted()."}])
CONVERSATION = [QUESTION, THINKING, CALL, RESULT, ANSWER]


def _kinds(lines, include=False):
    return [(m.role, m.kind) for m in parse_messages(lines, include)]


def test_default_keeps_the_typed_question_and_the_text_answer_only():
    messages = list(parse_messages(CONVERSATION))

    assert [(m.role, m.kind, m.text) for m in messages] == [
        ("user", "text", "How do I sort a list?"),
        ("assistant", "text", "Use sorted()."),
    ]
    assert messages[0].timestamp == TS


def test_flag_adds_tool_calls_and_results_in_file_order():
    messages = list(parse_messages(CONVERSATION, include_tool_activity=True))

    assert [(m.role, m.kind) for m in messages] == [
        ("user", "text"), ("assistant", "tool_use"), ("user", "tool_result"), ("assistant", "text"),
    ]
    assert messages[1].name == "Bash"
    assert json.loads(messages[1].input) == {"command": "ls"}
    assert messages[2].text == "a.txt"


def test_thinking_is_dropped_even_with_the_flag():
    assert _kinds([THINKING], include=True) == []


def test_tool_result_with_text_blocks_is_joined():
    line = _line("user", [{"type": "tool_result", "content": [{"type": "text", "text": "x"}, {"type": "text", "text": "y"}]}])

    assert [m.text for m in parse_messages([line], True)] == ["x\n\ny"]


def test_tool_result_carries_is_error_only_when_the_tool_failed():
    failed = _line("user", [{"type": "tool_result", "content": "boom", "is_error": True}])
    fine = _line("user", [{"type": "tool_result", "content": "ok", "is_error": False}])
    bare = _line("user", [{"type": "tool_result", "content": "ok"}])

    assert [m.is_error for m in parse_messages([failed, fine, bare], True)] == [True, None, None]


def test_tool_calls_and_results_carry_the_tool_use_id_when_the_file_has_one():
    bare_call = _line("assistant", [{"type": "tool_use", "name": "Bash", "input": {}}])
    bare_result = _line("user", [{"type": "tool_result", "content": "x"}])

    messages = list(parse_messages([CALL, RESULT, bare_call, bare_result, QUESTION], True))

    assert [m.tool_use_id for m in messages] == ["t1", "t1", None, None, None]


def test_user_text_blocks_are_kept_as_typed_text():
    line = _line("user", [{"type": "text", "text": "look at this"}, {"type": "image", "source": {}}])

    assert [m.text for m in parse_messages([line])] == ["look at this"]


def test_system_summary_and_unknown_types_are_skipped():
    lines = [
        _line("system", "init"),
        json.dumps({"type": "summary", "summary": "s"}),
        json.dumps({"type": "file-history-snapshot", "snapshot": {}}),
        _line("brand-new-type", "x"),
    ]

    assert _kinds(lines, include=True) == []


def test_meta_compaction_and_sidechain_entries_are_dropped():
    lines = [
        _line("user", "meta text", isMeta=True),
        _line("user", "This session is being continued...", isCompactSummary=True),
        _line("user", "sub-agent request", isSidechain=True),
        _line("assistant", [{"type": "text", "text": "sub-agent reply"}], isSidechain=True),
    ]

    assert _kinds(lines, include=True) == []


def test_command_and_hook_wrappers_are_not_typed_text():
    lines = [
        _line("user", "<command-name>/clear</command-name>"),
        _line("user", "<local-command-stdout>out</local-command-stdout>"),
        _line("user", "<local-command-caveat>Caveat</local-command-caveat>"),
        _line("user", "<system-reminder>ctx</system-reminder>"),
    ]

    assert _kinds(lines) == []


def test_malformed_blank_and_non_object_lines_are_skipped():
    lines = ["{not json", "", "[1, 2]", "null", QUESTION]

    assert [m.text for m in parse_messages(lines)] == ["How do I sort a list?"]


def test_entry_without_message_or_with_odd_content_gives_nothing():
    lines = [
        json.dumps({"type": "user"}),
        json.dumps({"type": "user", "message": {"content": 5}}),
        _line("assistant", []),
        _line("assistant", [{"type": "text", "text": "   "}]),
    ]

    assert _kinds(lines, include=True) == []


def test_text_at_the_limit_is_not_marked_and_one_over_is_cut():
    exact = _line("assistant", [{"type": "text", "text": "a" * MAX_FIELD_CHARS}])
    over = _line("assistant", [{"type": "text", "text": "a" * (MAX_FIELD_CHARS + 1)}])

    at_limit, = parse_messages([exact])
    cut, = parse_messages([over])

    assert (len(at_limit.text), at_limit.truncated) == (MAX_FIELD_CHARS, False)
    assert (len(cut.text), cut.truncated) == (MAX_FIELD_CHARS, True)


def test_long_tool_result_and_tool_input_are_cut_and_marked():
    big_result = _line("user", [{"type": "tool_result", "content": "r" * (MAX_FIELD_CHARS + 5)}])
    big_call = _line("assistant", [{"type": "tool_use", "name": "Write", "input": {"data": "d" * (MAX_FIELD_CHARS + 5)}}])

    result, = parse_messages([big_result], True)
    call, = parse_messages([big_call], True)

    assert (len(result.text), result.truncated) == (MAX_FIELD_CHARS, True)
    assert (len(call.input), call.truncated) == (MAX_FIELD_CHARS, True)


def test_parsing_is_lazy_so_a_reader_can_stop_early():
    consumed = []

    def lines():
        for line in CONVERSATION:
            consumed.append(line)
            yield line

    next(parse_messages(lines()))

    assert consumed == [QUESTION]


def test_anchor_messages_number_every_message_and_count_blocks_within_an_entry():
    from app.domain.transcript_messages import anchor_messages, excerpt_of, EXCERPT_CHARS

    lines = [
        json.dumps({"type": "assistant", "uuid": "mock-a", "message": {"content": [
            {"type": "text", "text": "one"}, {"type": "tool_use", "id": "t", "name": "Read", "input": {}},
            {"type": "text", "text": "two"}]}}),
        json.dumps({"type": "user", "message": {"content": "no uuid"}}),
    ]
    anchored = list(anchor_messages(parse_messages(lines, True)))
    assert [(a.index, a.block_position, a.message.uuid) for a in anchored] == [
        (0, 0, "mock-a"), (1, 1, "mock-a"), (2, 2, "mock-a"), (3, 0, None),
    ]
    assert len(excerpt_of("x" * 1000)) == EXCERPT_CHARS and excerpt_of(None) == ""
