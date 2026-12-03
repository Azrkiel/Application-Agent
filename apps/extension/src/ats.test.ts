import { expect, it } from "vitest";
import { detectApplication } from "./ats";

// Fictional board names and IDs exercise the supported route shapes only.
const id = "a1a10001-1210-4010-8300-a1b2c3d4e5f6";

it.each([
  ["https://boards.greenhouse.io/imaginary/jobs/123456", "greenhouse"],
  [
    "https://job-boards.greenhouse.io/fictitious/jobs/789/?tracking=fixture",
    "greenhouse",
  ],
  [`https://jobs.lever.co/imaginary/${id}`, "lever"],
  [`https://jobs.eu.lever.co/imaginary/${id}/apply`, "lever"],
  [`https://jobs.ashbyhq.com/imaginary/${id}`, "ashby"],
  [`https://jobs.ashbyhq.com/imaginary/${id}/application`, "ashby"],
  [
    "https://fictitious.wd5.myworkdayjobs.com/en-US/example/job/Remote/Fictional-Role_R123",
    "workday",
  ],
  [
    "https://imaginary.wd1.myworkdayjobs.com/CareerPage/job/Sample%20City/Example_1000/apply",
    "workday",
  ],
])("recognizes a job-specific route for %s", (url, platform) => {
  expect(detectApplication(url)).toBe(platform);
});

it.each([
  undefined,
  "not a URL",
  "http://boards.greenhouse.io/imaginary/jobs/12345",
  "https://boards.greenhouse.io:8080/imaginary/jobs/12345",
  "https://fictitious@boards.greenhouse.io/imaginary/jobs/12345",
  "https://boards.greenhouse.io/imaginary",
  "https://boards.greenhouse.io/embed/job_app?for=imaginary&token=12345",
  "https://boards.greenhouse.io.example.test/imaginary/jobs/12345",
  "https://jobs.lever.co/imaginary",
  `https://jobs.lever.co/imaginary/${id}/unrelated`,
  "https://jobs.ashbyhq.com/imaginary/roster",
  "https://wd5.myworkdayjobs.com/en-US/example/job/Remote/Fictional-Role_R123",
  "https://imaginary.wd5.myworkdayjobs.com/en-US/example",
  "https://imaginary.wd5.myworkdayjobs.com/en-US/example/login",
  "https://imaginary.example.test/example/job/Remote/Fictional-Role_R123",
])("abstains on unrelated or ambiguous routes for %s", (url) => {
  expect(detectApplication(url)).toBeUndefined();
});
