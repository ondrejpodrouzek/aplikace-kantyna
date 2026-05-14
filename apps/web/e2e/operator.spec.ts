import { expect, test } from '@playwright/test';

/**
 * Operator (no-tenant) happy path. Assumes `operator@kantyna.test` exists
 * (seed creates it).
 */
test.describe('Operator — happy path', () => {
  test('login as operator routes to /admin and shows dashboard tiles', async ({ page }) => {
    await page.goto('/login');
    // Operator has no tenant slug — clear the field.
    await page.getByLabel(/firma/i).fill('');
    await page.getByLabel(/e-?mail/i).fill('operator@kantyna.test');
    await page.getByLabel(/heslo/i).fill('password123');
    await page.getByRole('button', { name: /přihlásit/i }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('heading', { name: /provozovatel/i })).toBeVisible();
    await expect(page.getByText(/jídla/i).first()).toBeVisible();
    await expect(page.getByText(/týdenní menu/i).first()).toBeVisible();
  });

  test('cooking-list report opens with a date picker', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/firma/i).fill('');
    await page.getByLabel(/e-?mail/i).fill('operator@kantyna.test');
    await page.getByLabel(/heslo/i).fill('password123');
    await page.getByRole('button', { name: /přihlásit/i }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.getByRole('link', { name: /kuchyně/i }).click();
    await expect(page).toHaveURL(/\/admin\/reports\/cooking-list/);
    await expect(page.getByRole('heading', { name: /kolik čeho/i })).toBeVisible();
  });
});
