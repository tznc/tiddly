import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { HERO_SHOTS } from "../../lib/hero-shots";
import styles from "./styles.module.css";

const at = (index: number) => (index + HERO_SHOTS.length) % HERO_SHOTS.length;

// Close-ups of the real app, as `npm run hero-shots` in e2e/ takes them: one large, and a thumbnail for each.
export default function HeroShowcase(): ReactNode {
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const images = useBaseUrl("/img/hero/");
  const sources = (slug: string) => ({ light: `${images}${slug}-light.webp`, dark: `${images}${slug}-dark.webp` });
  const shot = HERO_SHOTS[index]!;

  // Keeps the selected thumbnail in view on a phone. scrollIntoView would move the page too.
  useEffect(() => {
    const tab = strip.current!.children[index] as HTMLElement;
    strip.current!.scrollTo({ left: tab.offsetLeft - (strip.current!.clientWidth - tab.offsetWidth) / 2 });
  }, [index]);

  const onKeyDown = (event: KeyboardEvent) => {
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: -1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setIndex(at(to));
    (strip.current!.children[at(to)] as HTMLElement).focus({ preventScroll: true });
  };

  return (
    <section className={styles.showcase} aria-label="Features" data-testid="hero-stage">
      <div id="hero-shot" role="tabpanel" aria-labelledby={`hero-${shot.slug}`}>
        <ThemedImage
          key={shot.slug}
          className={styles.shot}
          alt={shot.alt}
          width={1200}
          height={800}
          sources={sources(shot.slug)}
        />
        <div className={styles.caption}>
          <button type="button" aria-label="Previous feature" onClick={() => setIndex(at(index - 1))}>
            ←
          </button>
          <p>
            {shot.name} {shot.preview ? <span className={styles.preview}>Preview</span> : null}
          </p>
          <button type="button" aria-label="Next feature" onClick={() => setIndex(at(index + 1))}>
            →
          </button>
        </div>
      </div>
      <div ref={strip} className={styles.strip} role="tablist" aria-label="Features" onKeyDown={onKeyDown}>
        {HERO_SHOTS.map(({ slug, name }, i) => (
          <button
            key={slug}
            id={`hero-${slug}`}
            type="button"
            role="tab"
            aria-label={name}
            title={name}
            aria-selected={i === index}
            aria-controls="hero-shot"
            tabIndex={i === index ? 0 : -1}
            onClick={() => setIndex(i)}
          >
            <ThemedImage alt="" width={1200} height={800} loading="lazy" sources={sources(slug)} />
          </button>
        ))}
      </div>
    </section>
  );
}
