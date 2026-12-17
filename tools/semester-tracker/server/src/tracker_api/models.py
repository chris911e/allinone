"""Request/response models. They mirror the client's sanitized state (src/types.ts, schemaVersion 1).

The client sanitizes everything it loads, so a well-behaved client always sends valid data. These models
reject instead of repairing: anything else is a bug or a forged request and must not reach the database.
"""

import re
from datetime import date
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from pydantic.alias_generators import to_camel

SCHEMA_VERSION = 1

MAX_SEMESTERS = 50
MAX_MODULES = 60
MAX_ROWS = 100
MAX_TEMPLATES = 200
MAX_WEEK = 52  # the client accepts cells and active weeks up to week 52

Id = Annotated[str, StringConstraints(min_length=1, max_length=64)]
Text200 = Annotated[str, StringConstraints(max_length=200)]
NonEmpty200 = Annotated[str, StringConstraints(min_length=1, max_length=200)]
Grade = Annotated[float, Field(ge=1, le=6, allow_inf_nan=False)]
Number = Annotated[float, Field(allow_inf_nan=False, ge=-1e9, le=1e9)]
Week = Annotated[int, Field(ge=1, le=MAX_WEEK)]
_WEEK_KEY = re.compile(r"^[1-9][0-9]?$")


class Model(BaseModel):
    """Strict base: unknown fields are errors, no type coercion (e.g. "true" is not a bool), camelCase JSON."""

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
        frozen=True,
        alias_generator=to_camel,
        populate_by_name=True,
        str_strip_whitespace=False,
    )


class Thresholds(Model):
    good: Grade
    ok: Grade


class Settings(Model):
    rounding: Literal["none", "0.1", "0.5"]
    theme: Literal["system", "light", "dark"]
    thresholds: Thresholds


class RuleNone(Model):
    kind: Literal["none"]


class RuleManual(Model):
    kind: Literal["manual"]
    value: Grade | None


class RuleAverage(Model):
    kind: Literal["average"]
    row_id: Id


class RuleBonus(Model):
    kind: Literal["bonus"]
    row_id: Id
    bonus: Number
    divisor: Number

    @field_validator("divisor")
    @classmethod
    def _nonzero(cls, v: float) -> float:
        if v == 0:
            raise ValueError("divisor must not be 0")
        return v


class WeightedPart(Model):
    row_id: Id
    weight: Number


class RuleWeighted(Model):
    kind: Literal["weighted"]
    parts: Annotated[list[WeightedPart], Field(min_length=1, max_length=MAX_ROWS)]


VornoteRule = Annotated[RuleNone | RuleManual | RuleAverage | RuleBonus | RuleWeighted, Field(discriminator="kind")]


class Pruefung(Model):
    gewicht_vornote: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)] | None
    note: Grade | None


def _check_active_weeks(v: list[int] | None) -> list[int] | None:
    if v is not None and len(set(v)) != len(v):
        raise ValueError("activeWeeks must not contain duplicates")
    return v


ActiveWeeks = Annotated[list[Week], Field(min_length=1, max_length=MAX_WEEK)]


class Row(Model):
    id: Id
    label: NonEmpty200
    type: Literal["check", "grade"]
    # Week number (as a JSON object key) -> "done" / "missed" for check rows, a grade for grade rows.
    cells: Annotated[dict[str, Literal["done", "missed"] | Grade], Field(max_length=MAX_WEEK)]
    active_weeks: ActiveWeeks | None = None

    _active = field_validator("active_weeks")(_check_active_weeks)

    @field_validator("cells")
    @classmethod
    def _week_keys(cls, v: dict[str, str | float]) -> dict[str, str | float]:
        for key in v:
            if not _WEEK_KEY.match(key) or int(key) > MAX_WEEK:
                raise ValueError(f"cell key {key[:10]!r} is not a week number 1-{MAX_WEEK}")
        return v

    @model_validator(mode="after")
    def _cells_match_type(self) -> Self:
        for week, value in self.cells.items():
            if (self.type == "check") != isinstance(value, str):
                raise ValueError(f"cell for week {week} does not match row type {self.type!r}")
        return self


