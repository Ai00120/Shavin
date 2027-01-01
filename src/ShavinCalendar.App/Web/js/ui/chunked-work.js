// Sliced derived models (ADR-018).
//
// Each function here runs a core job that already exposes its own steps, one
// step at a time, between slices of the page's time budget.  The core stays
// pure and synchronous: it publishes the step list (`searchIndexSources`,
// `prepareReport`/`finishReport`, `prepareReview`/`finishReview`,
// `icsParseSteps`), and this layer only decides when to give the event loop a
// turn.  Because the steps are the core's own, a sliced build is identical to
// the synchronous build rather than a second implementation of it.
import { runChunked } from './chunked.js';
import { createSearchIndex, searchIndexSources, upsertSearchRecord } from '../core/search.js';
import { prepareReport, finishReport } from '../core/reports.js';
import { prepareReview, finishReview } from '../core/review.js';
import { icsParseSteps } from '../core/ics.js';

/** Builds the search index between slices; `index` is null when aborted. */
export async function buildSearchIndexChunked(document, {
  timeZoneId = 'UTC', budgetMs, onProgress, signal, scheduler
} = {}) {
  const sources = searchIndexSources(document);
  const index = createSearchIndex({ timeZoneId });
  const run = await runChunked(
    sources,
    (source) => upsertSearchRecord(index, source.kind, source.record),
    { budgetMs, onProgress, signal, scheduler }
  );
  return {
    index: run.aborted ? null : index,
    aborted: run.aborted,
    processed: run.processed,
    total: run.total,
    chunks: run.chunks,
    maxChunkMs: run.maxChunkMs,
    longTask: run.longTask
  };
}

/** Builds the personal report between metric groups; `model` is null when aborted. */
export async function buildPersonalReportChunked(options, { budgetMs, onProgress, signal, scheduler } = {}) {
  const prepared = prepareReport(options);
  const metrics = {};
  const run = await runChunked(
    prepared.steps,
    (step) => Object.assign(metrics, step.build()),
    { budgetMs, onProgress, signal, scheduler }
  );
  return {
    model: run.aborted ? null : finishReport(prepared, metrics),
    aborted: run.aborted,
    processed: run.processed,
    total: run.total,
    chunks: run.chunks,
    maxChunkMs: run.maxChunkMs,
    longTask: run.longTask
  };
}

/** Builds the day/week review between sections; `model` is null when aborted. */
export async function buildReviewChunked(options, { budgetMs, onProgress, signal, scheduler } = {}) {
  const prepared = prepareReview(options);
  const lists = {};
  const run = await runChunked(
    prepared.steps,
    (step) => { lists[step.id] = step.build(); },
    { budgetMs, onProgress, signal, scheduler }
  );
  return {
    model: run.aborted ? null : finishReview(prepared, lists),
    aborted: run.aborted,
    processed: run.processed,
    total: run.total,
    chunks: run.chunks,
    maxChunkMs: run.maxChunkMs,
    longTask: run.longTask
  };
}

/**
 * Reads an iCalendar file between slices; `parsed` is null when aborted, so a
 * cancelled import has produced no report and the caller writes nothing.
 * The reader's own progress markers (line counts) are forwarded as `onProgress`
 * so a slice is measured in lines, not in yields.
 */
export async function parseICSChunked(text, {
  defaultTimeZone, stepLines, budgetMs, onProgress, signal, scheduler
} = {}) {
  const run = await runChunked(
    icsParseSteps(text, { defaultTimeZone, stepLines }),
    (marker) => onProgress?.({
      ...marker,
      ratio: marker.total ? Math.min(1, marker.processed / marker.total) : null,
      done: false
    }),
    { budgetMs, signal, scheduler }
  );
  return {
    parsed: run.aborted ? null : run.value,
    aborted: run.aborted,
    processed: run.processed,
    total: run.total,
    chunks: run.chunks,
    maxChunkMs: run.maxChunkMs,
    longTask: run.longTask
  };
}
