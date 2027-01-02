# What a bot review and its request answer

Each file is `{ "source", "status", "body" }`: where it comes from, the HTTP status, and the body GitHub sends. `source` is `documentation` until the same call has been made for real; only then is it `live`.

No file here holds a real login, link or text. Logins are the two names the REST API gives Copilot and the invented `octo-owner`; links point at `github.com/acme/app`; every review and comment text starts with `Invented text:`; ids, times and hashes are made up.

One real call was made on 2027-01-02, against a private repository: one request with an unknown level and one at `lite`. GitHub refused both, so no review exists and everything about a review is still from the documentation and from public reads.

Sources, read on 2027-01-02:

- REST documentation, "REST API endpoints for Copilot code review": `https://docs.github.com/en/rest/pulls/copilot-code-review`.
- The field names of reviews and inline comments: REST reads of public pull requests with Copilot review rounds.

| File | Call | Source, date | What is not documented and was made up |
|---|---|---|---|
| `request-201.json` | `POST pulls/{n}/copilot-code-review` | documentation, 2027-01-02 | the value of `node_id` |
| `request-409.json` | the same while a request is pending | documentation, 2027-01-02 | the whole body but the status |
| `request-422-level.json` | the same with a level GitHub does not take | live, 2027-01-02 | nothing; `documentation_url` is left out |
| `review-findings.json` | `GET pulls/{n}/reviews` | documentation, 2027-01-02; shape of public reviews | every value |
| `review-clean.json` | the same | documentation, 2027-01-02; shape of public reviews | every value |
| `review-failed.json` | the same | documentation, 2027-01-02; shape of public reviews | every value; the words `unable to review this pull request` are the ones public reviews carry, and the documentation does not name them |
| `comments.json` | `GET pulls/{n}/comments` | documentation, 2027-01-02; shape of public comments | every value |

What the real calls showed:

- An unknown level is answered `422` with `failure_reason` `INVALID_REVIEW_EFFORT`, and the levels stand in `message` as one sentence: `adaptive, lite, balanced, max`. `adaptive` lets Copilot pick a level, up to Max, so it is not a cheap level.
- The level is checked before the account. An account with no Copilot license still gets that list, so the list does not say what this account may use.
- The request at `lite` was then answered `422` with this body, `documentation_url` left out:

```json
{ "message": "The actor does not have a Copilot license that includes code review, or code review is disabled by their organization's Copilot policy.", "status": "422", "failure_reason": "ACTOR_INELIGIBLE" }
```

- Both calls sent no `X-GitHub-Api-Version` header and were served as `2022-11-28`.
- Not seen: `201`, `409`, a review, an inline comment.

What the public reads showed and a reader of these answers has to allow for:

- Copilot has two names in REST: `copilot-pull-request-reviewer[bot]` on a review and `Copilot` on an inline comment. Both have the type `Bot`.
- A comment that opens a thread has no `in_reply_to_id` field at all; it is not `null`.
- `line` can be `null` on a comment whose line moved; `original_line` keeps the number.
- A review with nothing to report still carries a summary text.
- A review that could not be done is `COMMENTED` with no comment, as a clean one is. Only its text differs.
- A review names its level in `copilot_code_review_effort`.
