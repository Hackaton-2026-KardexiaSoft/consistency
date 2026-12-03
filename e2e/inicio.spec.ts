
import { test, expect } from "@playwright/test";

test("La aplicación carga correctamente", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator("body")).toBeVisible();

  await expect(page.locator("body")).not.toBeEmpty();
});

test("La aplicación no muestra una pantalla vacía", async ({ page }) => {
  await page.goto("/");

  const contenido = await page.locator("body").innerText();

  expect(contenido.trim().length).toBeGreaterThan(0);
});

test("Vite genera las utilidades de Tailwind para el panel", async ({ request }) => {
  const response = await request.get("/src/styles.css?direct");
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["content-type"]).toContain("text/css");

  const css = await response.text();
  expect(css).toMatch(/\.flex\s*\{\s*display:\s*flex\b/);
  expect(css).toMatch(/\.w-\\\[232px\\\]\s*\{\s*width:\s*232px\b/);
  expect(css).toMatch(/\.bg-brand\s*\{\s*background-color:\s*var\(--primary\)/);
});
