# Advisor extension

The advisor extension lets a Pi session explicitly ask another configured model
for a review opinion. It is intended for on-demand second opinions, not for
automatic background inference.

Safety properties:

- calls happen only through `/advisor ask` or an explicitly enabled,
  per-call-confirmed `advisor_ask` tool call;
- the tool is disabled by default;
- the selected default and unavailable marks live in session state only;
- no Pi config files are written by the extension;
- prompts are rejected on empty input, size limits, and best-effort credential
  pattern checks; these checks cannot detect arbitrary secrets or URLs, so
  review prompts before sending.

## Install

The extension ships in this Pi package. Install or update the package with Pi:

```sh
pi install git:github.com/super617/pi-develop-skill
```

If the advisor support is only on an unmerged branch or commit, pin that ref:

```sh
pi install git:github.com/super617/pi-develop-skill@<branch-or-commit>
```

After install or update, start a new Pi session or run `/reload`.

## Commands

```text
/advisor help
/advisor list
/advisor set <provider/model>
/advisor clear
/advisor ask [--model provider/model] <prompt>
/advisor enable-tool
/advisor disable-tool
```

- `/advisor list` lists models available in the current scope with configured
  credentials. It does not prove endpoint reachability or working inference.
- `/advisor set` stores a session-only default. `/advisor clear` clears the
  default and unavailable marks.
- `/advisor ask` requires interactive confirmation showing the selected model
  and prompt before any request is sent. Interactive UI is required; in
  non-interactive runs the request fails closed without sending anything.
- `/advisor enable-tool` adds the `advisor_ask` tool to the active tools for the
  session. Every tool call still requires per-call interactive confirmation.
  `/advisor disable-tool` removes it from the active tools.

`advisor_ask` accepts `prompt` and an optional one-time `model` override. The
override does not change the session default. In non-UI modes the tool call is
blocked without sending an external request.

## Tests

Run the package tests from the repository root:

```sh
node --test tests/advisor-core.test.mjs
npm test
```

The core tests use a mock model registry and make no real inference calls.
