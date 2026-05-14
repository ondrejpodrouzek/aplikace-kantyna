// Types mirror the API responses. Kept in sync with apps/api by hand — for a
// later iteration this should live in a shared @kantyna/contracts package.

export type Role = 'diner' | 'tenant_admin' | 'operator' | 'superadmin';

export interface UserMe {
  id: string;
  email: string;
  name: string;
  role: Role;
  tenant: { id: string; slug: string; name: string } | null;
}

export interface AuthLoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; role: Role; tenantId: string | null };
}

export interface MenuItemView {
  id: string;
  dishId: string;
  dishName: string;
  priceCents: number;
  capacity: number | null;
  position: number;
}

export interface MenuDayView {
  id: string;
  tenantId: string;
  date: string;
  cutoffAt: string;
  publishedAt: string | null;
  holidayReason: string | null;
  items: MenuItemView[];
}

export interface OrderLineView {
  id: string;
  menuItemId: string;
  qty: number;
  unitPriceCents: number;
  dishName: string;
}

export interface OrderView {
  id: string;
  tenantId: string;
  userId: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  totalCents: number;
  placedAt: string;
  cancelledAt: string | null;
  lines: OrderLineView[];
}

export interface LedgerEntryView {
  id: string;
  deltaCents: number;
  balanceCents: number;
  reason: 'topup' | 'order' | 'refund' | 'adjust';
  refId: string | null;
  note: string | null;
  createdAt: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  [key: string]: unknown;
}

// --- Operator types ----------------------------------------------------------

export interface DishView {
  id: string;
  name: string;
  description: string | null;
  allergens: string[];
  defaultPriceCents: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantView {
  id: string;
  slug: string;
  name: string;
  cutoffDefault: string;
  timezone: string;
  billingMode: 'per_user' | 'company_invoice';
}

export interface AdminUserView {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
}

export interface CookingListReportView {
  date: string;
  totalPortions: number;
  dishes: Array<{
    dishId: string;
    name: string;
    qty: number;
    perTenant: Array<{ tenantId: string; tenantSlug: string; qty: number }>;
  }>;
}

export interface InvoicingReportView {
  tenant: { id: string; slug: string; name: string };
  period: { month: string; from: string; to: string; timezone: string };
  users: Array<{
    userId: string;
    name: string;
    email: string;
    orderCount: number;
    totalCents: number;
  }>;
  totals: { orderCount: number; totalCents: number };
}
