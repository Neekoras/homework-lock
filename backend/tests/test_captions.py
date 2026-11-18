from rewind.captions import parse_timestamp, parse_vtt

ROLLING = """WEBVTT
Kind: captions
Language: en

00:00:00.160 --> 00:00:02.869 align:start position:0%
 
so<00:00:00.480><c> today</c><00:00:00.880><c> we</c>

00:00:02.869 --> 00:00:02.879 align:start position:0%
so today we
 

00:00:02.879 --> 00:00:05.110 align:start position:0%
so today we
talk<00:00:03.120><c> about</c><00:00:03.400><c> limits</c>

00:00:05.110 --> 00:00:05.120 align:start position:0%
talk about limits
 

00:00:05.120 --> 00:00:07.000 align:start position:0%
talk about limits
and &amp; derivatives
"""


def test_parse_timestamp_formats():
    assert parse_timestamp("00:01:02.500") == 62.5
    assert parse_timestamp("01:02.500") == 62.5
    assert parse_timestamp("1:00:00,000") == 3600


def test_rolling_auto_captions_are_deduplicated():
    cues = parse_vtt(ROLLING)
    assert [c.text for c in cues] == ["so today we", "talk about limits", "and & derivatives"]
    assert cues[1].start == 2.879


def test_plain_captions():
    vtt = "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nHello there.\n\n2\n00:00:03.000 --> 00:00:05.000\n<i>General</i> Kenobi.\n"
    cues = parse_vtt(vtt)
    assert [(c.start, c.end, c.text) for c in cues] == [(1, 3, "Hello there."), (3, 5, "General Kenobi.")]
