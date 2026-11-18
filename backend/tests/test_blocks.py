from rewind.blocks import Cue, blocks_for_prompt, format_timestamp, merge_into_blocks


def test_merges_cues_into_blocks_at_sentence_ends():
    cues = [Cue(0, 8, "First idea starts"), Cue(8, 21, "and ends here."), Cue(21, 30, "Second idea.")]
    blocks = merge_into_blocks(cues, target_seconds=20)
    assert [b.id for b in blocks] == ["S1", "S2"]
    assert blocks[0].text == "First idea starts and ends here."
    assert (blocks[0].start, blocks[0].end) == (0, 21)
    assert blocks[1].text == "Second idea."


def test_unpunctuated_captions_still_split_at_twice_the_target():
    cues = [Cue(i * 5, i * 5 + 5, f"word{i}") for i in range(20)]  # 100 s, no punctuation
    blocks = merge_into_blocks(cues, target_seconds=20)
    assert all(b.end - b.start <= 40 for b in blocks)
    assert " ".join(b.text for b in blocks) == " ".join(f"word{i}" for i in range(20))


def test_skips_empty_cues_and_sorts_by_time():
    cues = [Cue(5, 6, "later."), Cue(0, 1, "  "), Cue(1, 2, "earlier")]
    blocks = merge_into_blocks(cues, target_seconds=20)
    assert blocks[0].text == "earlier later."


def test_format_timestamp():
    assert format_timestamp(0) == "0:00"
    assert format_timestamp(75.9) == "1:15"
    assert format_timestamp(3725) == "1:02:05"


def test_prompt_rendering_includes_ids_and_times():
    blocks = merge_into_blocks([Cue(65, 70, "Hello.")])
    assert blocks_for_prompt(blocks) == "[S1 1:05] Hello."
