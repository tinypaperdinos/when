export const headingClasses = { 2: "text-lg font-medium", 3: "text-base font-medium" } as const;

export type HeadingLevel = keyof typeof headingClasses;