class Module(Model):
    id: Id
    kuerzel: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    name: Text200
    ects: Annotated[float, Field(gt=0, le=1000, allow_inf_nan=False)] | None
    color: Annotated[str, StringConstraints(pattern=r"^#[0-9A-Fa-f]{6}$")]
    rows: Annotated[list[Row], Field(max_length=MAX_ROWS)]
    vornote: VornoteRule
    pruefung: Pruefung
    archived: bool
    collapsed: bool

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        row_ids = [r.id for r in self.rows]
        if len(set(row_ids)) != len(row_ids):
            raise ValueError(f"module {self.id!r}: duplicate row ids")
        rule = self.vornote
        refs = (
            [rule.row_id]
            if isinstance(rule, RuleAverage | RuleBonus)
            else [p.row_id for p in rule.parts]
            if isinstance(rule, RuleWeighted)
            else []
        )
        missing = [r for r in refs if r not in row_ids]
        if missing:
            raise ValueError(f"module {self.id!r}: Vornote rule references unknown row {missing[0]!r}")
        return self


class Semester(Model):
    id: Id
    name: NonEmpty200
    start_date: Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")]
    weeks: Annotated[int, Field(ge=1, le=30)]
    archived: bool
    modules: Annotated[list[Module], Field(max_length=MAX_MODULES)]

    @field_validator("start_date")
    @classmethod
    def _real_date(cls, v: str) -> str:
        try:
            date.fromisoformat(v)
        except ValueError:
            raise ValueError("startDate is not a valid calendar date") from None
        return v

    @model_validator(mode="after")
    def _unique_modules(self) -> Self:
        ids = [m.id for m in self.modules]
        if len(set(ids)) != len(ids):
            raise ValueError(f"semester {self.id!r}: duplicate module ids")
        return self


class TemplateRow(Model):
    label: NonEmpty200
    type: Literal["check", "grade"]
    active_weeks: ActiveWeeks | None = None

    _active = field_validator("active_weeks")(_check_active_weeks)


class Template(Model):
    id: Id
    name: Text200
    rows: Annotated[list[TemplateRow], Field(max_length=MAX_ROWS)]
    # Stored as-is (row indices instead of ids); the client never validated it beyond "is an object".
    vornote: dict[str, object]
    gewicht_vornote: Number | None

    @field_validator("vornote")
    @classmethod
    def _small_object(cls, v: dict[str, object]) -> dict[str, object]:
        # The DB enforces <= 4096 bytes; reject early with a readable message, and cap the nesting depth
        # so a forged payload cannot be arbitrarily deep.
        if len(repr(v)) > 4000 or _depth(v) > 4:
            raise ValueError("template rule is too large")
        return v


def _depth(value: object, level: int = 0) -> int:
    if isinstance(value, dict):
        return max([_depth(v, level + 1) for v in value.values()] or [level + 1])
    if isinstance(value, list):
        return max([_depth(v, level + 1) for v in value] or [level + 1])
    return level


class TrackerState(Model):
    schema_version: Literal[1]
    active_semester_id: Id | None
    settings: Settings
    semesters: Annotated[list[Semester], Field(max_length=MAX_SEMESTERS)]
    templates: Annotated[list[Template], Field(max_length=MAX_TEMPLATES)]

    @model_validator(mode="after")
    def _references(self) -> Self:
        ids = [s.id for s in self.semesters]
        if len(set(ids)) != len(ids):
            raise ValueError("duplicate semester ids")
        if self.active_semester_id is not None and self.active_semester_id not in ids:
            raise ValueError("activeSemesterId does not match any semester")
        tpl_ids = [t.id for t in self.templates]
        if len(set(tpl_ids)) != len(tpl_ids):
            raise ValueError("duplicate template ids")
        return self


class SaveRequest(Model):
    """PUT /api/state body. `version` is the server version the client's state is based on."""

    version: Annotated[int, Field(ge=0)]
    state: TrackerState


class StateResponse(BaseModel):
    """GET /api/state. state is null while nothing has been saved (version 0)."""

    version: int
    state: dict[str, object] | None


class SaveResponse(BaseModel):
    version: int
