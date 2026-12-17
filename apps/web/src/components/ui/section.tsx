import { useId, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { headingClasses, type HeadingLevel } from "./heading-classes";

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title?: ReactNode;
  actions?: ReactNode;
  headingLevel?: HeadingLevel;
}

const baseClasses = "space-y-3";

export function Section({
  title,
  actions,
  headingLevel = 2,
  className,
  children,
  ...props
}: SectionProps) {
  const Heading = `h${headingLevel}` as const;
  const headingId = useId();
  const hasHeader = Boolean(title || actions);
  const classes = cn(baseClasses, className);

  return (
    <section
      className={classes}
      aria-labelledby={title ? headingId : undefined}
      {...props}
    >
      {hasHeader && (
        <div className="flex items-center justify-between">
          {title && (
            <Heading id={headingId} className={headingClasses[headingLevel]}>
              {title}
            </Heading>
          )}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
