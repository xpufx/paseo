import { describe, it, expect, afterEach, vi } from "vitest";
import {
  ForgeClient,
  createTicketHandlers,
  type ForgejoLabel,
  type TicketHandlerOptions,
} from "../server/tickets.js";

describe("Server: ForgeClient & Ticket Handlers (Forgejo Label Mutations)", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function stubFetch(
    response: (url: string, init?: RequestInit) => Response | Promise<Response>,
  ) {
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return Promise.resolve(response(url, init));
    }) as typeof fetch;
  }

  const mockRepoLabels: ForgejoLabel[] = [
    { id: 101, name: "Tier/Clean", color: "112233" },
    { id: 102, name: "kind/feature", color: "445566" },
    { id: 103, name: "state/wip", color: "778899" },
    { id: 104, name: "state/triage", color: "aabbcc" },
    { id: 105, name: "target/helper", color: "ddeeff" },
  ];

  describe("ForgeClient.resolveLabelIds", () => {
    it("resolves label names to integer IDs matching case-insensitively and exact name", async () => {
      stubFetch((url) => {
        expect(url).toContain("/api/v1/repos/org/repo/labels");
        return new Response(JSON.stringify(mockRepoLabels), { status: 200 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      const ids = await client.resolveLabelIds("org/repo", ["tier/clean", "KIND/FEATURE"]);
      expect(ids).toEqual([101, 102]);
    });

    it("throws a clear error when a requested label does not exist on the repo", async () => {
      stubFetch((url) => {
        expect(url).toContain("/api/v1/repos/org/repo/labels");
        return new Response(JSON.stringify(mockRepoLabels), { status: 200 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      await expect(
        client.resolveLabelIds("org/repo", ["nonexistent/label"]),
      ).rejects.toThrow("Label not found on repository org/repo: nonexistent/label");
    });
  });

  describe("ForgeClient.createIssue", () => {
    it("resolves label names to integer IDs and sends number[] in POST request payload", async () => {
      let postBody: Record<string, unknown> | null = null;
      stubFetch((url, init) => {
        if (url.includes("/api/v1/repos/org/repo/labels")) {
          return new Response(JSON.stringify(mockRepoLabels), { status: 200 });
        }
        if (url.includes("/api/v1/repos/org/repo/issues") && init?.method === "POST") {
          postBody = JSON.parse(init.body as string);
          return new Response(JSON.stringify({ number: 42, title: "Test issue" }), {
            status: 201,
          });
        }
        return new Response(null, { status: 404 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      const issueNumber = await client.createIssue("org/repo", {
        title: "Test issue",
        body: "Issue description",
        labels: ["Tier/Clean", "kind/feature"],
      });

      expect(issueNumber).toBe(42);
      expect(postBody).toEqual({
        title: "Test issue",
        body: "Issue description",
        labels: [101, 102],
      });
    });

    it("omits labels when labels array is empty or undefined", async () => {
      let postBody: Record<string, unknown> | null = null;
      stubFetch((url, init) => {
        if (url.includes("/api/v1/repos/org/repo/issues") && init?.method === "POST") {
          postBody = JSON.parse(init.body as string);
          return new Response(JSON.stringify({ number: 43 }), { status: 201 });
        }
        return new Response(null, { status: 404 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      const issueNumber = await client.createIssue("org/repo", {
        title: "No labels issue",
      });

      expect(issueNumber).toBe(43);
      expect(postBody).toEqual({
        title: "No labels issue",
      });
      expect(postBody).not.toHaveProperty("labels");
    });
  });

  describe("ForgeClient.setLabels", () => {
    it("resolves next labels to integer IDs and calls PUT /repos/{repo}/issues/{id}/labels", async () => {
      let putBody: Record<string, unknown> | null = null;
      let putUrl = "";
      stubFetch((url, init) => {
        // Fetch current issue
        if (url.endsWith("/api/v1/repos/org/repo/issues/42") && (!init?.method || init.method === "GET")) {
          return new Response(
            JSON.stringify({
              number: 42,
              labels: [
                { id: 104, name: "state/triage" },
                { id: 101, name: "Tier/Clean" },
              ],
            }),
            { status: 200 },
          );
        }
        // Fetch repo labels
        if (url.includes("/api/v1/repos/org/repo/labels")) {
          return new Response(JSON.stringify(mockRepoLabels), { status: 200 });
        }
        // PUT labels
        if (url.includes("/api/v1/repos/org/repo/issues/42/labels") && init?.method === "PUT") {
          putUrl = url;
          putBody = JSON.parse(init.body as string);
          return new Response(
            JSON.stringify([
              { id: 101, name: "Tier/Clean" },
              { id: 103, name: "state/wip" },
            ]),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      const updated = await client.setLabels("org/repo", 42, ["state/wip"], ["state/triage"]);

      expect(putUrl).toContain("/api/v1/repos/org/repo/issues/42/labels");
      expect(putBody).toEqual({
        labels: [101, 103],
      });
      expect(updated).toEqual(["Tier/Clean", "state/wip"]);
    });
  });

  describe("handleSetLabel with custom repository scopes", () => {
    it("accepts a custom repository label scope on an issue whose current detail.labels is empty", async () => {
      stubFetch((url, init) => {
        // Probe version
        if (url.endsWith("/api/v1/version")) {
          return new Response(JSON.stringify({ version: "1.21.0+forgejo" }), { status: 200 });
        }
        // getIssue
        if (url.endsWith("/api/v1/repos/org/repo/issues/50") && (!init?.method || init.method === "GET")) {
          return new Response(
            JSON.stringify({
              number: 50,
              title: "New issue without labels",
              state: "open",
              labels: [],
              comments: 0,
            }),
            { status: 200 },
          );
        }
        // listComments
        if (url.endsWith("/api/v1/repos/org/repo/issues/50/comments")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        // listLabels
        if (url.includes("/api/v1/repos/org/repo/labels")) {
          return new Response(JSON.stringify(mockRepoLabels), { status: 200 });
        }
        // PUT labels
        if (url.includes("/api/v1/repos/org/repo/issues/50/labels") && init?.method === "PUT") {
          return new Response(
            JSON.stringify([{ id: 101, name: "Tier/Clean" }]),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      });

      const handlers = createTicketHandlers({
        resolveToken: () => Promise.resolve("test-token"),
      });

      const result = await handlers.handleSetLabel({
        issueNumber: 50,
        remoteUrl: "https://forge.example.com/org/repo.git",
        label: "Tier/Clean",
      });

      expect(result.error).toBeUndefined();
      expect(result.number).toBe(50);
      expect(result.labels).toEqual(["Tier/Clean"]);
    });

    it("rejects unknown scopes not present on repo labels or PASEO_LABEL_SCOPES", async () => {
      stubFetch((url, init) => {
        if (url.endsWith("/api/v1/version")) {
          return new Response(JSON.stringify({ version: "1.21.0+forgejo" }), { status: 200 });
        }
        if (url.endsWith("/api/v1/repos/org/repo/issues/50") && (!init?.method || init.method === "GET")) {
          return new Response(
            JSON.stringify({
              number: 50,
              title: "Issue",
              state: "open",
              labels: [],
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/v1/repos/org/repo/labels")) {
          return new Response(JSON.stringify(mockRepoLabels), { status: 200 });
        }
        return new Response(null, { status: 404 });
      });

      const handlers = createTicketHandlers({
        resolveToken: () => Promise.resolve("test-token"),
      });

      const result = await handlers.handleSetLabel({
        issueNumber: 50,
        remoteUrl: "https://forge.example.com/org/repo.git",
        label: "unknownscope/foo",
      });

      expect(result.error).toContain("Unknown label scope: unknownscope/foo");
      expect(result.labels).toEqual([]);
    });
  });

  describe("ForgeClient.listLabels pagination", () => {
    it("paginates beyond 50 labels until an empty page is returned", async () => {
      const page1 = Array.from({ length: 50 }, (_, i) => ({
        id: i + 1,
        name: `label-${i + 1}`,
        color: "112233",
      }));
      const page2 = Array.from({ length: 30 }, (_, i) => ({
        id: i + 51,
        name: `label-${i + 51}`,
        color: "445566",
      }));

      const requestedPages: number[] = [];
      stubFetch((url) => {
        expect(url).toContain("/api/v1/repos/org/repo/labels");
        const parsed = new URL(url);
        const page = parseInt(parsed.searchParams.get("page") ?? "1", 10);
        requestedPages.push(page);
        if (page === 1) return new Response(JSON.stringify(page1), { status: 200 });
        if (page === 2) return new Response(JSON.stringify(page2), { status: 200 });
        return new Response(JSON.stringify([]), { status: 200 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      const labels = await client.listLabels("org/repo");
      expect(labels).toHaveLength(80);
      expect(labels?.[0]?.name).toBe("label-1");
      expect(labels?.[49]?.name).toBe("label-50");
      expect(labels?.[50]?.name).toBe("label-51");
      expect(labels?.[79]?.name).toBe("label-80");
      expect(requestedPages).toEqual([1, 2, 3]);
    });

    it("stops immediately on page 1 when repository has 0 labels", async () => {
      const requestedPages: number[] = [];
      stubFetch((url) => {
        const parsed = new URL(url);
        const page = parseInt(parsed.searchParams.get("page") ?? "1", 10);
        requestedPages.push(page);
        return new Response(JSON.stringify([]), { status: 200 });
      });

      const client = new ForgeClient({ host: "forge.example.com" });
      const labels = await client.listLabels("org/repo");
      expect(labels).toEqual([]);
      expect(requestedPages).toEqual([1]);
    });
  });
});
