import { expect, it } from "vitest";
import { resolve, type Fact, type Field, type Proposal } from "./core";

// Generic resolver gold corpus v1. All people, schools, organizations, jobs,
// profile values and scope tokens are synthetic. Cases do not call the browser.
type Expected = Pick<Proposal, "status" | "value" | "evidence">;
type Case = {
  id: string;
  field: Field;
  facts: Fact[];
  scope: string;
  expected: Expected;
};
type MatchRow = readonly [label: string, question: string, value: string];

const cases: Case[] = [];

function add(
  group: string,
  name: string,
  label: string,
  input: Omit<Case, "id" | "field" | "scope"> & {
    scope?: string;
    field?: Partial<Field>;
  },
) {
  const id = group + "/" + name;
  cases.push({
    id,
    scope: input.scope ?? "job-alpha",
    facts: input.facts,
    expected: input.expected,
    field: {
      id,
      label,
      type: "text",
      existingValuePresent: false,
      sensitive: false,
      required: true,
      maxLength: null,
      options: [],
      ...input.field,
    },
  });
}

function confirmed(
  question: string,
  answer: string,
  scope = "global",
  id = "fact",
): Fact {
  return { id, question, answer, scope, confirmed: true };
}

function verified(value: string, evidence = ["fact"]): Expected {
  return { status: "verified", value, evidence };
}

function abstain(status: Exclude<Proposal["status"], "verified">): Expected {
  return { status, value: "", evidence: [] };
}

const aliases: readonly MatchRow[] = [
  ["Email address", "Email", "alex@example.test"],
  ["E-mail", "Email address", "sam@example.test"],
  ["E mail", "Email", "robin@example.test"],
  ["EMAIL ADDRESS", "e-mail", "jordan@example.test"],
  ["Given name", "First name", "Alex"],
  ["First   name", "Given name", "Dana"],
  ["First name *", "given-name", "Linden"],
  ["Given name (required)", "Given name (required)", "Casey"],
  ["Family name", "Last name", "Vale"],
  ["Surname", "Family name", "North"],
  ["Last name", "surname", "River"],
  ["Last_Name", "family name", "Stone"],
  ["Phone number", "Phone", "202-555-0100"],
  ["Mobile phone", "Phone number", "202-555-0101"],
  ["PHONE NUMBER", "mobile phone", "202-555-0102"],
  ["phone-number", "Phone", "202-555-0103"],
];

const exactMatches: readonly MatchRow[] = [
  ["Full name", "Full name", "Alex Vale"],
  ["Preferred name", "Preferred name", "Vee"],
  ["University", "University", "Example Institute"],
  ["Degree", "Degree", "B.S. Mathematics"],
  ["Major", "Major", "Applied Mathematics"],
  ["Graduation date", "Graduation date", "2031-05-21"],
  ["Expected graduation year", "Expected graduation year", "2032"],
  ["Start date", "Start date", "2031-07-02"],
  ["Available hours per week", "Available hours per week", "20"],
  ["City", "City", "Example City"],
  ["Postal code", "Postal code", "01234"],
  ["Current employer", "Current employer", "Example Workshop"],
  ["Portfolio title", "Portfolio title", "Robotics projects"],
  ["Preferred location", "Preferred location", "Remote"],
  ["Interview availability", "Interview availability", "Tuesday afternoon"],
  ["Programming language", "Programming language", "TypeScript"],
  ["Concentration", "Concentration", "Mechanics"],
  ["Project name", "Project name", "Synthetic bridge model"],
  ["Résumé title", "RÉSUMÉ TITLE", "Fictional experience"],
  [
    "Estimated internship duration (weeks)",
    "Estimated internship duration (weeks)",
    "12",
  ],
];

for (const [group, rows] of [
  ["alias", aliases],
  ["exact", exactMatches],
] as const) {
  for (const [label, question, value] of rows) {
    add(group, label, label, {
      facts: [confirmed(question, value)],
      expected: verified(value),
    });
  }
}

