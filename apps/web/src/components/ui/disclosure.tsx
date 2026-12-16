import { useId, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChevronDownIcon } from "./chevron-down-icon";

export interface DisclosureProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  defaultOpen?: boolean;
}

// A hand-rolled button rather than native <details>, so the expanded state is explicit
// ARIA that tests can assert. Children are only rendered while open.
export function Disclosure({
  title,
  defaultOpen = false,
  className,
  children,
  ...props
}: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <section className={cn("space-y-3", className)} {...props}>
      <h2 className="text-lg font-medium">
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
      </h2>
      <div id={contentId} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}
