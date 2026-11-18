""""Explain it" mode: the student explains an idea in their own words and gets
feedback grounded in the transcript (self-explanation / the Feynman technique).
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from .blocks import Block, blocks_for_prompt


class Gap(BaseModel):
    point: str = Field(description="What the explanation is missing, stated as the correct idea.")
    cites: list[str]


class Misconception(BaseModel):
    said: str = Field(description="What the student said that's wrong, briefly quoted or paraphrased.")
    correction: str
    cites: list[str]


class ExplainFeedback(BaseModel):
    verdict: Literal["solid", "partial", "off_track"]
    summary: str = Field(description="One or two encouraging, specific sentences on how they did.")
    got_right: list[str] = Field(description="Ideas the student explained correctly.")
    missing: list[Gap]
    misconceptions: list[Misconception]
    follow_up: str = Field(description="One question that pushes their understanding a step further.")


PROMPT = """You are a tutor giving feedback on a student's explanation of an idea from a lecture. The lecture transcript is split into numbered blocks like "[S12 4:31] text".

Judge the explanation against what the lecture teaches about the topic, not against outside knowledge, and cite the blocks that show each missing idea or correction so the student can rewatch them. Credit correct ideas in the student's own words; don't penalize informal phrasing or spelling. Be specific and kind: name what they got right before what they missed. If the explanation is empty or unrelated, say so plainly with verdict off_track."""


def explain_feedback(client: Any, model: str, effort: str, blocks: list[Block], topic: str, explanation: str) -> dict:
    response = client.beta.messages.parse(
        model=model,
        max_tokens=8000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": effort},
        system=PROMPT,
        messages=[
            {
                "role": "user",
                "content": f"<transcript>\n{blocks_for_prompt(blocks)}\n</transcript>\n\n"
                f"Topic: {topic}\n\n<student_explanation>\n{explanation}\n</student_explanation>",
            }
        ],
        output_format=ExplainFeedback,
    )
    if response.stop_reason in ("refusal", "max_tokens") or response.parsed_output is None:
        raise RuntimeError("Couldn't get feedback on this explanation. Try again.")
    feedback = response.parsed_output.model_dump()
    valid = {b.id for b in blocks}
    for item in feedback["missing"] + feedback["misconceptions"]:
        item["cites"] = [c for c in item["cites"] if c in valid]
    return feedback
