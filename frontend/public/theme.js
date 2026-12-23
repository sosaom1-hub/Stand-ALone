// The theme before the first paint (no flash). A file, not an inline <script>: the app's CSP allows no inline
// script (Task 20). Same rule as src/lib/theme: the saved choice, else the system's.
/* global document, localStorage, matchMedia */
try {
  const t = localStorage.getItem("itops-theme");
  document.documentElement.dataset.theme = t || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
} catch {
  document.documentElement.dataset.theme = "dark";
}
