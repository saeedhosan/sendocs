import { app } from "../../../config/app";
import type { LegalDocumentContent } from "./legal";

export const privacyPolicy: LegalDocumentContent = {
    title: "Privacy Policy",
    updated: "December 15, 2026",
    intro: `${app.name} is operated from ${app.address}. This Privacy Policy explains what information we collect, why we use it, and the choices available to you when you use our document-request service.`,
    sections: [
        {
            heading: "1. Information We Collect",
            blocks: [
                {
                    type: "list",
                    items: [
                        {
                            lead: "Account information:",
                            text: "your name, email address, password credentials, email-verification status, and account activity needed to provide owner access.",
                        },
                        {
                            lead: "Request information:",
                            text: "request titles, requested-item labels, request status, expiry and revocation information, and upload progress.",
                        },
                        {
                            lead: "Uploaded files:",
                            text: "files submitted by clients and the related filename, type, size, checksum, and upload time. Files are stored privately and are available to the relevant owner through the service.",
                        },
                        {
                            lead: "Billing information:",
                            text: "subscription and payment-status information provided by Stripe. We do not store full payment-card details.",
                        },
                        {
                            lead: "Technical information:",
                            text: "request metadata, security events, and limited diagnostic information needed to secure and operate the service.",
                        },
                    ],
                },
            ],
        },
        {
            heading: "2. How We Use Information",
            blocks: [
                {
                    type: "paragraph",
                    text: "We use information to create and manage accounts, provide document requests and client uploads, authenticate owners, process billing, protect the service, respond to support requests, prevent abuse, and meet legal obligations.",
                },
                {
                    type: "paragraph",
                    text: "We do not sell your personal information. We do not use document contents for advertising or behavioral profiling.",
                },
            ],
        },
        {
            heading: "3. Client Links and Uploaded Documents",
            blocks: [
                {
                    type: "paragraph",
                    text: "A client portal link is a private URL and acts as the credential for that request. Links are reusable until they expire or the owner revokes them. Anyone who receives a link may be able to access that request, so owners should share links carefully and clients should keep them private.",
                },
                {
                    type: "paragraph",
                    text: "Uploaded documents are kept in private storage. We use the file metadata required to validate uploads, show progress, provide downloads to the owner, and remove files when the owner deletes them or the related request is deleted.",
                },
            ],
        },
        {
            heading: "4. Cookies and Analytics",
            blocks: [
                {
                    type: "paragraph",
                    text: "Owner authentication uses a secure session cookie. The client portal does not require an account or a client cookie. We do not intentionally use third-party advertising trackers or session-recording tools.",
                },
            ],
        },
        {
            heading: "5. Service Providers",
            blocks: [
                {
                    type: "paragraph",
                    text: "We may use service providers for hosting, private object storage, email delivery, payment processing, and application operations. They may process information only as needed to provide those services and under their own applicable terms and privacy notices.",
                },
                {
                    type: "paragraph",
                    text: "We may disclose information when required by law, to protect the service and its users, or in connection with a business transfer. We do not disclose uploaded files publicly.",
                },
            ],
        },
        {
            heading: "6. Retention and Deletion",
            blocks: [
                {
                    type: "paragraph",
                    text: "We retain account information while the account is active and retain request and file information until the owner deletes it, the account is deleted, or it is otherwise no longer needed for the service or legal obligations. Backups and operational logs may take additional time to be removed.",
                },
                {
                    type: "paragraph",
                    text: "Owners can delete requests and uploaded documents through the service where those controls are available. Account deletion requests can be sent to us using the contact details below.",
                },
            ],
        },
        {
            heading: "7. Security",
            blocks: [
                {
                    type: "paragraph",
                    text: "We use access controls, private storage, hashed magic-link tokens, session protection, and other reasonable technical and organizational measures to protect information. No internet service can guarantee absolute security, so do not share credentials or client links publicly.",
                },
            ],
        },
        {
            heading: "8. Your Choices and Contact",
            blocks: [
                {
                    type: "paragraph",
                    text: `You may contact us about access, correction, deletion, or privacy questions at ${app.emails.privacy}. Our contact address is ${app.address}. We may need to verify your identity before completing a request.`,
                },
            ],
        },
        {
            heading: "9. Changes to This Policy",
            blocks: [
                {
                    type: "paragraph",
                    text: "We may update this policy as the service changes. We will publish the updated version on this page and change the date above.",
                },
            ],
        },
    ],
    note: {
        text: `Privacy questions? Contact us at ${app.emails.privacy}.`,
        email: app.emails.privacy,
    },
};
