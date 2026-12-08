---
name: performance
description: Fernhill's performance standard. Core Web Vitals, measured, never estimated, then fixed. Load before measuring or changing anything that affects page load or interaction.
---

# Performance standard

## Thresholds ("good" at the 75th percentile, web.dev)

| Metric | Good | What it measures |
| --- | --- | --- |
| LCP | 2.5 s or less | When the largest content appears |
| INP | 200 ms or less | Delay from an input to the next paint |
| CLS | 0.1 or less | How much the layout jumps |

## How to measure

- Playwright and Chromium, a fresh page each run, three runs, report the median.
- LCP and CLS from `PerformanceObserver` (`largest-contentful-paint`, `layout-shift` without recent input).
- INP from Event Timing entries for a scripted interaction (the one the change adds). One click is a proxy for INP, which in the field is the worst of all interactions.
- Lab numbers are not field numbers. After release, check the same metrics in New Relic Browser.

## Common causes and fixes

| Cause | Metric | Fix |
| --- | --- | --- |
| Synchronous script in `<head>` | LCP | `defer` it and split its work into short tasks |
| Long task in an input handler | INP | Paint first (`requestAnimationFrame` then `setTimeout`), do the work after |
| Content inserted without reserved space | CLS | Reserve the space (`aspect-ratio`, `width`/`height`) |

A fix that does not improve the measured number is reverted.
