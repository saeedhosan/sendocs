import { useAuth } from "../../app/providers/useAuth";
import { Logo } from "../../components/navigation/Logo";
import { cn } from "../../lib/cn";
import { AuthMenu } from "./headers/AuthMenu";
import { GuestMenu } from "./headers/GuestMenu";
import { MobileNav, SiteNav } from "./headers/SiteNav";
import { UserMenu } from "./headers/UserMenu";

export type HeaderMode = "auto" | "auth";

export type HeaderProps = {
    mode?: HeaderMode;
    authAction?: { label: string; to: string };
    /** Show the public site navigation (Features, Pricing, Contact...). */
    showNav?: boolean;
};

/**
 * Single header used across the entire app. For auth pages, pass mode="auth" and
 * optionally authAction; for authenticated users show the user menu on all pages.
 */
export function Header({ mode = "auto", authAction, showNav = false }: HeaderProps) {
    const { status } = useAuth();
    const isAuthenticated = status === "authenticated";
    const isAuth = mode === "auth";
    const withNav = showNav && !isAuth;

    return (
        <header
            className={cn(
                "top-0 z-50 w-full border-b border-border fixed backdrop-blur-md bg-surface",
            )}
        >
            <div className="w-full mx-auto px-3 min-[576px]:max-w-135 min-[768px]:max-w-180 min-[992px]:max-w-240 min-[1200px]:max-w-285 min-[1400px]:max-w-330 flex items-center justify-between gap-4 h-14">
                <div className="flex items-center gap-6">
                    <Logo variant="brand" />
                    {withNav ? <SiteNav /> : null}
                </div>

                <div className="flex items-center gap-2">
                    {isAuth ? (
                        <AuthMenu authAction={authAction} />
                    ) : isAuthenticated ? (
                        <UserMenu />
                    ) : (
                        <GuestMenu />
                    )}
                    {withNav ? <MobileNav showLogin={!isAuthenticated} /> : null}
                </div>
            </div>
        </header>
    );
}
