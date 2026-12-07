const NORMAL_START = Date.parse('2026-11-12T00:00:00+07:00');
const LATE_START = Date.parse('2026-12-05T00:00:00+07:00');
const REGISTRATION_CLOSE = Date.parse('2026-12-12T00:00:00+07:00');
const COMPETITION_CLOSE = { 'smart competition': Date.parse('2026-12-09T00:00:00+07:00') };

// Kloter registrasi. Key-nya disimpan di Team.payment_tier oleh Treasury.
export const REGISTRATION_TIERS = {
  early_bird: { amount: 150000, usd: 12, tier: 'Early Bird' },
  normal: { amount: 175000, usd: 14, tier: 'Normal Registration' },
  late: { amount: 225000, usd: 18, tier: 'Late Registration' }
};

const toTime = (value) => {
  if (value == null) return NaN;
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
};

// Kloter sesuai tanggal daftar, tanpa memeriksa apakah registrasi sudah tutup.
export function registrationTierAt(value) {
  const time = toTime(value);
  if (!Number.isFinite(time)) return null;
  if (time < NORMAL_START) return 'early_bird';
  if (time < LATE_START) return 'normal';
  return 'late';
}

export function registrationPriceAt(value, competition) {
  const tier = registrationTierAt(value);
  if (!tier) return null;
  if (tier === 'late' && toTime(value) >= (COMPETITION_CLOSE[competition] ?? REGISTRATION_CLOSE)) return null;
  return { ...REGISTRATION_TIERS[tier] };
}
