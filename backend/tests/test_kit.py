import pytest

from conftest import FakeClient, FakeMessages, sample_kit
from rewind.blocks import Block
from rewind.kit import GenerationError, NotesPart, PracticePart, generate_kit

BLOCKS = [Block("S1", 0, 20, "A derivative is a rate of change.")]


def test_kit_merges_notes_and_practice_calls():
    messages = FakeMessages()
    kit = generate_kit(FakeClient(messages), "m", "medium", "Calc", BLOCKS)
    assert kit == sample_kit()
    formats = sorted(c["output_format"].__name__ for c in messages.calls)
    assert formats == ["DrillsPart", "NotesPart", "PracticePart"]
    # Both calls see the transcript; each gets its own task.
    for call in messages.calls:
        content = call["messages"][0]["content"]
        assert "[S1 0:00] A derivative is a rate of change." in content
    assert all(c["fallbacks"] == "default" for c in messages.calls)


class EmptyPracticeMessages(FakeMessages):
    """Returns empty flashcards/quiz for the first `empty_times` practice calls."""

    def __init__(self, empty_times):
        super().__init__()
        self.empty_times = empty_times

    def parse(self, **kwargs):
        resp = super().parse(**kwargs)
        if kwargs["output_format"] is PracticePart and self.empty_times > 0:
            self.empty_times -= 1
            resp.parsed_output = PracticePart(flashcards=[], quiz=[])
        return resp


def test_empty_practice_part_is_retried_once():
    messages = EmptyPracticeMessages(empty_times=1)
    kit = generate_kit(FakeClient(messages), "m", "medium", "Calc", BLOCKS)
    assert kit["flashcards"] and kit["quiz"]
    assert [c["output_format"] for c in messages.calls].count(PracticePart) == 2
    assert [c["output_format"] for c in messages.calls].count(NotesPart) == 1


def test_empty_twice_fails_with_a_clear_message():
    with pytest.raises(GenerationError, match="flashcards, quiz"):
        generate_kit(FakeClient(EmptyPracticeMessages(empty_times=2)), "m", "medium", "Calc", BLOCKS)


def test_options_shape_the_prompt_and_zero_counts_skip_calls():
    from rewind.options import GenerationOptions

    messages = FakeMessages()
    opts = GenerationOptions(cloze=0, true_false=0, short_answer=0, flashcards=30, difficulty="challenging", focus="Focus on formulas", language="Spanish")
    kit = generate_kit(FakeClient(messages), "m", "medium", "Calc", BLOCKS, opts)
    formats = sorted(c["output_format"].__name__ for c in messages.calls)
    assert formats == ["NotesPart", "PracticePart"]  # no drills call when every drill count is 0
    assert kit["cloze"] == [] and kit["true_false"] == []
    practice = next(c for c in messages.calls if c["output_format"] is PracticePart)["messages"][0]["content"]
    assert "flashcards: about 30" in practice
    assert "subtle" in practice  # challenging difficulty
    assert "Focus on formulas" in practice and "Write everything in Spanish." in practice


def test_auto_counts_scale_with_length():
    from rewind.options import GenerationOptions, resolve_counts

    short = resolve_counts(GenerationOptions(), 10 * 60)
    long = resolve_counts(GenerationOptions(), 60 * 60)
    assert short["flashcards"] == 6 and long["flashcards"] == 36
    assert resolve_counts(GenerationOptions(flashcards=0), 3600)["flashcards"] == 0
