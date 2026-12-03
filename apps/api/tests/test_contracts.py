import json
from pathlib import Path

import pytest
from pydantic import JsonValue, ValidationError

from app.contracts import (
    ApplicationSession,
    Approval,
    Clarification,
    ContractRecord,
    Fact,
    Field,
    Proposal,
    ProviderJob,
    SourceDocument,
    SourceSpan,
)

FIXTURE_FILE = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "contracts"
    / "fixtures"
    / "v1"
    / "records.json"
)
RECORD_TYPES = (
    Fact,
    SourceDocument,
    SourceSpan,
    ApplicationSession,
    Field,
    Proposal,
    Clarification,
    ProviderJob,
    Approval,
)


@pytest.fixture(scope="module")
def records() -> dict[str, dict[str, JsonValue]]:
    return json.loads(FIXTURE_FILE.read_text(encoding="utf-8"))


def test_every_shared_fixture_has_a_python_model(records: dict[str, dict[str, JsonValue]]) -> None:
    assert records.keys() == {model.schema_name for model in RECORD_TYPES}


@pytest.mark.parametrize("model", RECORD_TYPES, ids=lambda model: model.schema_name)
def test_shared_record_roundtrip(
    model: type[ContractRecord], records: dict[str, dict[str, JsonValue]]
) -> None:
    payload = records[model.schema_name]
    record = model.model_validate_json(json.dumps(payload))

    assert record.model_dump(mode="json") == payload
    assert model.model_validate_json(record.model_dump_json()) == record


@pytest.mark.parametrize("model", RECORD_TYPES, ids=lambda model: model.schema_name)
@pytest.mark.parametrize(
    "version", [0, 2, "1", True, None], ids=["zero", "future", "text", "boolean", "null"]
)
def test_shared_record_rejects_invalid_or_unknown_version(
    model: type[ContractRecord], records: dict[str, dict[str, JsonValue]], version: JsonValue
) -> None:
    payload = {**records[model.schema_name], "schemaVersion": version}
    with pytest.raises(ValidationError):
        model.model_validate(payload)


@pytest.mark.parametrize("model", RECORD_TYPES, ids=lambda model: model.schema_name)
def test_shared_record_rejects_missing_version_and_extra_keys(
    model: type[ContractRecord], records: dict[str, dict[str, JsonValue]]
) -> None:
    valid = records[model.schema_name]
    missing_version = {name: value for name, value in valid.items() if name != "schemaVersion"}

    with pytest.raises(ValidationError):
        model.model_validate(missing_version)
    with pytest.raises(ValidationError):
        model.model_validate({**valid, "unexpected": True})


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("createdAt", "2025-02-30T13:14:15.000Z"),
        ("createdAt", "2025-02-10T13:14:15.00٠Z"),
        ("createdAt", "2025-02-10T13:14:15.000Z\n"),
        ("id", "00000000-0000-4000-7000-000000000002"),
        ("scope", {"kind": "global", "id": "unexpected"}),
        ("value", {"kind": "number", "value": float("inf")}),
        ("value", {"kind": "number", "value": 10**309}),
    ],
)
def test_fact_rejects_invalid_wire_values(
    key: str, value: JsonValue, records: dict[str, dict[str, JsonValue]]
) -> None:
    with pytest.raises(ValidationError):
        Fact.model_validate({**records["fact"], key: value})


def test_unknown_proposal_rejects_fill_value(records: dict[str, dict[str, JsonValue]]) -> None:
    payload = {**records["proposal"], "status": "unknown", "claimEvidence": []}
    assert Proposal.model_validate({**payload, "value": None}).root["value"] is None

    with pytest.raises(ValidationError):
        Proposal.model_validate(payload)


@pytest.mark.parametrize("end", [8, 10])
def test_span_requires_end_after_start(
    end: int, records: dict[str, dict[str, JsonValue]]
) -> None:
    payload = {**records["sourceSpan"], "start": 10, "end": end}

    with pytest.raises(ValidationError, match="Span end must be greater than start"):
        SourceSpan.model_validate(payload)
