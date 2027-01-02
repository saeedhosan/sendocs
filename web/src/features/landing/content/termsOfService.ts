import { app } from "../../../config/app";
import type { LegalDocumentContent } from "./legal";

export const termsOfService: LegalDocumentContent = {
    title: "Terms of Service",
    updated: "January 2, 2027",
    intro: `These Terms of Service govern your use of ${app.name}, a document-request service operated from ${app.address}. By creating an owner account or using a client upload link, you agree to these terms.`,
    sections: [
        {
            heading: "1. The Service",
            blocks: [
                {
                    type: "paragraph",
                    text: `${app.name} lets an account owner create a document request, share a private link with a client, receive one file per requested item, and track progress. Clients can upload files without creating an account.`,
                },
                {
                    type: "paragraph",
                    text: "We may improve, change, suspend, or discontinue features when reasonably necessary to operate or protect the service. We do not guarantee that the service will always be available or error-free.",
                },
            ],
        },
        {
            heading: "2. Accounts and Access",
            blocks: [
                {
                    type: "paragraph",
                    text: "Owners must provide accurate account information, keep their password and session private, and notify us if they believe their account has been accessed without permission. Owners are responsible for activity performed through their account.",
                },
                {
                    type: "paragraph",
                    text: "A client link is a bearer credential. Anyone who has the link may be able to view the request and upload files until the link expires or is revoked. Share links only with the intended recipient.",
                },
            ],
        },
        {
            heading: "3. Files and Acceptable Use",
            blocks: [
                {
                    type: "paragraph",
                    text: "You must have the right to upload and share every file submitted through the service. Do not upload unlawful, harmful, infringing, or malicious content, or use the service to harass, impersonate, defraud, or access another person's data without permission.",
                },
                {
                    type: "paragraph",
                    text: "Uploads are limited by the active plan. Free, Pro, and Max plans allow different request, item, file-size, and storage limits. The current limits are shown on the pricing and account pages and may be enforced automatically.",
                },
            ],
        },
        {
            heading: "4. Plans, Payments, and Cancellation",
            blocks: [
                {
                    type: "paragraph",
                    text: "The Free plan is available at no charge and includes a one-time number of document requests. Deleting your account and signing up again with the same email does not restart that number while we keep the deletion record described in our Privacy Policy. Paid plans are billed monthly through Stripe Checkout. We do not collect or store your full payment-card number. Paid plan access and changes are confirmed through the payment provider and our billing system.",
                },
                {
                    type: "paragraph",
                    text: "You can manage paid-plan changes and cancellation through the available billing portal. Cancellation normally takes effect at the end of the current billing period. We do not promise refunds unless required by applicable law or expressly agreed with you.",
                },
            ],
        },
        {
            heading: "5. Ownership and Confidentiality",
            blocks: [
                {
                    type: "paragraph",
                    text: "You retain your rights in the files and information you submit. You give us permission to store, process, and transmit that content only as needed to provide, secure, maintain, and improve the service.",
                },
                {
                    type: "paragraph",
                    text: `You must keep copies of important files. ${app.name} is not a records custodian and does not guarantee permanent storage or recovery of uploaded content after deletion, expiry, account closure, or a service failure.`,
                },
            ],
        },
        {
            heading: "6. Suspension and Termination",
            blocks: [
                {
                    type: "paragraph",
                    text: "We may suspend or terminate access if you materially breach these terms, create a security or legal risk, fail to pay for a paid plan, or misuse the service. You may stop using the service at any time. After termination, access to account data and links may no longer be available.",
                },
            ],
        },
        {
            heading: "7. Disclaimers and Liability",
            blocks: [
                {
                    type: "paragraph",
                    text: "The service is provided on an as-available basis. To the extent permitted by applicable law, we disclaim warranties that the service will be uninterrupted, secure, or suitable for a particular purpose.",
                },
                {
                    type: "paragraph",
                    text: `To the extent permitted by applicable law, ${app.name} will not be liable for indirect, incidental, special, or consequential loss, or for loss caused by content you submit, your misuse of the service, or your failure to keep copies of important files. Nothing in these terms limits liability that cannot legally be limited.`,
                },
            ],
        },
        {
            heading: "8. Contact",
            blocks: [
                {
                    type: "paragraph",
                    text: `Questions about these terms can be sent to ${app.emails.contact}. Our contact address is ${app.address}.`,
                },
            ],
        },
    ],
};
