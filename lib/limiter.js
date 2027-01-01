// A small in-memory rate limiter: a per-visitor hourly limit plus a total daily cap.
// It protects the shared free-tier quota. Nothing is written to disk.

export function createLimiter({ perHour, perDayTotal, now = () => Date.now() }) {
  const visitors = new Map(); // id -> timestamps within the last hour
  let day = dayOf(now());
  let usedToday = 0;

  function check(id) {
    const t = now();
    if (dayOf(t) !== day) {
      day = dayOf(t);
      usedToday = 0;
    }
    if (usedToday >= perDayTotal) {
      throw limited('Today\'s free quota for this demo is used up. Please come back tomorrow.');
    }
    const recent = (visitors.get(id) || []).filter((stamp) => t - stamp < 3600_000);
    if (recent.length >= perHour) {
      throw limited('You have made a lot of requests in the last hour. Please wait a little and try again.');
    }
    recent.push(t);
    visitors.set(id, recent);
    usedToday += 1;
    if (visitors.size > 5000) prune(t);
  }

  function prune(t) {
    for (const [id, stamps] of visitors) {
      if (!stamps.some((stamp) => t - stamp < 3600_000)) visitors.delete(id);
    }
  }

  return { check };
}

function dayOf(t) {
  return Math.floor(t / 86_400_000);
}

function limited(message) {
  const err = new Error(message);
  err.status = 429;
  err.expose = true;
  return err;
}
