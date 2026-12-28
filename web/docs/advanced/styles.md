---
description: Apply theme-aware CSS to a custom TiddlyWiki report while preserving the rest of the Tiddly interface.
---

# Style a report for light and dark themes

Wrap a [survey report](./templates.md) in an element with a class you own. A unique class avoids changing unrelated links when the theme switches.

```text
<section class="survey-summary">
  <$list filter="[tag[Survey]sort[title]]"><$link/><br/></$list>
</section>
```

## Load the stylesheet

Save this separate `.tid` file in the practice wiki. The stylesheet tag registers its CSS. The fallback colors use the surrounding document when a Tiddly theme variable is unavailable.

```text
title: $:/custom/survey/styles
type: text/css
tags: $:/tags/Stylesheet

.survey-summary {
  background: var(--card, transparent);
  color: var(--card-foreground, inherit);
  border-inline-start: 3px solid var(--primary, currentColor);
  padding: 1rem;
}
.survey-summary a { text-decoration: underline; }
```

## Check the scope

Open a second note alongside the report. Switch appearances and tab through the report links. The colored edge and underlines should stay within the report. If a rule loses, inspect selector specificity and stylesheet order before increasing its scope. Strip the stylesheet tag to withdraw this customization.

To restyle the whole wiki, [install or write a TiddlyWiki theme](../concepts/themes.md). Use [theme and CSS hooks](../reference/plugin-api/themes.md) for controls outside your own report. Avoid replacing a complete theme to change a single template.
