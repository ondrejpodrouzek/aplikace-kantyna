import { createRootRoute, createRoute, createRouter, redirect, Outlet } from '@tanstack/react-router';
import { AppLayout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { MenuPage } from './pages/MenuPage';
import { OrdersPage } from './pages/OrdersPage';
import { CreditsPage } from './pages/CreditsPage';
import { DashboardPage } from './pages/admin/DashboardPage';
import { DishesPage } from './pages/admin/DishesPage';
import { MenuDaysPage } from './pages/admin/MenuDaysPage';
import { MenuDayCreatePage } from './pages/admin/MenuDayCreatePage';
import { CookingListPage } from './pages/admin/CookingListPage';
import { InvoicingPage } from './pages/admin/InvoicingPage';
import { TopupsPage } from './pages/admin/TopupsPage';
import { loadAccessToken } from './lib/tokens';

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});

const protectedLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'protected',
  component: AppLayout,
  beforeLoad: () => {
    if (!loadAccessToken()) throw redirect({ to: '/login' });
  },
});

const indexRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/',
  component: MenuPage,
});

const ordersRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/orders',
  component: OrdersPage,
});

const creditsRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/credits',
  component: CreditsPage,
});

const adminDashboardRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin',
  component: DashboardPage,
});

const adminDishesRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin/dishes',
  component: DishesPage,
});

const adminMenuDaysRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin/menu-days',
  component: MenuDaysPage,
});

const adminMenuDayCreateRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin/menu-days/new',
  component: MenuDayCreatePage,
});

const adminCookingListRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin/reports/cooking-list',
  component: CookingListPage,
});

const adminInvoicingRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin/reports/invoicing',
  component: InvoicingPage,
});

const adminTopupsRoute = createRoute({
  getParentRoute: () => protectedLayout,
  path: '/admin/topups',
  component: TopupsPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  protectedLayout.addChildren([
    indexRoute,
    ordersRoute,
    creditsRoute,
    adminDashboardRoute,
    adminDishesRoute,
    adminMenuDaysRoute,
    adminMenuDayCreateRoute,
    adminCookingListRoute,
    adminInvoicingRoute,
    adminTopupsRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
