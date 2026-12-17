import { afterEach, describe, expect, it } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Disclosure } from "./disclosure";

afterEach(() => {
  cleanup();
});

describe("Disclosure", () => {
  it("is collapsed by default and does not render its children", () => {
    render(<Disclosure title="Older">hidden content</Disclosure>);

    const toggle = screen.getByRole("button", { name: "Older" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("hidden content")).not.toBeInTheDocument();
  });

  it("expands and collapses when the header button is clicked", () => {
    render(<Disclosure title="Older">content</Disclosure>);
    const toggle = screen.getByRole("button", { name: "Older" });

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("content")).toBeVisible();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("content")).not.toBeInTheDocument();
  });

  it("points aria-controls at the content region", () => {
    render(<Disclosure title="Done" defaultOpen>content</Disclosure>);

    const toggle = screen.getByRole("button", { name: "Done" });
    const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(region).not.toBeNull();
    expect(region).toContainElement(screen.getByText("content"));
  });

  it("starts expanded with defaultOpen", () => {
    render(
      <Disclosure title="Done" defaultOpen>
        content
      </Disclosure>,
    );

    expect(screen.getByRole("button", { name: "Done" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("content")).toBeVisible();
  });

  it("renders the title inside a level-2 heading", () => {
    render(<Disclosure title="Older">content</Disclosure>);

    expect(screen.getByRole("heading", { name: "Older", level: 2 })).toBeInTheDocument();
  });

  it("renders the title inside a level-3 heading when headingLevel is 3", () => {
    render(
      <Disclosure title="Older" headingLevel={3}>
        content
      </Disclosure>,
    );

    expect(screen.getByRole("heading", { name: "Older", level: 3 })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  it("forwards a custom className and native attributes to the section", () => {
    render(
      <Disclosure title="Older" className="mt-4" data-testid="disclosure">
        content
      </Disclosure>,
    );

    const section = screen.getByTestId("disclosure");
    expect(section).toHaveClass("space-y-3");
    expect(section).toHaveClass("mt-4");
  });
});
