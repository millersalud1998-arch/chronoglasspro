// ChrosnoGlassPro v9 — cálculo de nómina compatible con la v8.
// Con multiplicadores = 1, descanso = 0 y tipo "work", el resultado
// es exactamente horas * tarifa, como en la versión anterior.

export const ENTRY_TYPES = ["work", "rest", "vacation", "sick", "absence", "holiday"];

export function toMinutes12h(timeStr, period = "AM") {
  if (!timeStr) return 0;
  const [rawH, rawM] = String(timeStr).split(":").map(Number);
  if (!Number.isFinite(rawH) || !Number.isFinite(rawM)) return 0;
  let h = rawH % 12;
  if (period === "PM") h += 12;
  return h * 60 + rawM;
}

export function grossHoursFromRange(start, startPeriod, end, endPeriod) {
  if (!start || !end) return 0;
  let diff = toMinutes12h(end, endPeriod) - toMinutes12h(start, startPeriod);
  if (diff < 0) diff += 1440;
  return diff / 60;
}

export function isWeekendDate(dateKey) {
  const day = new Date(`${dateKey}T12:00:00`).getDay();
  return day === 0 || day === 6;
}

function easterSunday(year, orthodox = false) {
  // Algoritmos gregoriano (Meeus) y juliano/ortodoxo convertidos a fecha civil.
  if (!orthodox) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }
  const a = year % 4, b = year % 7, c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  // La Pascua juliana cae 13 días después en el calendario gregoriano
  // durante 1900–2099.
  return new Date(Date.UTC(year, month - 1, day + 13));
}

function addDaysUTC(date, days) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function keyUTC(date) {
  return date.toISOString().slice(0, 10);
}

// Festivos integrados orientativos y editables desde la app con
// festivos personalizados. No sustituyen el calendario oficial local.
export function builtInHolidays(country, year) {
  const fixed = {
    PL: ["01-01", "01-06", "05-01", "05-03", "08-15", "11-01", "11-11", "12-25", "12-26"],
    ES: ["01-01", "01-06", "05-01", "08-15", "10-12", "11-01", "12-06", "12-08", "12-25"],
    CO: ["01-01", "01-06", "03-19", "05-01", "06-29", "07-20", "08-07", "08-15", "10-12", "11-01", "11-11", "12-08", "12-25"],
    DE: ["01-01", "05-01", "10-03", "12-25", "12-26"],
    UA: ["01-01", "03-08", "05-01", "05-08", "06-28", "07-15", "08-24", "10-01", "12-25"],
    RU: ["01-01", "01-02", "01-03", "01-04", "01-05", "01-06", "01-07", "01-08", "02-23", "03-08", "05-01", "05-09", "06-12", "11-04"],
    IN: ["01-26", "08-15", "10-02", "12-25"]
  };
  const result = new Set((fixed[country] || []).map((md) => `${year}-${md}`));
  const easter = easterSunday(year, country === "UA" || country === "RU");
  if (["PL", "ES", "DE", "CO"].includes(country)) {
    result.add(keyUTC(addDaysUTC(easter, -2))); // Viernes Santo (no en toda España/DE varía)
    result.add(keyUTC(addDaysUTC(easter, 1)));  // Lunes de Pascua
  }
  if (["PL", "CO", "DE"].includes(country)) {
    result.add(keyUTC(addDaysUTC(easter, 49))); // Pentecostés
    result.add(keyUTC(addDaysUTC(easter, 60))); // Corpus Christi donde aplica
  }
  if (country === "UA") result.add(keyUTC(addDaysUTC(easter, 49)));
  return result;
}

export function holidayForDate(dateKey, country = "PL", customHolidays = []) {
  if (!dateKey) return false;
  const year = Number(dateKey.slice(0, 4));
  if (builtInHolidays(country, year).has(dateKey)) return true;
  return (customHolidays || []).some((holiday) =>
    holiday === dateKey || holiday?.date === dateKey
  );
}

export function nightHoursFromRange(start, startPeriod, end, endPeriod, nightStart = 22, nightEnd = 6) {
  if (!start || !end) return 0;
  let startMin = toMinutes12h(start, startPeriod);
  let endMin = toMinutes12h(end, endPeriod);
  if (endMin <= startMin) endMin += 1440;
  let minutes = 0;
  for (let minute = startMin; minute < endMin; minute += 1) {
    const hour = Math.floor((minute % 1440) / 60);
    const isNight = nightStart > nightEnd
      ? hour >= nightStart || hour < nightEnd
      : hour >= nightStart && hour < nightEnd;
    if (isNight) minutes += 1;
  }
  return minutes / 60;
}

