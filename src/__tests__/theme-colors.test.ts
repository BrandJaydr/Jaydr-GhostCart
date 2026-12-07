// @vitest-environment node

import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import config from '../../tailwind.config';

const semanticColors = ['primary', 'secondary', 'success', 'warning', 'error', 'info', 'danger'];
const heroColors = ['primary', 'secondary', 'success', 'warning', 'danger'];

describe('semantic theme colors', () => {
  let css: postcss.Root;

  function declaration(selector: string, property: string) {
    let value: string | undefined;
    css.walkRules((rule) => {
      if (rule.selectors.includes(selector)) {
        rule.walkDecls(property, (decl) => {
          value = decl.value;
        });
      }
    });
    return value;
  }

  beforeAll(async () => {
    const classes = [
      'light dark',
      ...semanticColors.map((color) => `bg-${color}`),
      ...heroColors.map((color) => `text-${color}-foreground`),
    ];
    const result = await postcss([
      tailwindcss({ ...config, content: [{ raw: classes.join(' ') }] }),
    ]).process('@tailwind base; @tailwind utilities;', { from: undefined });
    css = result.root;
  });

  it.each(semanticColors)('generates a background color for %s', (color) => {
    expect(declaration(`.bg-${color}`, 'background-color')).toMatch(/^(rgb|hsl)\(/);
  });

  it.each(heroColors)('defines HeroUI %s and its foreground in both themes', (color) => {
    expect(declaration(`.text-${color}-foreground`, 'color')).toContain(
      `var(--heroui-${color}-foreground)`
    );
    for (const selector of ['.light', '.dark']) {
      expect(declaration(selector, `--heroui-${color}`)).toMatch(/^\d/);
      expect(declaration(selector, `--heroui-${color}-foreground`)).toMatch(/^\d/);
    }
  });

  it('uses a theme background and white label for the primary button', () => {
    expect(declaration('.bg-primary', 'background-color')).toContain('var(--heroui-primary)');
    for (const selector of ['.light', '.dark']) {
      expect(declaration(selector, '--heroui-primary-foreground')).toMatch(
        /^0(?:deg)? 0% 100%$/
      );
    }
  });
});
