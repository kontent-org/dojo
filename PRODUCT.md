# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

The docs site: Astro Starlight in `site/`, deployed to Cloudflare Pages behind Cloudflare Access (team only). Its pages are generated from the repo's README at build time, so the README stays the one source.

## Users

Kontent's developers, first: teammates who install dojo, work through an exercise (a mini-project a test at a time), use the TUI and their own agents (Claude Code, Codex, Gemini CLI, Copilot, OpenCode, Cursor) as tutors, and keep an eye on what asking a model costs. Second: whoever sets up exercises and maintains dojo.

## Product Purpose

dojo reserves code for a person to write, so they learn it, while every agent they use guides, hints, debugs, reviews and writes tests instead of writing that code. It makes this a team habit rather than a favour each person asks of their own agent. Success: the person can write, explain and debug the reserved code themselves.

## Positioning

The exercise is a committed JSON file every agent of everyone respects: a guard hook refuses agents' edits to the reserved files, the tests are the specification, and hints come one rung at a time. It works across agents and models, and spends as few credits as it can (local models first, the cheapest model for the task, cached prompts, saved answers, a daily budget).

## Operating Context

Used in a terminal and in coding agents, inside a repo that has `docs/learning/exercises`. The CLI (`dojo`), the TUI (bare `dojo`), the Claude Code plugin's skills (`/dojo:hint`, `/dojo:tasks`, …). Installed per person, from GitHub Releases (`install.sh`) or GitHub Packages (npm, pnpm, yarn, bun). The repo and packages are private to the kontent-org GitHub organization.

## Capabilities and Constraints

- Commands: ui, list, tasks, status, next, play, new, unlock, lock, done, hint, debug, review, ask, model, usage, setup, version, init, sync.
- Runs on Bun. Rust exercises read per-test results from cargo; other languages only pass or fail.
- Only a person unlocks an exercise; agents never do.
- Internal: no public claims, pricing, or customers.

## Brand Commitments

The name is lowercase "dojo". Plain, direct English; short sentences; no jargon where a plain word works. It belongs to Kontent (kontent-org).

## Evidence on Hand

The README (`README.md`) is the content. A real exercise lives in kontent's repo (Media Validation). No testimonials, metrics or screenshots beyond what the README shows; don't invent any.

## Product Principles

1. The person writes; the agent teaches.
2. The tests are the specification.
3. Free before paid: say what a model call costs before it is made.
4. One source of truth: the README, the exercise file, the release.