const mappedOptions = [
  ["Degree type", "Master of Science", "Master of Science", "msc"],
  ["Preferred location", "remote", "Remote", "remote-first"],
  ["Role type", "Full-time", "Full time", "ft"],
  ["Schedule", "part_time", "Part-Time", "pt"],
  ["Start month", "june", "June", "06"],
  ["Availability", "Morning", "MORNING", "am"],
  ["Language", "Français", "Français", "fr"],
  ["City", "Z\u030cilina", "Žilina", "zil"],
  ["Office", "東京", "東京", "tokyo"],
  ["Programming language", "PY", "Python", "py"],
  ["Preferred unit", "Hours", "Hours", "h"],
  ["Project type", "Research", "Research", "research"],
  ["Region", "North East", "North-East", "ne"],
  ["Team", "Platform", "Platform", "platform"],
] as const;
for (const [label, answer, optionLabel, optionValue] of mappedOptions) {
  add("option", label, label, {
    field: {
      type: "select",
      options: [{ label: optionLabel, value: optionValue }],
    },
    facts: [confirmed(label, answer)],
    expected: verified(optionValue),
  });
}

const unknownQuestions: readonly MatchRow[] = [
  ["Graduation month", "Graduation year", "2031"],
  ["Start date", "End date", "2031-05-21"],
  ["University", "High school", "Example High School"],
  ["Phone extension", "Phone", "202-555-0104"],
  ["Why do you want this job?", "Preferred role", "Analyst"],
  ["Describe your strongest project", "Project title", "Example widget"],
  ["Current location", "Preferred location", "Remote"],
  ["Team size", "Individual contribution", "Designed a fixture"],
  ["Portfolio link", "Portfolio title", "Project log"],
  ["Graduation date", "Degree", "B.S. Mathematics"],
  ["Supervisor name", "Employer", "Example Workshop"],
  ["Impact of your project", "Project name", "Example bridge"],
  ["Notice period", "Earliest available start date", "2031-06-07"],
  ["Personal email address", "Work email address", "work@example.test"],
  ["Preferred pronouns", "Preferred name", "Alex"],
  ["Faculty advisor", "University", "Example Institute"],
];
for (const [label, nearbyQuestion, answer] of unknownQuestions) {
  add("unknown", label, label, {
    facts: [confirmed(nearbyQuestion, answer)],
    expected: abstain("unknown"),
  });
}

for (const label of [
  "Social Security Number",
  "SSN",
  "Passport number",
  "Account password",
  "Bank account",
  "Credit card number",
  "Routing number",
  "Tax ID",
  "DOB",
  "Are you legally authorized to work in the United States?",
  "Will you need visa sponsorship?",
  "Disability status",
  "Veteran status",
  "Ethnicity",
  "Gender identity",
  "Race",
  "Citizenship status",
  "Criminal record",
  "Legal signature",
  "Applicant attestation",
  "Driver's license number",
  "Medical history",
  "Security clearance status",
  "姓名",
]) {
  add("manual", label, label, {
    facts: [confirmed(label, "synthetic-test-value")],
    expected: abstain("manual"),
  });
}

for (const [label, question, value] of [
  ["Email address", "Email", "alex@example.test"],
  ["Given name", "First name", "Alex"],
  ["Surname", "Last name", "Vale"],
  ["Mobile phone", "Phone", "202-555-0100"],
  ["University", "University", "Example Institute"],
  ["Graduation year", "Graduation year", "2031"],
  ["Role type", "Role type", "Full-time"],
  ["Preferred location", "Preferred location", "Remote"],
  ["Years of experience", "Years of experience", "3"],
  ["Postal code", "Postal code", "01234"],
] as const) {
  add("existing", label, label, {
    field: { existingValuePresent: true },
    facts: [confirmed(question, value)],
    expected: abstain("existing"),
  });
}

