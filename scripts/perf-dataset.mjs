// Deterministic synthetic documents for the P8-06 performance profile.
// The content is generated on purpose: no user data and no personal text can
// reach a benchmark log, and a fixed seed keeps two runs comparable.
import { createDefaultData, upgradeData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

// A fixed seed keeps every run comparable; the content is synthetic on purpose
// so no personal text can reach a benchmark log.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE_ISO = '2025-01-06';
const DAY_MS = 86400000;
const isoAfter = (days) => new Date(Date.parse(`${BASE_ISO}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// 10 % of the events are weekly recurring, which is the shape that makes the
// occurrence expansion do real work; the rest are single events.
export function buildDocument({ events = 0, tasks = 0, notes = 0, seed = 20260101 } = {}) {
  const random = mulberry32(seed);
  const data = createDefaultData();
  const eventList = [];
  for (let i = 0; i < events; i += 1) {
    const recurring = i % 10 === 0;
    const day = isoAfter(Math.floor(random() * 730));
    eventList.push({
      id: `evt_perf_${i}`,
      uid: `perf-${i}@shavin.local`,
      title: `Perf event ${i}`,
      description: `synthetic description ${i}`,
      location: `room ${i % 20}`,
      start: { date: day, time: `${String(8 + (i % 10)).padStart(2, '0')}:00`, tz: 'Asia/Tehran' },
      durationMinutes: 30 + (i % 4) * 15,
      allDay: i % 17 === 0,
      recurrence: recurring ? { freq: 'weekly', interval: 1 } : null,
      reminders: i % 3 === 0 ? [{ minutesBefore: 10 }] : []
    });
  }
  const taskList = [];
  for (let i = 0; i < tasks; i += 1) {
    taskList.push({
      id: `task_perf_${i}`,
      title: `Perf task ${i}`,
      notes: `synthetic task ${i}`,
      dueDate: isoAfter(Math.floor(random() * 730)),
      status: i % 4 === 0 ? 'done' : 'todo',
      priority: ['low', 'normal', 'high'][i % 3]
    });
  }
  const noteMap = {};
  for (let i = 0; i < notes; i += 1) {
    const iso = isoAfter(Math.floor(random() * 730));
    noteMap[`${1403 + Math.floor(i / 372)}/${String(1 + Math.floor((i % 372) / 31)).padStart(2, '0')}/${String(1 + (i % 31)).padStart(2, '0')}`] =
      `synthetic note ${i} ${'x'.repeat(120)}`;
  }
  return upgradeData({
    ...data,
    events: eventList,
    tasks: taskList,
    notes: noteMap
  });
}

