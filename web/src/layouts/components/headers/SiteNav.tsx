import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu as MenuIcon, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { HEADER_ITEMS } from "@/components/navigation/menu-items";
import { cn } from "@/lib/cn";

const LINK =
    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[0.8125rem] font-medium text-ink-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-ink";

function isCurrent(to: string, pathname: string) {
    return !to.includes("#") && to === pathname;
}

/** Inline public navigation for wider screens. */
export function SiteNav() {
    const { pathname } = useLocation();

    return (
        <nav aria-label="Main" className="hidden lg:flex items-center gap-1">
            {HEADER_ITEMS.map((item) => (
                <Link
                    key={item.to}
                    to={item.to}
                    aria-current={isCurrent(item.to, pathname) ? "page" : undefined}
                    className={cn(LINK, isCurrent(item.to, pathname) && "text-ink")}
                >
                    <item.icon className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                    {item.label}
                </Link>
            ))}
        </nav>
    );
}

export type MobileNavProps = {
    /** Show the "Log in" entry for signed-out visitors. */
    showLogin?: boolean;
};

/** Toggle and drop-down panel holding the public navigation on small screens. */
export function MobileNav({ showLogin = false }: MobileNavProps) {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!open) {
            return;
        }

        function handleKey(event: KeyboardEvent) {
            if (event.key === "Escape") {
                setOpen(false);
            }
        }

        document.addEventListener("keydown", handleKey);
        return () => document.removeEventListener("keydown", handleKey);
    }, [open]);

    return (
        <div className="lg:hidden">
            <button
                type="button"
                className="inline-flex items-center justify-center size-8 rounded-md text-ink-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-ink cursor-pointer"
                aria-label={open ? "Close menu" : "Open menu"}
                aria-expanded={open}
                aria-controls="mobile-site-nav"
                onClick={() => setOpen((value) => !value)}
            >
                {open ? <X size={18} aria-hidden="true" /> : <MenuIcon size={18} aria-hidden="true" />}
            </button>

            {open ? (
                <nav
                    id="mobile-site-nav"
                    aria-label="Main"
                    className="absolute inset-x-0 top-full border-b border-border bg-surface shadow-lg"
                >
                    <div className="flex flex-col gap-1 px-3 py-3">
                        {HEADER_ITEMS.map((item) => (
                            <Link
                                key={item.to}
                                to={item.to}
                                onClick={() => setOpen(false)}
                                className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium text-ink-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-ink"
                            >
                                <item.icon className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
                                {item.label}
                            </Link>
                        ))}
                        {showLogin ? (
                            <Link
                                to="/login"
                                onClick={() => setOpen(false)}
                                className={cn(buttonVariants({ variant: "outline" }), "mt-2 w-full")}
                            >
                                Log in
                            </Link>
                        ) : null}
                    </div>
                </nav>
            ) : null}
        </div>
    );
}
