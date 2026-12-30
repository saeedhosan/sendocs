import { NavLink } from 'react-router-dom'
import { CreditCard, LayoutDashboard, Plug, Shield, Trash2, UserRound } from 'lucide-react'

const navigationItem =
  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors'
const activeNavigationItem = 'bg-muted text-foreground font-medium'
const inactiveNavigationItem =
  'text-muted-foreground hover:bg-muted/70 hover:text-foreground'

function itemClass({ isActive }: { isActive: boolean }): string {
  return `${navigationItem} ${isActive ? activeNavigationItem : inactiveNavigationItem}`
}

export function AccountNavigation() {
  return (
    <aside aria-label="Account settings navigation">
      <div className="space-y-5 rounded-xl border border-border bg-card p-3">
        <div>
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Account settings
          </p>
          <nav className="space-y-1">
            <NavLink to="/account" end className={itemClass}>
              <UserRound className="size-4" aria-hidden="true" />
              Account
            </NavLink>
            <NavLink to="/account/billing" className={itemClass}>
              <CreditCard className="size-4" aria-hidden="true" />
              Billing &amp; usage
            </NavLink>
            <NavLink to="/dashboard" className={itemClass}>
              <LayoutDashboard className="size-4" aria-hidden="true" />
              Dashboard
            </NavLink>
          </nav>
        </div>

        <div className="border-t border-border pt-4">
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Security
          </p>
          <nav className="space-y-1">
            <NavLink to="/settings/password" className={itemClass}>
              <Shield className="size-4" aria-hidden="true" />
              Change password
            </NavLink>
            <NavLink to="/account/connected-apps" className={itemClass}>
              <Plug className="size-4" aria-hidden="true" />
              Connected apps
            </NavLink>
          </nav>
        </div>

        <div className="border-t border-border pt-4">
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Danger zone
          </p>
          <nav>
            <NavLink
              to="/settings/delete"
              className={({ isActive }) =>
                `${navigationItem} ${isActive ? 'bg-destructive/10 text-destructive font-medium' : 'text-destructive hover:bg-destructive/10'}`
              }
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Delete account
            </NavLink>
          </nav>
        </div>
      </div>
    </aside>
  )
}
