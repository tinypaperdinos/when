import { useId, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChevronDownIcon } from "./chevron-down-icon";
import { headingClasses, type HeadingLevel } from "./heading-classes";

export interface DisclosureProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  defaultOpen?: boolean;
  headingLevel?: HeadingLevel;
}

// A hand-rolled button rather than native <details>, so the expanded state is explicit
// ARIA that tests can assert. Children are only rendered while open.
export function Disclosure({
  title,
  defaultOpen = false,
  headingLevel = 2,
  className,
  children,
  ...props
}: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  const Heading = `h${headingLevel}` as const;

  return (
    <section className={cn("space-y-3", className)} {...props}>
      <Heading className={headingClasses[headingLevel]}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
          className={cn(
            "flex w-full items-center justify-between gap-2 text-left",
            "focus-visible:outline-none focus-visible:outline-dashed focus-visible:outline-2",
            "focus-visible:outline-offset-2 focus-visible:outline-accent",
          )}
        >
          <span>{title}</span>
          <ChevronDownIcon
            className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
          />
        </button>
      </Heading>
      <div id={contentId} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}
