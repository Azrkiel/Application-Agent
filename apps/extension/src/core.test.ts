import { describe, expect, it } from "vitest";
import {
  makePrompt,
  classifyField,
  resolve,
  validateProfile,
  type Fact,
  type Field,
} from "./core";
import { applicationScope } from "./page-client";

const fact: Fact = {
  id: "synthetic-contact",
  question: "Email",
  answer: "applicant@example.test",
  confirmed: true,
  scope: "global",
};

function field(label: string, overrides: Partial<Field> = {}): Field {
  return {
    id: "f1",
    label,
    type: "text",
    existingValuePresent: false,
    sensitive: false,
    required: false,
    maxLength: null,
    options: [],
    ...overrides,
  };
}

describe("prototype profile and deterministic resolver", () => {
  it("matches a confirmed alias and preserves exact provenance", () => {
    expect(resolve(field("Email address"), [fact], "test")).toMatchObject({
      status: "verified",
      value: fact.answer,
      evidence: [fact.id],
    });
  });

  it("reuses confirmed contact facts for alternate application labels", () => {
    const rows = [
      ["Middle Name (Optional)", "Middle name", "Avery", undefined],
      ["Preferred Name (Optional)", "Preferred name", "Jay", undefined],
      ["Contact Phone Type", "Phone type", "Mobile", "mobile"],
      [
        "Country/Region of Residence",
        "Country of residence",
        "United States",
        "US",
      ],
    ] as const;
    for (const [label, question, answer, option] of rows) {
      const descriptor = field(
        label,
        option
          ? {
              type: "select-one",
              options: [{ label: answer, value: option }],
            }
          : {},
      );
      const confirmed = { ...fact, question, answer };
      expect(
        resolve(descriptor, [confirmed], "application"),
        label,
      ).toMatchObject({
        status: "verified",
        value: option ?? answer,
        evidence: [fact.id],
      });
    }
    for (const [label, question] of [
      ["Legal First Name", "First name"],
      ["Legal Last Name", "Last name"],
      ["Country/Region of Residence", "Country"],
    ]) {
      expect(
        resolve(field(label), [{ ...fact, question }], "application").status,
        label,
      ).toBe("unknown");
    }
  });

  it("preserves existing answers and reports unknown, conflicting, or out-of-scope facts", () => {
    expect(
      resolve(field("Email", { existingValuePresent: true }), [fact], "test")
        .status,
    ).toBe("existing");
    expect(resolve(field("Degree"), [fact], "test").status).toBe("unknown");
    expect(
      resolve(
        field("Email"),
        [fact, { ...fact, answer: "another@example.test" }],
        "test",
      ),
    ).toMatchObject({ status: "unknown", blockedByConflict: true });
    expect(
      resolve(field("Email"), [{ ...fact, scope: "other" }], "test").status,
    ).toBe("unknown");
  });

  it("maps only a unique option and respects the maximum length", () => {
    const options = [{ label: fact.answer, value: "matched" }];
    expect(resolve(field("Email", { options }), [fact], "test").value).toBe(
      "matched",
    );
    expect(
      resolve(field("Email", { options, maxLength: 0 }), [fact], "test").status,
    ).toBe("unknown");
    expect(
      resolve(
        field("Email", { options: [...options, ...options] }),
        [fact],
        "test",
      ).status,
    ).toBe("unknown");
    expect(
      resolve(
        field("Email", { options: [{ label: "Žilina", value: "city" }] }),
        [{ ...fact, answer: "Z\u030cilina" }],
        "test",
      ).value,
    ).toBe("city");
    expect(
      resolve(
        field("Email", { options: [{ label: "東京", value: "city" }] }),
        [{ ...fact, answer: "大阪" }],
        "test",
      ).status,
    ).toBe("unknown");
  });

  it("abstains on protected questions and unclassified labels", () => {
    const authorization =
      "Are you legally authorized to work in the United States?";
    for (const label of [
      "Social Security Number",
      authorization,
      "姓名",
      "---",
    ]) {
      expect(
        resolve(field(label), [{ ...fact, question: label }], "test").status,
      ).toBe("manual");
    }
    expect(
      resolve(field("Reference", { sensitive: true }), [fact], "test").status,
    ).toBe("manual");
  });

  it("validates prototype backups without importing duplicate IDs or manual facts", () => {
    const profile = { version: 1, facts: [fact], documents: [] };
    expect(validateProfile(profile).facts).toEqual([fact]);
    expect(() => validateProfile({ ...profile, facts: [fact, fact] })).toThrow(
      "Invalid fact",
    );
    expect(() =>
      validateProfile({
        ...profile,
        facts: [{ ...fact, question: "Date of birth" }],
      }),
    ).toThrow("Invalid fact");
  });

  it("keeps manual, existing, and unrelated application data out of the handoff", () => {
    const prompt = makePrompt(
      [
        field("SSN"),
        field("姓名"),
        field("Degree"),
        field("University", { existingValuePresent: true }),
      ],
      {
        version: 1,
        facts: [fact, { ...fact, scope: "other", answer: "out-of-scope" }],
        documents: [],
      },
      "test",
      "",
      "skill",
    );
    expect(prompt).toContain("Degree");
    for (const excluded of ["SSN", "姓名", "University", "out-of-scope"])
      expect(prompt).not.toContain(excluded);
  });

  it("distinguishes query-specific application URLs without retaining the URL in scope", async () => {
    const first = "https://jobs.example.test/apply?job=one";
    const second = "https://jobs.example.test/apply?job=two";
    const savedScope = await applicationScope(first);
    expect(savedScope).toMatch(/^application:v1:[0-9a-f]{64}$/);
    expect(await applicationScope(first)).toBe(savedScope);
    expect(
      resolve(
        field("Email"),
        [{ ...fact, scope: savedScope }],
        await applicationScope(second),
      ).status,
    ).toBe("unknown");
  });
});

it.each([
  ["Surname", "personal"],
  ["Field of study", "education"],
  ["Employment job title", "experience"],
  ["Preferred location", "preference"],
  ["Will you require visa sponsorship?", "eligibility"],
  ["SSN", "sensitive"],
  ["Describe your project", "narrative"],
  ["Other", "unclassified"],
])("classifies %s as %s", (label, expected) => {
  expect(classifyField(field(label))).toBe(expected);
});

it("keeps unsupported controls manual and refuses confirmed values below the field minimum", () => {
  expect(resolve(field("Résumé", { type: "file" }), [], "").status).toBe(
    "manual",
  );
  expect(resolve(field("Email", { minLength: 100 }), [fact], "")).toMatchObject(
    {
      status: "unknown",
      value: "",
      evidence: [],
    },
  );
});

it("does not conflate option values that differ by meaningful punctuation", () => {
  const question = "Programming language";
  expect(
    resolve(
      field(question, { options: [{ label: "C", value: "c" }] }),
      [{ ...fact, question, answer: "C++" }],
      "",
    ),
  ).toMatchObject({ status: "unknown", value: "", evidence: [] });
});
