import { expect, test } from '@playwright/test';

/**
 * Diner happy-path E2E. Assumes the seeded `alfa` tenant + `diner@alfa.test`
 * user exist and a published menu_day is in the visible week. The seed
 * script produces both.
 */

test.describe('Diner — happy path', () => {
  test('redirects unauthenticated visitor to /login', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: /přihlášení/i })).toBeVisible();
  });

  test('logs in, browses menu, places an order, sees it in history', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/firma/i).fill('alfa');
    await page.getByLabel(/e-?mail/i).fill('diner@alfa.test');
    await page.getByLabel(/heslo/i).fill('password123');
    await page.getByRole('button', { name: /přihlásit/i }).click();

    // Lands on /
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: /menu na týden/i })).toBeVisible();

    // Click the first "Objednat" button — the seeded menu always has at least
    // one upcoming day with items.
    const firstOrder = page.getByRole('button', { name: /^objednat$/i }).first();
    await firstOrder.waitFor({ state: 'visible' });
    await firstOrder.click();

    // Cart appears with "Objednat" submit button.
    const submit = page.getByRole('button', { name: /objednat/i }).last();
    await submit.click();

    // Success feedback in either the page banner or by navigating to orders.
    await expect(page.getByText(/objednávka potvrzena/i)).toBeVisible({ timeout: 10_000 });

    // Navigate to history.
    await page.getByRole('link', { name: /moje objednávky/i }).click();
    await expect(page).toHaveURL(/\/orders/);
    await expect(page.getByText(/potvrzeno/i).first()).toBeVisible();
  });

  test('shows credit balance and ledger', async ({ page, context }) => {
    // Reuse session by logging in once.
    await page.goto('/login');
    await page.getByLabel(/firma/i).fill('alfa');
    await page.getByLabel(/e-?mail/i).fill('diner@alfa.test');
    await page.getByLabel(/heslo/i).fill('password123');
    await page.getByRole('button', { name: /přihlásit/i }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole('link', { name: /kredit/i }).click();
    await expect(page).toHaveURL(/\/credits/);
    await expect(page.getByRole('heading', { name: /^kredit$/i })).toBeVisible();
    // Ledger row "Dobití" appears thanks to the seed's starter top-up.
    await expect(page.getByText(/dobití/i).first()).toBeVisible();

    // Suppress unused
    void context;
  });
});
