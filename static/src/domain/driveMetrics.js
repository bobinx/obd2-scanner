export const INITIAL_DRIVE_SCORE = {
  score: 100,
  smoothness: 100,
  eco: 100,
  smoothnessRaw: 100,
  ecoRaw: 100,
  harshAccel: 0,
  hardBrake: 0,
  highRpm: 0,
};

export const INITIAL_PREV_DRIVE = {
  t: null,
  accelT: null,
  accelSpeed: null,
  accelThrottle: null,
  smoothSpeed: null,
  lastHarshTs: 0,
  lastBrakeTs: 0,
  lastHighRpmTs: 0,
};

export const INITIAL_PERF_TIMER = {
  state: "idle", // idle | armed | running | done
  startTs: null,
  t60: null,
  t100: null,
  lastT60: null,
  lastT100: null,
  best60: null,
  best100: null,
  prevSpd: null,
  prevTs: null,
  peakSpd: 0,
  progressPeakSpd: 0,
  lastProgressTs: null,
};

export function stepDriveScore(ds, prevD, m, profNow, nowMs) {
  const nextPrev = { ...prevD };
  const spd = m.speed;
  const rpmVal = m.rpm;
  const thr = m.throttle;
  const dtStep = nextPrev.t != null ? Math.min(2.0, Math.max(0, (nowMs - nextPrev.t) / 1000.0)) : 0;
  nextPrev.t = nowMs;

  let harshAccelEvent = 0;
  let hardBrakeEvent = 0;
  let highRpmEvent = 0;
  const highRpmThresh = (profNow?.redline_rpm || 6000) * 0.65;
  const isHighRpmNow = rpmVal != null && rpmVal > highRpmThresh;
  if (isHighRpmNow && nowMs - nextPrev.lastHighRpmTs >= 5000) {
    nextPrev.lastHighRpmTs = nowMs;
    highRpmEvent = 1;
  }

  if (spd != null) {
    const smoothSpd = nextPrev.smoothSpeed == null ? spd : (nextPrev.smoothSpeed * 0.6 + spd * 0.4);
    nextPrev.smoothSpeed = smoothSpd;
    if (nextPrev.accelT == null) {
      nextPrev.accelT = nowMs;
      nextPrev.accelSpeed = smoothSpd;
      nextPrev.accelThrottle = thr ?? null;
    } else {
      const dtAccel = (nowMs - nextPrev.accelT) / 1000.0;
      if (dtAccel >= 0.4 && dtAccel < 5.0) {
        const accelMs2 = ((smoothSpd - nextPrev.accelSpeed) / 3.6) / dtAccel;
        const thrRate = (thr != null && nextPrev.accelThrottle != null) ? (thr - nextPrev.accelThrottle) / dtAccel : 0;
        if ((accelMs2 > 2.8 || thrRate > 35) && nowMs - nextPrev.lastHarshTs >= 3000) {
          nextPrev.lastHarshTs = nowMs;
          harshAccelEvent = 1;
        }
        if (accelMs2 < -3.2 && nowMs - nextPrev.lastBrakeTs >= 3000) {
          nextPrev.lastBrakeTs = nowMs;
          hardBrakeEvent = 1;
        }
        nextPrev.accelT = nowMs;
        nextPrev.accelSpeed = smoothSpd;
        nextPrev.accelThrottle = thr ?? nextPrev.accelThrottle;
      } else if (dtAccel >= 5.0) {
        nextPrev.accelT = nowMs;
        nextPrev.accelSpeed = smoothSpd;
        nextPrev.accelThrottle = thr ?? null;
      }
    }
  }

  if (dtStep <= 0 && !harshAccelEvent && !hardBrakeEvent && !highRpmEvent) {
    return { driveScore: ds, prevDriveState: nextPrev, changed: false };
  }

  let sm = ds.smoothnessRaw ?? ds.smoothness;
  let ec = ds.ecoRaw ?? ds.eco;
  if (harshAccelEvent) { sm -= 6; ec -= 4; }
  if (hardBrakeEvent) { sm -= 7; }
  if (isHighRpmNow) { ec -= 2.5 * dtStep; }
  if ((spd ?? 0) > 5 && !harshAccelEvent && !hardBrakeEvent && !isHighRpmNow) {
    sm = Math.min(100, sm + 0.4 * dtStep);
    ec = Math.min(100, ec + 0.4 * dtStep);
  }
  sm = Math.max(0, Math.min(100, sm));
  ec = Math.max(0, Math.min(100, ec));
  const smoothness = Math.round(sm);
  const eco = Math.round(ec);
  const score = Math.round(sm * 0.6 + ec * 0.4);

  return {
    driveScore: {
      score,
      smoothness,
      eco,
      smoothnessRaw: sm,
      ecoRaw: ec,
      harshAccel: ds.harshAccel + harshAccelEvent,
      hardBrake: ds.hardBrake + hardBrakeEvent,
      highRpm: ds.highRpm + highRpmEvent,
    },
    prevDriveState: nextPrev,
    changed: true,
  };
}

