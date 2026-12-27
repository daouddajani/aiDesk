// "en-GB" reliably formats as dd/MM/yyyy with Latin digits regardless of the
// app's active locale or the server runtime's default locale — deliberately
// not using the app's own locale here since the date format is meant to stay
// fixed in both English and Arabic UI. `timeZone` is the owning company's
// timezone (see `companies.timezone` / `getCompanyTimezone`), not the
// server's or viewer's, so every displayed timestamp reflects the company's
// own local time.
export function formatDate(date: string | Date, timeZone: string): string {
  return new Date(date).toLocaleDateString("en-GB", { timeZone });
}

export function formatDateTime(date: string | Date, timeZone: string): string {
  const d = new Date(date);
  const datePart = d.toLocaleDateString("en-GB", { timeZone });
  const timePart = d.toLocaleTimeString("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

/** Hours and minutes only, for planned times where seconds are noise. */
export function formatTime(date: string | Date, timeZone: string): string {
  return new Date(date).toLocaleTimeString("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** A planned window; the end date is only repeated when it's another day. */
export function formatWindow(start: string, end: string, timeZone: string): string {
  const startDate = formatDate(start, timeZone);
  const endDate = formatDate(end, timeZone);
  const endText = `${endDate === startDate ? "" : `${endDate}, `}${formatTime(end, timeZone)}`;
  return `${startDate}, ${formatTime(start, timeZone)} – ${endText}`;
}

export function formatWeekday(date: string | Date, timeZone: string, locale: string): string {
  return new Date(date).toLocaleDateString(locale, { timeZone, weekday: "long" });
}
