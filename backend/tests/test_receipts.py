import copy

from conftest import FakeClient, FakeMessages, sample_kit
from rewind.blocks import Block
from rewind.receipts import check_receipts, extract_claims, sanitize_citations, summarize

BLOCKS = [Block("S1", 0, 20, "A derivative is a rate of change."), Block("S2", 20, 40, "This is on the exam.")]


def test_extract_claims_covers_every_item_type():
    ids = [c.id for c in extract_claims(sample_kit())]
    assert ids == ["note.0.0", "term.0", "card.0", "quiz.0", "highlight.0", "cloze.0", "tf.0", "short.0"]
    quiz = extract_claims(sample_kit())[3]
    assert "Correct answer: Rate of change" in quiz.text


def test_sanitize_removes_unknown_and_duplicate_ids():
    kit = sample_kit()
    kit["flashcards"][0]["cites"] = ["S1", "S99", " S1 ", "S2"]
    removed = sanitize_citations(kit, {"S1", "S2"})
    assert removed == 1
    assert kit["flashcards"][0]["cites"] == ["S1", "S2"]


def test_items_without_valid_citations_are_unsupported_without_asking_claude():
    kit = sample_kit(cite="S404")
    messages = FakeMessages()
    result = check_receipts(FakeClient(messages), "m", "low", kit, BLOCKS)
    assert all(v["verdict"] == "unsupported" for v in result["verdicts"].values())
    assert messages.calls == []  # nothing left to judge
    assert result["summary"]["score"] == 0


def test_judge_verdicts_and_score():
    judge = lambda cid: "partial" if cid.startswith("quiz") else ("unsupported" if cid.startswith("card") else "supported")
    messages = FakeMessages(judge=judge)
    result = check_receipts(FakeClient(messages), "m", "low", sample_kit(), BLOCKS)
    v = result["verdicts"]
    assert v["quiz.0"]["verdict"] == "partial"
    assert v["card.0"]["verdict"] == "unsupported"
    assert result["summary"] == {
        "total": 8, "supported": 6, "partial": 1, "unsupported": 1, "unchecked": 0, "score": 0.75,
    }
    # The judge sees the cited block and its neighbour as context.
    prompt = messages.calls[0]["messages"][0]["content"]
    assert "[S1] A derivative is a rate of change." in prompt
    assert "[S2 context] This is on the exam." in prompt


def test_claims_the_judge_skips_are_unchecked_not_guessed():
    class SkippingMessages(FakeMessages):
        def parse(self, **kwargs):
            resp = super().parse(**kwargs)
            resp.parsed_output.verdicts = resp.parsed_output.verdicts[:1]
            return resp

    result = check_receipts(FakeClient(SkippingMessages()), "m", "low", sample_kit(), BLOCKS)
    assert result["summary"]["unchecked"] == 7
    assert result["summary"]["score"] == 1.0  # score counts checked claims only


def test_summary_of_nothing():
    assert summarize({})["score"] is None


def test_cloze_claims_are_checked_with_blanks_filled():
    claims = {c.id: c for c in extract_claims(sample_kit())}
    assert claims["cloze.0"].text == "A derivative is the rate of change of a function."
    assert "This statement is FALSE" in claims["tf.0"].text