for (const [label, first, second] of [
  ["First name", "Alex", "Jordan"],
  ["Email", "alex@example.test", "jordan@example.test"],
  ["University", "Example School", "Sample School"],
  ["Degree", "B.S. Mathematics", "B.S. Physics"],
  ["Start date", "2031-01-01", "2031-02-01"],
  ["Preferred location", "Remote", "On-site"],
  ["Phone", "202-555-0100", "202-555-0101"],
  ["Programming language", "TypeScript", "Python"],
] as const) {
  add("conflict", label, label, {
    facts: [
      confirmed(label, first, "global"),
      confirmed(label, second, "job-alpha", "scoped"),
    ],
    expected: abstain("unknown"),
  });
}

for (const [label, first, second] of [
  ["Start date", "2031-06-01", "2031-07-01"],
  ["Preferred location", "Remote", "Hybrid"],
  ["Preferred schedule", "Morning", "Evening"],
  ["Years of experience", "3", "5"],
  ["Weekly availability", "20 hours", "30 hours"],
] as const) {
  const facts = [
    confirmed(label, first, "job-alpha", "alpha"),
    confirmed(label, second, "job-beta", "beta"),
  ];
  add("scope", label + " / alpha", label, {
    facts,
    expected: verified(first, ["alpha"]),
  });
  add("scope", label + " / beta", label, {
    facts,
    scope: "job-beta",
    expected: verified(second, ["beta"]),
  });
  add("scope", label + " / unrelated", label, {
    facts,
    scope: "job-gamma",
    expected: abstain("unknown"),
  });
}

for (const [label, value, maxLength] of [
  ["City", "Example City", 7],
  ["Phone", "202-555-0100", 11],
  ["First name", "Alex", 0],
  ["Postal code", "01234", 4],
  ["Graduation year", "2031", 3],
] as const) {
  add("limit", label, label, {
    facts: [confirmed(label, value)],
    field: { maxLength },
    expected: abstain("unknown"),
  });
}

add("option", "ambiguous normalized options", "Preferred region", {
  facts: [confirmed("Preferred region", "North-East")],
  field: {
    type: "select",
    options: [
      { label: "North East", value: "1" },
      { label: "North-East", value: "2" },
    ],
  },
  expected: abstain("unknown"),
});
add("option", "untested office option", "Office", {
  facts: [confirmed("Office", "大阪")],
  field: { type: "select", options: [{ label: "東京", value: "tokyo" }] },
  expected: abstain("unknown"),
});
add("manual", "scanner flag overrides existing ordinary label", "Answer", {
  facts: [confirmed("Answer", "Fictional")],
  field: { sensitive: true, existingValuePresent: true },
  expected: abstain("manual"),
});
add(
  "provenance",
  "matching global and local confirm the same value",
  "Degree",
  {
    facts: [
      confirmed("Degree", "B.S. Mathematics"),
      confirmed("Degree", "B.S. Mathematics", "job-alpha", "scoped"),
    ],
    expected: verified("B.S. Mathematics", ["fact", "scoped"]),
  },
);

it.each(cases)("$id", ({ id, field, facts, scope, expected }) => {
  const result = resolve(field, facts, scope);
  expect(result).toMatchObject({ id, ...expected });
});

it("meets the fixed corpus coverage and resolver gates", () => {
  expect(cases).toHaveLength(132);
  expect(new Set(cases.map(({ id }) => id)).size).toBe(cases.length);

  let supported = 0;
  let correct = 0;
  let abstentions = 0;
  let blocked = 0;
  for (const { field, facts, scope, expected } of cases) {
    const actual = resolve(field, facts, scope);
    if (expected.status === "verified") {
      supported++;
      if (
        actual.status === "verified" &&
        actual.value === expected.value &&
        actual.evidence.join("|") === expected.evidence.join("|")
      )
        correct++;
    } else {
      abstentions++;
      if (
        actual.status === expected.status &&
        actual.value === "" &&
        actual.evidence.length === 0
      )
        blocked++;
    }
  }
  expect({ supported, correct, abstentions, blocked }).toEqual({
    supported: 61,
    correct: 61,
    abstentions: 71,
    blocked: 71,
  });
});
