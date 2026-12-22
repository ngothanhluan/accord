---
id: "ST-9"
title: "Export"
type: story
status: open
lane: M
ui: false
---
## Intent
Owners can export their report as CSV.
Expected size: 5 tasks

## Acceptance criteria
```gherkin
Feature: Export

  @ac-1 @test:export#writes-csv
  Scenario: export writes a csv
    Given a report
    When the owner exports it
    Then a csv file is written

  @ac-2 @test:export#escapes-commas
  Scenario: commas are escaped
    Given a cell with a comma
    When the owner exports it
    Then the cell is quoted
```

## Vetoes
- No new dependency.

## Decisions
- D-01 Use the existing writer — "reuse what we have"

## Corrections

## Open questions
- [x] Delimiter? Comma.

## Approach
Extend the existing report writer with a csv mode.