const num = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export function calculateEntryPay(entry = {}, job = {}, options = {}) {
  const type = ENTRY_TYPES.includes(entry.type) ? entry.type : "work";
  const rate = Math.max(0, num(entry.rate, num(job.rate, 0)));
  const grossHours = Math.max(0, num(entry.grossHours,
    num(entry.hours, grossHoursFromRange(entry.start, entry.startPeriod, entry.end, entry.endPeriod))));
  const breakMinutes = Math.max(0, num(entry.breakMinutes, 0));
  const isAbsence = ["rest", "vacation", "sick", "absence", "holiday"].includes(type);
  const paidAbsence = entry.paidAbsence === true || (isAbsence && type !== "rest" && entry.paidAbsence !== false && entry.absencePaid === true);
  const baseHours = isAbsence
    ? (paidAbsence ? Math.max(0, num(entry.hours, grossHours)) : 0)
    : Math.max(0, grossHours - breakMinutes / 60);
  const threshold = Math.max(0, num(entry.overtimeThreshold, num(job.overtimeThreshold, num(options.overtimeThreshold, 8))));
  const explicitOvertime = entry.overtimeHours === "" || entry.overtimeHours == null
    ? null
    : Math.max(0, num(entry.overtimeHours, 0));
  const overtimeHours = isAbsence ? 0 : Math.min(baseHours,
    explicitOvertime == null ? Math.max(0, baseHours - threshold) : explicitOvertime);
  const regularHours = Math.max(0, baseHours - overtimeHours);
  const autoNight = nightHoursFromRange(
    entry.start, entry.startPeriod, entry.end, entry.endPeriod,
    num(job.nightStart, 22), num(job.nightEnd, 6)
  );
  const nightHours = isAbsence ? 0 : Math.min(baseHours,
    entry.nightHours === "" || entry.nightHours == null
      ? Math.max(0, autoNight - breakMinutes / 60)
      : Math.max(0, num(entry.nightHours, 0)));
  const weekend = entry.isWeekend ?? (entry.date ? isWeekendDate(entry.date) : false);
  const holiday = entry.isHoliday ?? (entry.date
    ? holidayForDate(entry.date, entry.country || job.country || options.country || "PL", options.customHolidays || job.customHolidays || [])
    : false);
  const overtimeMultiplier = Math.max(0, num(entry.overtimeMultiplier, num(job.overtimeMultiplier, 1)));
  const nightMultiplier = Math.max(0, num(entry.nightMultiplier, num(job.nightMultiplier, 1)));
  const weekendMultiplier = Math.max(0, num(entry.weekendMultiplier, num(job.weekendMultiplier, 1)));
  const holidayMultiplier = Math.max(0, num(entry.holidayMultiplier, num(job.holidayMultiplier, 1)));

  const regularPay = regularHours * rate;
  const overtimePay = overtimeHours * rate * overtimeMultiplier;
  // Recargos incrementales para no pagar dos veces la misma hora.
  const nightPremium = nightHours * rate * Math.max(0, nightMultiplier - 1);
  const weekendPremium = !isAbsence && weekend
    ? baseHours * rate * Math.max(0, weekendMultiplier - 1) : 0;
  const holidayPremium = !isAbsence && holiday
    ? baseHours * rate * Math.max(0, holidayMultiplier - 1) : 0;
  const total = entry.isPayday ? 0 : regularPay + overtimePay + nightPremium + weekendPremium + holidayPremium;

  return {
    type,
    grossHours,
    breakMinutes,
    baseHours,
    hours: baseHours,
    regularHours,
    overtimeHours,
    nightHours,
    rate,
    isWeekend: Boolean(weekend),
    isHoliday: Boolean(holiday),
    paidAbsence: Boolean(paidAbsence),
    multipliers: { overtimeMultiplier, nightMultiplier, weekendMultiplier, holidayMultiplier },
    regularPay,
    overtimePay,
    nightPremium,
    weekendPremium,
    holidayPremium,
    total
  };
}
