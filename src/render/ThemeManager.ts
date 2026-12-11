import { DEFAULT_THEMES, type Theme } from "../model/types";

/** Axis custom color wins; otherwise fall back to the prototype color board. */
export class ThemeManager {
  themeFor(index: number, custom: Theme | null): Theme {
    return custom ?? DEFAULT_THEMES[index % DEFAULT_THEMES.length];
  }

  accent(theme: Theme): string {
    return theme.border;
  }
}
