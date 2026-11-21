"""The check that runs on a chat-made set before it is saved."""

from fastapi.testclient import TestClient

from conftest import FakeClient, FakeMessages, FakeTranscriber
from rewind.api import create_app
from rewind.setcheck import ItemReview, check_items, judge
from test_prep import CARDS, TEST, notebook_with_source

MC = {"type": "multiple_choice", "question": "Q?", "choices": ["a", "b", "c", "d"], "answer_index": 1}
TF = {"type": "true_false", "question": "S.", "is_true": False}


def review(**kw) -> ItemReview:
    return ItemReview(index=0, **{"supported": "yes", **kw})


def test_judge_rules():
    assert judge(MC, review(chosen_index=1), True) == ("ok", "")
    # The checker worked out a different answer than the key: the item goes.
    assert judge(MC, review(chosen_index=2), True)[0] == "removed"
    assert judge(TF, review(chosen_true=True), True)[0] == "removed"
    assert judge(TF, review(chosen_true=False), True)[0] == "ok"
    assert judge(MC, review(supported="no", chosen_index=1), True)[0] == "removed"
    status, note = judge(MC, review(supported="partly", chosen_index=1, flaw="one choice is much longer"), True)
    assert status == "flagged" and "partly backed" in note and "Possible giveaway: one choice is much longer." in note
    assert judge({"front": "f", "back": "b"}, review(), True) == ("ok", "")
    assert judge(MC, review(chosen_index=1), False)[0] == "flagged"  # nothing cited to check against
    assert judge(MC, None, True)[0] == "unchecked"


def test_chat_removes_wrong_items_flags_weak_ones_and_tells_the_model(settings):
    messages = FakeMessages(
        rounds=[([], ("create_practice_test", TEST)), (["Done."], None)],
        set_reviews=[
            {"index": 0, "supported": "yes", "chosen_index": 3},  # key says 1: removed
            {"index": 1, "supported": "yes", "chosen_true": False, "flaw": "copies the passage word for word"},
            {"index": 2, "supported": "yes"},
        ],
    )
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        nb, _ = notebook_with_source(http)
        text = http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "practice test please"}).text
        assert "[[making:check]]" in text

        # The checker is not shown the answer key.
        check_call = next(c for c in messages.calls if c["output_format"].__name__ == "SetReview")
        prompt = check_call["messages"][0]["content"]
        assert "1. Rate of change" in prompt and "answer_index" not in prompt and "It is a rate of change." not in prompt
        assert "Today we talk about derivatives." in prompt  # the cited passage is included

        summary = http.get(f"/api/notebooks/{nb['id']}").json()["sets"][0]
        assert (summary["count"], summary["ok"], summary["flagged"]) == (2, 1, 1)
        full = http.get(f"/api/sets/{summary['id']}").json()
        assert [i["type"] for i in full["items"]] == ["true_false", "short_answer"]
        assert full["items"][0]["check"] == {"status": "flagged", "note": "Possible giveaway: copies the passage word for word."}
        assert full["items"][1]["check"]["status"] == "ok"

        told = messages.stream_calls[1]["messages"][-1]["content"][0]["content"]
        assert "with 2 items" in told and "1 removed" in told and "1 kept but flagged" in told

        # The student can remove an item they think is wrong, but not the last one.
        after = http.delete(f"/api/sets/{summary['id']}/items/0").json()
        assert [i["type"] for i in after["items"]] == ["short_answer"]
        assert http.delete(f"/api/sets/{summary['id']}/items/5").status_code == 404
        assert http.delete(f"/api/sets/{summary['id']}/items/0").status_code == 409


def test_a_failed_check_saves_the_set_as_unchecked():
    class Broken:
        class beta:
            class messages:
                @staticmethod
                def parse(**kwargs):
                    raise RuntimeError("network down")

    items = [{"front": "f", "back": "b", "cites": [{"source_id": "s", "block_id": "S1"}]}]
    kept, report = check_items(Broken(), "m", "flashcards", items, {"s:S1": {"text": "passage"}})
    assert kept[0]["check"]["status"] == "unchecked" and report == {"ok": 0, "flagged": 0, "unchecked": 1, "removed": 0}


def test_a_check_that_rejects_everything_keeps_the_set_but_flags_it():
    messages = FakeMessages(set_reviews=[{"index": 0, "supported": "no"}, {"index": 1, "supported": "no"}])
    refs = {"s:S1": {"text": "passage"}}
    items = [{"front": c["front"], "back": c["back"], "cites": [{"source_id": "s", "block_id": "S1"}]} for c in CARDS["cards"]]
    kept, report = check_items(FakeClient(messages), "m", "flashcards", items, refs)
    assert len(kept) == 2 and all(k["check"]["status"] == "flagged" for k in kept) and report["removed"] == 0
