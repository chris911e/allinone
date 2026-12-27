"""The question catalogue: questions.toml, validated once at startup."""

import tomllib
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict

Difficulty = Literal["einfach", "mittel", "schwierig", "sehr schwierig"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Figure(Strict):
    directed: bool = False
    nodes: dict[str, tuple[float, float]]
    edges: list[tuple[str, str] | tuple[str, str, str]]


class Question(Strict):
    id: int
    topic: str
    difficulty: Difficulty
    question: str
    code: str | None = None
    figure: str | None = None
    answer: str
    more: str | None = None
    example: str | None = None
    example_figure: str | None = None
    fix: str | None = None


class Content(Strict):
    topics: list[str]
    questions: list[Question]
    figures: dict[str, Figure]


def load() -> Content:
    return Content.model_validate(tomllib.loads(Path(__file__).with_name("questions.toml").read_text("utf-8")))
