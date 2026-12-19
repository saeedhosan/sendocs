import { CheckIcon } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { Link } from "react-router-dom";
import { ProductPreview } from "./ProductPreview";

export function HeroSection() {
    return (
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex flex-col gap-6 lg:col-span-6">
                <span className="inline-flex items-center self-start gap-2 px-2.5 py-1 border border-border-subtle rounded-md bg-surface-subtle text-[12px] leading-[1.5] font-medium text-marketing-text-secondary">
                    <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
                    Document collection, made simple
                </span>

                <div className="flex flex-col gap-3.5">
                    <h1 className="text-[2rem] leading-[1.18] font-semibold tracking-[-0.025em] text-ink sm:text-[2.375rem]">
                        Collect client documents without the back-and-forth.
                    </h1>
                    <p className="text-[0.9375rem] leading-[1.625] text-marketing-text-secondary">
                        Create a document request, share one secure link, and track what your
                        clients upload. Clients can submit documents without creating an account.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Link to="/register" className={buttonVariants({ size: "lg" })}>
                        Get started
                    </Link>
                    <Link
                        to="/#how-it-works"
                        className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
                    >
                        See how it works
                    </Link>
                </div>

                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] leading-[1.5] text-marketing-text-secondary">
                    <span className="inline-flex items-center gap-1.5">
                        <CheckIcon size={14} aria-hidden="true" className="text-marketing-success" />
                        No credit card required
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <CheckIcon size={14} aria-hidden="true" className="text-marketing-success" />
                        Clients need no account
                    </span>
                </p>
            </div>

            <div className="lg:col-span-6">
                <ProductPreview />
            </div>
        </section>
    );
}