function interpCross(pSpd, pTs, cSpd, cTs, target) {
  if (pSpd != null && pTs != null && cSpd > pSpd && pSpd < target && cSpd >= target) {
    return pTs + ((target - pSpd) / (cSpd - pSpd)) * (cTs - pTs);
  }
  return cTs;
}

export function stepPerfTimer(pt, spd, nowMs) {
  if (spd == null) return pt;
  if (spd <= 1) {
    if (pt.state === "armed") {
      return { ...pt, prevSpd: spd, prevTs: nowMs };
    }
    return {
      ...pt,
      state: "armed",
      startTs: null,
      t60: null,
      t100: null,
      lastT60: pt.t60 ?? pt.lastT60,
      lastT100: pt.t100 ?? pt.lastT100,
      prevSpd: spd,
      prevTs: nowMs,
      peakSpd: 0,
      progressPeakSpd: 0,
      lastProgressTs: null,
    };
  }
  if (spd > 1 && pt.state === "armed") {
    const startTs = interpCross(pt.prevSpd, pt.prevTs, spd, nowMs, 1);
    return {
      ...pt,
      state: "running",
      startTs,
      t60: null,
      t100: null,
      prevSpd: spd,
      prevTs: nowMs,
      peakSpd: spd,
      progressPeakSpd: spd,
      lastProgressTs: nowMs,
    };
  }
  if (pt.state === "running" && pt.startTs != null) {
    const nextPeak = Math.max(pt.peakSpd || 0, spd);
    const advanced = spd > (pt.progressPeakSpd || 0) + 1;
    const nextProgressPeak = advanced ? spd : (pt.progressPeakSpd || 0);
    const nextProgressTs = advanced ? nowMs : (pt.lastProgressTs || pt.startTs);
    const stalled = (nowMs - nextProgressTs) > 15000 || (nowMs - pt.startTs) > 45000;
    const dropped = spd < nextPeak - 10;
    if (stalled || dropped) {
      return {
        ...pt,
        state: "idle",
        startTs: null,
        t60: null,
        t100: null,
        lastT60: pt.t60 ?? pt.lastT60,
        lastT100: pt.t100 ?? pt.lastT100,
        prevSpd: spd,
        prevTs: nowMs,
        peakSpd: 0,
        progressPeakSpd: 0,
        lastProgressTs: null,
      };
    }
    let t60 = pt.t60;
    if (t60 == null && spd >= 60) {
      const c60 = interpCross(pt.prevSpd, pt.prevTs, spd, nowMs, 60);
      t60 = Math.round(((c60 - pt.startTs) / 1000.0) * 100) / 100;
    }
    let t100 = pt.t100;
    if (t100 == null && spd >= 100) {
      const c100 = interpCross(pt.prevSpd, pt.prevTs, spd, nowMs, 100);
      t100 = Math.round(((c100 - pt.startTs) / 1000.0) * 100) / 100;
    }
    const best60 = t60 != null ? (pt.best60 == null ? t60 : Math.min(pt.best60, t60)) : pt.best60;
    const best100 = t100 != null ? (pt.best100 == null ? t100 : Math.min(pt.best100, t100)) : pt.best100;
    const nextState = t100 != null ? "done" : "running";
    return {
      ...pt,
      state: nextState,
      t60,
      t100,
      lastT60: t100 != null ? t60 : pt.lastT60,
      lastT100: t100 != null ? t100 : pt.lastT100,
      best60,
      best100,
      prevSpd: spd,
      prevTs: nowMs,
      peakSpd: nextPeak,
      progressPeakSpd: nextProgressPeak,
      lastProgressTs: nextProgressTs,
    };
  }
  return { ...pt, prevSpd: spd, prevTs: nowMs };
}

export function formatDuration(sec) {
  if (sec == null || !Number.isFinite(Number(sec)) || Number(sec) < 0) return "--";
  const total = Math.floor(Number(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
