// Coalesces the layout reads a resize storm would otherwise repeat. A live
// native resize raises many resize events; one animation frame is the most the
// page can paint, so the work runs once per frame instead of once per event.
// The frame functions are injectable so the policy is testable in Node.
const defaultRequestFrame = (callback) => (
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(callback)
    : setTimeout(callback, 16)
);

const defaultCancelFrame = (handle) => {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle);
  else clearTimeout(handle);
};

export function createResizeCoalescer(run, { requestFrame, cancelFrame } = {}) {
  if (typeof run !== 'function') throw new TypeError('createResizeCoalescer needs a function');
  const request = typeof requestFrame === 'function' ? requestFrame : defaultRequestFrame;
  const cancel = typeof cancelFrame === 'function' ? cancelFrame : defaultCancelFrame;
  let pending = null;

  const schedule = () => {
    if (pending !== null) return;
    pending = request(() => {
      pending = null;
      run();
    });
  };

  schedule.cancel = () => {
    if (pending === null) return;
    cancel(pending);
    pending = null;
  };

  schedule.pending = () => pending !== null;

  return schedule;
}
