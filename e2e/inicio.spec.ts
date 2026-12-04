
import { test, expect } from "@playwright/test";

test("La portada dirige al formulario de inicio de sesión", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  await expect(page.getByLabel("Correo electrónico")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ingresar" })).toBeEnabled();
});

test("La recuperación de contraseña abre directamente y permite volver al acceso", async ({ page }) => {
  await page.goto("/forgot-password");

  await expect(page.getByRole("heading", { name: "Recuperar contraseña" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar enlace" })).toBeEnabled();

  await page.getByRole("link", { name: "Volver a iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("Vite genera las utilidades de Tailwind para el panel", async ({ request }) => {
  const response = await request.get("/src/styles.css?direct");
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["content-type"]).toContain("text/css");

  const css = await response.text();
  expect(css).toMatch(/\.flex\s*\{\s*display:\s*flex\b/);
  expect(css).toMatch(/\.sticky\s*\{\s*position:\s*sticky\b/);
  expect(css).toMatch(/\.bg-ink\s*\{\s*background-color:\s*var\(--ink\)/);
});
