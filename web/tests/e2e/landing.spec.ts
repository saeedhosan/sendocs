import { expect, test } from "@playwright/test";
import { app } from "../../src/config/app.ts";
import { expectAccessible } from "../helpers/accessibility.ts";

/*
 * End-to-end coverage for the Phase 4 public pages.
 *
 * These are browser smoke tests for the client-side journeys, so the API is
 * faked at the network boundary so the public surface renders without compose.
 */

const sessionPayload = {
    user: {
        id: "1",
        name: "Alex Morgan",
        email: "alex@example.com",
        emailVerifiedAt: null,
        hasPassword: true,
        googleConnected: false,
    },
    csrfToken: "csrf-123",
    expiresAt: "2099-01-01T00:00:00Z",
};

function json(
    status: number,
    body: unknown,
): {
    status: number;
    contentType: string;
    body: string;
} {
    return { status, contentType: "application/json", body: JSON.stringify(body) };
}

test.describe("public landing", () => {
    test("a guest sees the landing page and can start sign up", async ({ page }) => {
        await page.goto("/");

        await expect(
            page.getByRole("heading", {
                name: "Collect client documents without the back-and-forth.",
            }),
        ).toBeVisible();
        await expectAccessible(page);

        await page.getByRole("link", { name: "Get started" }).first().click();

        await expect(page).toHaveURL(/\/register$/);
        await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
        await expectAccessible(page);
    });

    test("the header menu jumps to landing sections and the contact page", async ({ page }) => {
        await page.goto("/contact");

        const nav = page.getByRole("navigation", { name: "Main" });
        await nav.getByRole("link", { name: "Pricing" }).click();

        await expect(page).toHaveURL(/\/#pricing$/);
        await expect(page.getByRole("heading", { name: "Pricing" })).toBeInViewport();

        await nav.getByRole("link", { name: "Contact" }).click();
        await expect(page).toHaveURL(/\/contact$/);
        await expect(page.getByRole("heading", { level: 1, name: "Contact us" })).toBeVisible();
    });

    test("a guest can read the legal pages from the footer", async ({ page }) => {
        await page.goto("/");

        await page.getByRole("link", { name: "Terms" }).click();
        await expect(page).toHaveURL(/\/terms$/);
        await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();

        await page.goto("/");

        await page.getByRole("link", { name: "Privacy" }).click();
        await expect(page).toHaveURL(/\/privacy$/);
        await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    });

    test("a guest can reach the contact page from the legal header", async ({ page }) => {
        await page.goto("/terms");

        await page.getByRole("link", { name: "Contact" }).first().click();

        await expect(page).toHaveURL(/contact$/);
        await expect(page.getByRole("heading", { level: 1, name: "Contact us" })).toBeVisible();
        await expect(page.getByRole("link", { name: app.emails.contact }).first()).toHaveAttribute(
            "href",
            "mailto:" + app.emails.contact,
        );
    });
    test("a guest can send a message from the contact page", async ({ page }) => {
        let sent: unknown = null;
        await page.route("**/api/v1/contact", async (route) => {
            sent = route.request().postDataJSON();
            await route.fulfill({ status: 202, contentType: "application/json", body: "{}" });
        });

        await page.goto("/contact");
        await page.getByLabel("Name").fill("Ada Lovelace");
        await expectAccessible(page);
        await page.getByLabel("Email address").fill("ada@example.com");
        await page.getByLabel("Topic").selectOption("sales");
        await page.getByLabel("Message", { exact: true }).fill("Do you offer team accounts?");
        await page.getByRole("button", { name: "Send message" }).click();

        await expect(page.getByRole("heading", { name: "Message sent" })).toBeVisible();
        expect(sent).toMatchObject({ topic: "sales", email: "ada@example.com", website: "" });
    });

    test("a signed-in owner can still reach the landing page", async ({ page }) => {
        let signedIn = false
        await page.route("**/api/v1/auth/login", (route) => {
            signedIn = true
            return route.fulfill(json(200, sessionPayload))
        });
        await page.route("**/api/v1/auth/session", (route) =>
            route.fulfill(
                signedIn
                    ? json(200, sessionPayload)
                    : json(401, { error: { code: "unauthenticated", message: "Not signed in." } }),
            ),
        );

        await page.goto("/login");
        await page.getByLabel("Email address").fill("alex@example.com");
        await page.getByLabel("Password", { exact: true }).fill("correcthorsebattery");
        await page.getByRole("button", { name: /^sign in$/i }).click();
        await page.goto("/");

        await expect(
            page.getByRole("heading", {
                name: "Collect client documents without the back-and-forth.",
            }),
        ).toBeVisible();

        // Open the profile menu to access Dashboard link
        await page.getByRole("button", { name: "Alex Morgan's account menu" }).click({ force: true });
        await page.waitForTimeout(500); // wait for dropdown animation
        await expect(page.getByRole("menuitem", { name: "Dashboard" })).toBeVisible({ timeout: 10000 });
    });
});
