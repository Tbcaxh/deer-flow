import { ref } from "vue";
export type Theme = "light" | "dark";
export const theme = ref<Theme>(
  localStorage.getItem("pms-theme") === "dark" ? "dark" : "light",
);
export function setTheme(value: Theme) {
  theme.value = value;
  document.documentElement.classList.toggle("dark", value === "dark");
  document.documentElement.dataset.theme = value;
  localStorage.setItem("pms-theme", value);
}
setTheme(theme.value);

export const accentNames = {
  blue: "蓝色",
  green: "绿色",
  pink: "粉色",
  orange: "橙色",
  purple: "紫色",
};
export type Accent = keyof typeof accentNames;
const savedAccent = localStorage.getItem("pms-accent") || "blue";
export const accent = ref<Accent>(
  savedAccent in accentNames ? (savedAccent as Accent) : "blue",
);
export function setAccent(value: Accent) {
  accent.value = value;
  document.documentElement.dataset.accent = value;
  localStorage.setItem("pms-accent", value);
}
setAccent(accent.value);
