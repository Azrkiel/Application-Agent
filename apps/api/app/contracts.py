import json
import re
from collections.abc import Iterator
from functools import cache
from pathlib import Path
from typing import ClassVar, Self, cast

from jsonschema import Draft202012Validator, validators
from jsonschema.exceptions import ValidationError as SchemaValidationError
from jsonschema.protocols import Validator
from pydantic import ConfigDict, JsonValue, RootModel, model_validator

SCHEMA_DIRECTORY = (
    Path(__file__).resolve().parents[3] / "packages" / "contracts" / "schemas" / "v1"
)


def _validate_pattern(
    _validator: Validator, pattern: str, value: object, _schema: object
) -> Iterator[SchemaValidationError]:
    # The generated schemas use ECMAScript patterns. Python's `$` also matches
    # before a final newline and its shorthand character classes default to Unicode.
    python_pattern = pattern.removesuffix("$") + r"\Z" if pattern.endswith("$") else pattern
    if isinstance(value, str) and re.search(python_pattern, value, flags=re.ASCII) is None:
        yield SchemaValidationError(f"{value!r} does not match {pattern!r}")


ContractValidator = validators.extend(Draft202012Validator, {"pattern": _validate_pattern})


@cache
def _get_validator(name: str) -> Validator:
    path = SCHEMA_DIRECTORY / f"{name}.json"
    schema = json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    # Zod's exported patterns enforce the date and UUID formats at wire precision.
    return ContractValidator(schema)


class ContractRecord(RootModel[dict[str, JsonValue]]):
    """Validate a record against the checked-in version 1 wire schema."""

    model_config = ConfigDict(allow_inf_nan=False, strict=True)

    schema_name: ClassVar[str]

    @model_validator(mode="after")
    def validate_wire_record(self) -> Self:
        try:
            _get_validator(self.schema_name).validate(self.root)
        except SchemaValidationError as error:
            raise ValueError(f"{error.json_path}: {error.message}") from error
        return self


class Fact(ContractRecord):
    schema_name = "fact"


class SourceDocument(ContractRecord):
    schema_name = "sourceDocument"


class SourceSpan(ContractRecord):
    schema_name = "sourceSpan"

    @model_validator(mode="after")
    def validate_offset_order(self) -> Self:
        start = cast(int | float, self.root["start"])
        end = cast(int | float, self.root["end"])
        if end <= start:
            raise ValueError("Span end must be greater than start")
        return self


class ApplicationSession(ContractRecord):
    schema_name = "applicationSession"


class Field(ContractRecord):
    schema_name = "field"


class Proposal(ContractRecord):
    schema_name = "proposal"


class Clarification(ContractRecord):
    schema_name = "clarification"


class ProviderJob(ContractRecord):
    schema_name = "providerJob"


class Approval(ContractRecord):
    schema_name = "approval"
