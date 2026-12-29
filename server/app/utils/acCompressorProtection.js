const lastTurnedOffAtMs = new Map();

export function getCompressorProtectionSeconds() {
  const raw = Number(process.env.COMPRESSOR_PROTECTION_SECONDS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 180;
}

export function isAcOnStatus(status) {
  return ['on', 'active'].includes(String(status || '').trim().toLowerCase());
}

export function isAcOffStatus(status) {
  return ['off', 'inactive', 'nonaktif'].includes(String(status || '').trim().toLowerCase());
}

export function checkCompressorProtection(acControlId, nowMs = Date.now()) {
  const cooldownSeconds = getCompressorProtectionSeconds();
  if (cooldownSeconds <= 0) return { allowed: true, remainingSeconds: 0 };

  const lastOff = lastTurnedOffAtMs.get(String(acControlId));
  if (lastOff === undefined) return { allowed: true, remainingSeconds: 0 };

  const elapsedSeconds = (nowMs - lastOff) / 1000;
  if (elapsedSeconds < cooldownSeconds) {
    const remainingSeconds = Math.ceil(cooldownSeconds - elapsedSeconds);
    return {
      allowed: false,
      remainingSeconds,
      message: `AC compressor protection active. Please wait ${remainingSeconds}s before turning ON again.`,
    };
  }
  return { allowed: true, remainingSeconds: 0 };
}

export function recordAcTurnedOff(acControlId, nowMs = Date.now()) {
  if (acControlId) {
    lastTurnedOffAtMs.set(String(acControlId), nowMs);
  }
}
