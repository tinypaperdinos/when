const dateOnlyOptions: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
};

const timedOptions: Intl.DateTimeFormatOptions = {
  ...dateOnlyOptions,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};

export function formatNoteDueDate(
  dueDate: string | Date,
  hasTime: boolean,
  locale?: string,
): string {
  const options = hasTime ? timedOptions : dateOnlyOptions;
  return new Intl.DateTimeFormat(locale, options).format(new Date(dueDate));
}
