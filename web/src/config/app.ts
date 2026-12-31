/// <reference types="vite/client" />

function getEnv(key: string, fallback: string): string {
    try {
        return import.meta.env[key] ?? fallback;
    } catch {
        return fallback;
    }
}

export const app = {
    url: getEnv("VITE_APP_URL", "http://localhost:3000"),
    env: getEnv("MODE", "development"),
    name: getEnv("VITE_APP_NAME", "Sendocs"),
    title: getEnv("VITE_APP_TITLE", "Sendocs"),
    slug: getEnv("VITE_APP_SLUG", "sendocs"),
    version: getEnv("VITE_APP_VERSION", "0.0.0"),
    /** Where AI apps connect; the public address of the API, never the web origin. */
    mcpUrl: "https://api.sendocs.app/mcp",
    description: getEnv("VITE_APP_DESCRIPTION", "Document request platform"),
    emails: {
        contact: getEnv("VITE_EMAIL_CONTACT", "saeedhosansh@gmail.com"),
        privacy: getEnv("VITE_EMAIL_PRIVACY", "saeedhosansh@gmail.com"),
    },
    address: getEnv("VITE_CONTACT_ADDRESS", "Uttara, Dhaka, Bangladesh"),
    social: {
        linkedin: getEnv("VITE_CONTACT_LINKEDIN", "https://www.linkedin.com/in/saeedhosan"),
        /** WhatsApp number in international format, digits only (e.g. 8801XXXXXXXXX). Empty hides it. */
        whatsapp: getEnv("VITE_CONTACT_WHATSAPP", ""),
        /** Scheduling link for the "Book a call" card. Empty hides it. */
        booking: getEnv("VITE_CONTACT_BOOKING_URL", "https://calendly.com/saeedhosan/sendocs"),
    },
} as const;
