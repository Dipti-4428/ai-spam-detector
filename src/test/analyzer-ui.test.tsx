import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "@/routeTree.gen";

vi.mock("@/lib/phone-server", () => ({
  getPhoneBackendStatusFn: vi.fn(
    () =>
      new Promise(() => {
        // Keep pending to verify loading state never falls back to Demo Only
      }),
  ),
  lookupPhoneReputationFn: vi.fn(),
  submitPhoneReportFn: vi.fn(),
}));

function renderHome() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Analyzer UI integration", () => {
  it("preserves Message Analyzer functionality, shows Checking connection while loading, and keeps tab state", async () => {
    renderHome();

    const textarea = (await screen.findByPlaceholderText(
      "Paste a SMS message here...",
    )) as HTMLTextAreaElement;

    // Verify channel tabs & samples
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp/i }));
    expect(screen.getByPlaceholderText("Paste a WhatsApp message here...")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Email/i }));
    expect(screen.getByPlaceholderText("Paste a Email message here...")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Prize Scam/i }));
    expect(textarea.value).toContain("Congratulations! You have won ₹50,000.");

    fireEvent.click(screen.getByRole("button", { name: /Analyze Message/i }));
    await waitFor(() => {
      expect(screen.getByText(/🚨 SPAM/i)).toBeInTheDocument();
    });

    // Switch to Phone Number Checker tab
    fireEvent.click(screen.getByRole("tab", { name: /Phone Number Checker/i }));
    expect(screen.getByText("Checking connection...")).toBeInTheDocument();
    expect(screen.queryByText("DEMO ONLY")).not.toBeInTheDocument();

    // Switch back to Message Analyzer and confirm typed text & result are preserved
    fireEvent.click(screen.getByRole("tab", { name: /Message Analyzer/i }));
    expect(textarea.value).toContain("Congratulations! You have won ₹50,000.");
    expect(screen.getByText(/🚨 SPAM/i)).toBeInTheDocument();
  });
});
