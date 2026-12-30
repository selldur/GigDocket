import type {
  CurrentOdometersSummary,
  MaintenanceEvent,
  MaintenanceStatus,
  MaintenanceUrgency,
} from './maintenanceTypes.js';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
const DUE_SOON_DAYS = 30;
const MIN_DUE_SOON_MILES = 500;

function parseUtcIsoDate(
  isoDate: string,
): { year: number; month: number; day: number; ms: number } | null {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, ms: d.getTime() };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatMilesPlain(miles: number): string {
  const abs = Math.abs(round1(miles));
  return abs.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function formatDaysPlain(days: number): string {
  const abs = Math.abs(Math.round(days));
  return `${abs.toLocaleString('en-US')} ${abs === 1 ? 'day' : 'days'}`;
}

/** Adds whole calendar months to a `YYYY-MM-DD` date in UTC, clamping day-of-month to month end. */
export function addMonthsIsoDate(isoDate: string, months: number): string | null {
  const parsed = parseUtcIsoDate(isoDate);
  if (!parsed || !Number.isInteger(months)) return null;

  const totalMonths = parsed.year * 12 + (parsed.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0),
  ).getUTCDate();
  const targetDay = Math.min(parsed.day, daysInTargetMonth);

  const yy = String(targetYear).padStart(4, '0');
  const mm = String(targetMonthIndex + 1).padStart(2, '0');
  const dd = String(targetDay).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Returns whole UTC day difference (`toIsoDate - fromIsoDate`), or null if either date is invalid. */
export function diffIsoDays(fromIsoDate: string, toIsoDate: string): number | null {
  const from = parseUtcIsoDate(fromIsoDate);
  const to = parseUtcIsoDate(toIsoDate);
  if (!from || !to) return null;
  return Math.round((to.ms - from.ms) / MS_PER_DAY);
}

/** Resolves the current odometer for an event based on its optional `vehicleId`. */
export function resolveEventOdometer(
  vehicleId: string | null,
  odometers: CurrentOdometersSummary,
): number | null {
  if (vehicleId) {
    return odometers.byVehicleId[vehicleId] ?? null;
  }
  return odometers.globalMax;
}

/** Computes urgency and human-readable remaining/overdue summary for a maintenance event. */
export function computeMaintenanceStatus(
  event: MaintenanceEvent,
  currentOdometer: number | null,
  todayIsoDate: string,
): MaintenanceStatus {
  const nextDueOdometer =
    event.odometerInterval !== null && event.lastServiceOdometer !== null
      ? round1(event.lastServiceOdometer + event.odometerInterval)
      : null;

  const milesRemaining =
    nextDueOdometer !== null && currentOdometer !== null
      ? round1(nextDueOdometer - currentOdometer)
      : null;

  const nextDueDate =
    event.monthInterval !== null && event.lastServiceDate !== null
      ? addMonthsIsoDate(event.lastServiceDate, event.monthInterval)
      : null;

  const daysRemaining =
    nextDueDate !== null ? diffIsoDays(todayIsoDate, nextDueDate) : null;

  const dueSoonMiles =
    event.odometerInterval !== null
      ? Math.max(MIN_DUE_SOON_MILES, Math.round(event.odometerInterval * 0.1))
      : MIN_DUE_SOON_MILES;

  let urgency: MaintenanceUrgency;
  if (milesRemaining === null && daysRemaining === null) {
    urgency = 'unconfigured';
  } else if (
    (milesRemaining !== null && milesRemaining <= 0) ||
    (daysRemaining !== null && daysRemaining <= 0)
  ) {
    urgency = 'overdue';
  } else if (
    (milesRemaining !== null && milesRemaining <= dueSoonMiles) ||
    (daysRemaining !== null && daysRemaining <= DUE_SOON_DAYS)
  ) {
    urgency = 'due_soon';
  } else {
    urgency = 'ok';
  }

  const summaryText = buildSummaryText(
    urgency,
    milesRemaining,
    daysRemaining,
    dueSoonMiles,
  );

  return {
    eventId: event.id,
    urgency,
    currentOdometer,
    nextDueOdometer,
    milesRemaining,
    nextDueDate,
    daysRemaining,
    summaryText,
  };
}

function buildSummaryText(
  urgency: MaintenanceUrgency,
  milesRemaining: number | null,
  daysRemaining: number | null,
  dueSoonMiles: number,
): string {
  if (urgency === 'unconfigured') {
    return 'Set interval and last service to track';
  }

  if (urgency === 'overdue') {
    if (milesRemaining !== null && milesRemaining <= 0) {
      return milesRemaining === 0
        ? 'Due now'
        : `Overdue by ${formatMilesPlain(milesRemaining)} mi`;
    }
    if (daysRemaining !== null && daysRemaining <= 0) {
      return daysRemaining === 0
        ? 'Due today'
        : `Overdue by ${formatDaysPlain(daysRemaining)}`;
    }
  }

  if (urgency === 'due_soon') {
    const milesSoon = milesRemaining !== null && milesRemaining <= dueSoonMiles;
    const daysSoon = daysRemaining !== null && daysRemaining <= DUE_SOON_DAYS;
    if (milesSoon && milesRemaining !== null) {
      return `Due in ${formatMilesPlain(milesRemaining)} mi`;
    }
    if (daysSoon && daysRemaining !== null) {
      return `Due in ${formatDaysPlain(daysRemaining)}`;
    }
  }

  if (milesRemaining !== null && daysRemaining !== null) {
    return `${formatMilesPlain(milesRemaining)} mi · ${formatDaysPlain(daysRemaining)} left`;
  }
  if (milesRemaining !== null) {
    return `${formatMilesPlain(milesRemaining)} mi remaining`;
  }
  if (daysRemaining !== null) {
    return `${formatDaysPlain(daysRemaining)} remaining`;
  }
  return 'On schedule';
}

/** Tallies overdue and due-soon statuses for navigation badges and card headers. */
export function countDueMaintenance(
  statuses: readonly MaintenanceStatus[],
): { overdue: number; dueSoon: number; attentionCount: number } {
  let overdue = 0;
  let dueSoon = 0;
  for (const status of statuses) {
    if (status.urgency === 'overdue') overdue += 1;
    else if (status.urgency === 'due_soon') dueSoon += 1;
  }
  return { overdue, dueSoon, attentionCount: overdue + dueSoon };
}
